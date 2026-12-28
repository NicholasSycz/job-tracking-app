import { test, expect, type Page } from '@playwright/test';

const api = process.env.JJ_TEST_URL || 'http://localhost:4000';
type Account = { token: string; tenantId: string; user: { id: string } };

async function openInbox(page: Page, account: Account) {
  await page.addInitScript(({ token, tenantId }) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, account);
  await page.goto('/?view=messages');
  await expect(page.getByRole('heading', { name: 'Conversations' })).toBeVisible();
}

test('two workspace members can chat live, read and remove messages', async ({ browser, page, request }) => {
  const suffix = Date.now() + '@example.test';
  const signup = async (name: string, inviteToken?: string): Promise<Account> => {
    const response = await request.post(api + '/auth/signup', {
      data: { name, email: name + suffix, password: 'password123', inviteToken },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const first = await signup('Sam');
  const invitation = await request.post(api + '/api/tenants/' + first.tenantId + '/invites', {
    headers: { Authorization: 'Bearer ' + first.token }, data: { email: 'Riley' + suffix },
  });
  const second = await signup('Riley', (await invitation.json()).token);
  expect(second.tenantId).toBe(first.tenantId);
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await openInbox(page, first);
    await openInbox(phone, second);
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('button', { name: /Riley/ }).click();
    await expect(page.getByText('Online', { exact: true })).toBeVisible();
    await phone.getByRole('button', { name: /Sam/ }).click({ timeout: 3500 });
    const field = page.getByPlaceholder('Write a message...');
    await field.fill('Look at this role');
    await expect(phone.getByText('Typing…')).toBeVisible({ timeout: 2500 });
    await field.press('Shift+Enter');
    await field.pressSequentially('https://example.test/jobs/42');
    await field.press('Enter');
    const log = phone.getByRole('log');
    await expect(log.getByRole('link')).toHaveAttribute('href', 'https://example.test/jobs/42', { timeout: 2500 });
    await expect(page.getByRole('log').getByText(/Look at this role/)).toHaveCount(1);
    await phone.bringToFront();
    await expect(page.getByRole('log').getByText('Read', { exact: false })).toBeVisible({ timeout: 3500 });
    await phone.getByPlaceholder('Write a message...').fill('Thanks!');
    await phone.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Thanks!', { timeout: 2500 });
    await page.getByRole('textbox', { name: 'Search conversations' }).fill('Riley');
    await expect(page.getByRole('log')).toBeVisible();
    await log.getByRole('button', { name: 'Message actions' }).last().click();
    await log.getByRole('button', { name: 'Delete', exact: true }).click();
    await phone.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Message deleted', { timeout: 2500 });
    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await page.getByRole('button', { name: 'Sign Out', exact: true }).last().click();
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    await expect(phone.getByText('Offline', { exact: true })).toBeVisible();
  } finally {
    if (!phone.isClosed()) await phone.close();
  }
});

test('history keeps the reading position and unseen messages wait for a jump to latest', async ({page}) => {
  const account = { user: { id: 'reader', email: 'reader@example.test', name: 'Reader' },
    token: 'synthetic', tenantId: 'demo', role: 'member' };
  const messages = Array.from({ length: 101 }, (_, i) => ({
    id: String(i), conversationId: 'history', senderId: 'partner', body: 'Reference ' + i,
    createdAt: new Date(Date.UTC(2026, 1, 1, 0, i)).toISOString(), deletedAt: null,
  }));
  const reads: string[] = [];
  await page.route('**/auth/me', route => route.fulfill({ json: account }));
  await page.route('**/api/**', route => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    if (pathname.endsWith('/conversations')) return route.fulfill({json:[{
      id:'history', otherParticipants:[{name:'Jordan',email:'jordan@example.test',id:'partner'}], unreadCount:1,
    }]});
    if (pathname.endsWith('/messages')) {
      const end = Number(searchParams.get('before') ?? messages.length);
      return route.fulfill({ json: messages.slice(Math.max(0, end - 50), end) });
    }
    if (pathname.endsWith('/read')) reads.push(req.postDataJSON().messageId);
    if (pathname.endsWith('/unread-count')) return route.fulfill({json:{count:1}});
    if (pathname.endsWith('/goals/current')) return route.fulfill({json:{target:25}});
    return route.fulfill({json:[]});
  });
  await openInbox(page, account);
  await page.getByRole('button', { name: /Jordan/ }).click();
  const log = page.getByRole('log');
  await expect(log).toContainText('Reference 100');
  await expect.poll(() => reads.at(-1)).toBe('100');
  await log.evaluate(el => { el.scrollTop = 0; });
  await expect(log).toContainText('Reference 1');
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeGreaterThan(500);
  messages.push({ ...messages[100], id: '101', body: 'New reply', createdAt: new Date().toISOString() });
  // Resume without a socket to exercise the same resync used on a disconnected tab.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(log).toContainText('New reply');
  expect(reads).not.toContain('101');
  await page.getByRole('button', { name: 'New messages', exact: true }).click();
  await expect.poll(() => reads.at(-1)).toBe('101');
  await expect(log.getByText(/New reply/)).toBeInViewport();
});

test('a slow send and retry leave the next draft intact', async ({ page }) => {
  const account = { user: { id: 'sender', name: 'Sam' }, token: 'synthetic', tenantId: 'demo' };
  const sent: string[] = [];
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/auth/me', route => route.fulfill({ json: account }));
  await page.route('**/api/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/conversations')) return route.fulfill({ json: [{
      id: 'thread', otherParticipants: [{ name: 'Jordan', id: 'partner' }], unreadCount: 0,
    }] });
    if (path.endsWith('/messages') && req.method() === 'POST') {
      sent.push(req.postDataJSON().body);
      if (sent.length === 1) {
        await delay;
        return route.fulfill({ status: 503, json: { error: 'Temporary error' } });
      }
      return route.fulfill({ json: { id: 'sent', conversationId: 'thread', senderId: 'sender',
        body: sent.at(-1), createdAt: new Date().toISOString(), deletedAt: null } });
    }
    if (path.endsWith('/unread-count')) return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: [] });
  });
  await openInbox(page, account);
  await page.getByRole('button', { name: /Jordan/ }).click();
  const composer = page.getByLabel('Write a message');
  await composer.fill('First message');
  await composer.press('Enter');
  try {
    await expect(composer).toHaveValue('');
    await composer.fill('A separate draft');
  } finally { release(); }
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('log')).toContainText('First message');
  await expect(composer).toHaveValue('A separate draft');
  expect(sent).toEqual(['First message', 'First message']);
});
