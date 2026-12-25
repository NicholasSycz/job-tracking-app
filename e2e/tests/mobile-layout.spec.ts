import { test, expect, Page } from '@playwright/test';

// Layout and navigation checks use synthetic data and never touch a live deployment.
async function openSession(page: Page, interviewDate?: string) {
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'mobile-test');
    localStorage.setItem('tenant_id', 'mobile-workspace');
  });
  const applications = [{
    id: 'mobile-job', company: 'Example Company', role: 'Software Engineer', status: 'APPLIED',
    dateApplied: new Date().toLocaleDateString('sv-SE'), description: '', location: 'Remote', createdByUserId: 'mobile-user',
    interviewDate,
  }];
  const handle = async (route: import('@playwright/test').Route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/auth/me') return route.fulfill({ json: {
      user: { id: 'mobile-user', name: 'Example User', email: 'mobile@example.test' }, tenantId: 'mobile-workspace', role: 'owner',
    } });
    if (path.endsWith('/applications')) {
      if (route.request().method() === 'POST') {
        const job = { ...route.request().postDataJSON(), id: 'new-job', createdByUserId: 'mobile-user' };
        applications.push(job);
        return route.fulfill({ status: 201, json: job });
      }
      return route.fulfill({ json: applications });
    }
    if (path.endsWith('/unread-count')) return route.fulfill({ json: { count: 3 } });
    if (path === '/api/goals/current') return route.fulfill({ json: { target: 25 } });
    if (path === '/api/settings') return route.fulfill({ json: {
      applicationGoal: 25, jobSources: null, recruitingServices: null, interviewTypes: null,
    } });
    if (path === '/api/notifications/config') return route.fulfill({ json: {
      configured: false, publicKey: null, preferences: { followUps: true, interviews: true, jobsAdded: true, jobsUpdated: true }, endpoints: [],
    } });
    return route.fulfill({ json: [] });
  };
  await page.route('**/api/**', handle);
  await page.route('**/auth/**', handle);
  await page.goto('/');
  await expect(page.getByText('1 / 25', { exact: true })).toBeVisible();
}

test('upcoming interview opens the correct month with a usable calendar and day details on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const interview = new Date();
  interview.setMonth(interview.getMonth() + 1, 15);
  interview.setHours(13, 30);
  await openSession(page, interview.toISOString());
  await page.getByRole('button', { name: /Interview · Example Company/ }).click();
  const details = page.getByRole('region', { name: 'Day details' });
  await expect(details).toContainText('Example Company');
  const day = page.getByRole('button', { pressed: true, name: /15,?.*1 events?/ });
  await expect(day).toBeVisible();
  expect((await day.boundingBox())!.width).toBeGreaterThanOrEqual(30);
  expect((await details.boundingBox())!.y).toBeGreaterThan((await day.boundingBox())!.y);
  await expectNoHorizontalOverflow(page);
  await details.getByRole('button', { name: /Example Company/ }).click();
  await expect(page.getByRole('dialog', { name: 'Refine Application' })).toBeVisible();
});

test('dashboard links and keyboard search open the applications list', async ({ page }) => {
  await openSession(page);
  await page.getByRole('button', { name: 'View all', exact: true }).click();
  await expect(page.getByRole('article', { name: /Example Company/ })).toBeVisible();
  await page.getByRole('button', { name: 'JobJourney home' }).click();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: 'Search applications' });
  await expect(search).toBeFocused();
  await search.fill('missing job');
  await expect(page.locator('header h1')).toHaveText('applications');
  await expect(page.getByRole('article')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('article')).toHaveCount(1);
  await search.fill('missing again');
  await search.press('Escape');
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('dashboard shows the selected pace period and links to the date selected in the week', async ({ page }) => {
  await openSession(page);
  await page.getByLabel('Application pace period').selectOption('30');
  await expect(page.getByRole('figure').getByRole('listitem')).toHaveCount(30);
  await page.getByLabel('Application pace period').selectOption('7');
  await expect(page.getByRole('figure').getByRole('listitem')).toHaveCount(7);
  const week = page.getByRole('group', { name: 'Next seven days' });
  const day = week.getByRole('button').last();
  const date = await day.getAttribute('aria-label');
  await day.click();
  await expect(page.getByRole('button', { pressed: true, name: date!, exact: true })).toBeVisible();
});

test('settings navigation scrolls to a section and keeps the active link visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Settings' }).click();
  const index = page.getByRole('navigation', { name: 'Settings sections' });
  const preferences = index.getByRole('button', { name: 'Preferences' });
  await preferences.click();
  await expect(preferences).toHaveAttribute('aria-current', 'location');
  await expect(preferences).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Job Sources' })).toBeInViewport();
  await index.getByRole('button', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeInViewport();
});

test('desktop remembers the chosen application layout and keeps editing available', async ({ page }) => {
  await openSession(page);
  const applications = page.getByRole('button', { name: 'Applications', exact: true });
  await applications.click();
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Card view' }).click();
  await page.reload();
  await applications.click();
  await expect(page.getByRole('button', { name: 'Card view' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'List view' }).click();
  await page.getByRole('button', { name: 'Edit Software Engineer at Example Company' }).click();
  await expect(page.getByRole('dialog', { name: 'Refine Application' })).toBeVisible();
});

async function expectNoHorizontalOverflow(page: Page) {
  const widths = await page.locator('main').evaluate(element => ({
    available: element.clientWidth, content: element.scrollWidth,
    page: document.documentElement.scrollWidth, viewport: window.innerWidth,
  }));
  expect(widths.content).toBeLessThanOrEqual(widths.available + 1);
  expect(widths.page).toBeLessThanOrEqual(widths.viewport + 1);
}

for (const width of [320, 390, 768]) {
  test(`mobile navigation and pages fit a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSession(page);
    const nav = page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button')).toHaveCount(5);
    await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Desktop navigation', exact: true })).toBeHidden();
    const bounds = await nav.getByRole('button').evaluateAll(buttons => buttons.map(button => {
      const rect = button.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
    }));
    for (const button of bounds) {
      expect(button.left).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(width);
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.height).toBeGreaterThanOrEqual(44);
    }
    await expectNoHorizontalOverflow(page);
    if (width === 390) await page.screenshot({ path: '/private/tmp/jobjourney-mobile-home.png' });
    for (const name of ['Applications', 'Calendar', 'Messages']) {
      await nav.getByRole('button', { name, exact: true }).click();
      await expect(page.locator('header h1')).toHaveText(name, { ignoreCase: true });
      await expectNoHorizontalOverflow(page);
    }
    for (const name of ['Analytics', 'Settings']) {
      await nav.getByRole('button', { name: 'More', exact: true }).click();
      const more = page.getByRole('dialog', { name: 'More', exact: true });
      await expect(more).toBeVisible();
      if (width === 390 && name === 'Analytics') await page.screenshot({ path: '/private/tmp/jobjourney-mobile-more.png' });
      await more.getByRole('button', { name, exact: true }).click();
      await expect(more).not.toBeVisible();
      await expect(page.locator('header h1')).toHaveText(name, { ignoreCase: true });
      await expectNoHorizontalOverflow(page);
    }
  });
}

test('More preserves appearance and sign-out actions and dismisses with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page);
  const trigger = page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'More', exact: true });
  await trigger.click();
  const more = page.getByRole('dialog', { name: 'More', exact: true });
  const wasDark = await page.locator('html').evaluate(element => element.classList.contains('dark'));
  await more.getByRole('button', { name: wasDark ? 'Switch to light theme' : 'Switch to dark theme', exact: true }).click();
  await expect.poll(() => page.locator('html').evaluate(element => element.classList.contains('dark'))).toBe(!wasDark);
  await page.keyboard.press('Escape');
  await expect(more).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await more.getByRole('button', { name: 'Sign Out', exact: true }).click();
  await expect(more).not.toBeVisible();
  await expect(page.getByText("Are you sure you want to sign out? You'll need to log in again to access your applications.", { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stay', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Application overview' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
});

test('mobile conversations keep drafts and delayed replies in their original thread', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openSession(page);
  await page.route('**/conversations', route => route.fulfill({ json: [{
    id: 'thread', unreadCount: 1,
    otherParticipants: [{ name: 'Team member', email: 'long-participant-name@example.test', avatarUrl: '/icons/icon.svg' }],
  }, {
    id: 'second', unreadCount: 0,
    otherParticipants: [{ name: 'Another contact', email: 'contact@example.test', avatarUrl: '/icons/icon.svg' }],
  }] }));
  const reply = (body: string) => [{ id: 'reply', senderId: 'other', body, createdAt: new Date().toISOString() }];
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/conversations/thread/messages', async route => {
    await delay;
    await route.fulfill({ json: reply('First conversation') });
  });
  await page.route('**/conversations/second/messages', route => route.fulfill({ json: reply('Second conversation') }));
  await page.getByRole('button', { name: 'Messages', exact: true }).click();
  const thread = page.getByRole('button', { name: /Team member/ });
  await thread.click();
  await expect(thread).not.toBeVisible();
  const composer = page.getByPlaceholder('Write a message...');
  await expect(composer).toBeInViewport();
  await composer.fill('Draft for the first thread');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Back to conversations' }).click();
  await expect(thread).toBeVisible();
  await page.getByRole('button', { name: /Another contact/ }).click();
  await expect(composer).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await expect(page.getByText('Second conversation')).toBeVisible();
  const late = page.waitForResponse('**/conversations/thread/messages');
  release();
  await (await late).finished();
  await composer.fill('A different draft');
  await expect(page.getByText('Second conversation')).toBeVisible();
  await expect(page.getByText('First conversation')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to conversations' }).click();
  await thread.click();
  await expect(composer).toHaveValue('Draft for the first thread');
  await expect(page.getByText('First conversation')).toBeVisible();
});

test('application form fits a small phone and keeps inputs readable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openSession(page);
  await page.getByRole('button', { name: 'Add application', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Track New Opportunity', exact: true })).toBeVisible();
  const form = page.getByRole('dialog', { name: 'Track New Opportunity', exact: true });
  await form.getByRole('button', { name: 'Add round', exact: true }).click();
  await form.locator('input[type="datetime-local"]').fill('2026-12-01T10:00');
  const fields = await form.locator('input, select, textarea').evaluateAll(elements => elements
    .filter(element => !['checkbox', 'radio', 'file'].includes((element as HTMLInputElement).type))
    .map(element => ({ size: parseFloat(getComputedStyle(element).fontSize), left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right })));
  for (const field of fields) {
    expect(field.size).toBeGreaterThanOrEqual(16);
    expect(field.left).toBeGreaterThanOrEqual(0);
    expect(field.right).toBeLessThanOrEqual(320);
  }
  await page.getByPlaceholder('Acme Corp').fill('Mobile Company');
  await page.getByPlaceholder('Senior Engineer').fill('Mobile Engineer');
  const actions = await form.getByRole('button', { name: 'Save Details', exact: true }).evaluate(button => ({
    right: button.getBoundingClientRect().right, left: button.getBoundingClientRect().left,
  }));
  expect(actions.left).toBeGreaterThanOrEqual(0);
  expect(actions.right).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Save Details', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Track New Opportunity', exact: true })).not.toBeVisible();
  await expect(page.getByText('Mobile Company', { exact: true })).toBeVisible();
});

test('calendar event form fits the phone width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openSession(page);
  await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'Add Event', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New Event', exact: true });
  await expect(form).toBeVisible();
  const bounds = await form.locator('input, select, textarea').evaluateAll(fields => fields.map(field => ({
    left: field.getBoundingClientRect().left, right: field.getBoundingClientRect().right,
    size: parseFloat(getComputedStyle(field).fontSize),
  })));
  for (const field of bounds) {
    expect(field.left).toBeGreaterThanOrEqual(0);
    expect(field.right).toBeLessThanOrEqual(320);
    expect(field.size).toBeGreaterThanOrEqual(16);
  }
  await form.getByRole('button', { name: 'Close event form', exact: true }).click();
  await expect(form).not.toBeVisible();
});

test('changing to desktop closes the mobile dialog and restores desktop navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page);
  await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#mobile-more-menu')).not.toHaveAttribute('open', '');
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeHidden();
  const desktop = page.getByRole('navigation', { name: 'Desktop navigation' });
  await expect(desktop).toBeVisible();
  await desktop.getByRole('button', { name: 'Applications', exact: true }).click();
  await expect(page.locator('header h1')).toHaveText('applications');
  await expectNoHorizontalOverflow(page);
});
