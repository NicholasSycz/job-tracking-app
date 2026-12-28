import { test, expect, Page } from '@playwright/test';

async function signUp(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /create (an )?account/i }).click();
  await page.getByPlaceholder('name@company.com').fill('inbox' + Date.now() + '@example.com');
  await page.getByPlaceholder('••••••••').fill('password123');
  await page.getByPlaceholder('Alex Explorer').fill('Inbox Reviewer ' + Date.now());
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('button', { name: 'New Opportunity' })).toBeVisible({ timeout: 10000 });
}

async function paste(page: Page, subject: string, text = '') {
  await page.getByRole('button', { name: 'Paste email', exact: true }).click();
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('Email text').fill(text);
  await page.getByRole('button', { name: 'Find update' }).click();
  await expect(page.getByRole('article', { name: subject })).toBeVisible();
}

test('mail stays private until review and accepted jobs support undo after reload', async ({ page }) => {
  await signUp(page);
  await page.getByRole('button', { name: 'Smart Inbox', exact: true }).click();
  const subject = 'Application received for Designer at Example';
  await paste(page, subject, 'Thanks for applying');
  const card = page.getByRole('article', { name: subject });
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'History' }).click();
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/?view=inbox');
  await card.getByRole('button', { name: 'Review details' }).click();
  await card.getByRole('combobox', { name: 'Application', exact: true }).selectOption('new');
  await expect(card.getByLabel('Company')).toHaveValue('Example');
  await expect(card.getByLabel('Job title')).toHaveValue('Designer');
  await card.getByLabel('Job title').fill('Design Lead');
  await card.getByRole('button', { name: 'Create application' }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/?view=applications');
  await expect(page.getByRole('article', { name: 'Design Lead at Example' })).toBeVisible();
  await page.goto('/?view=inbox');
  await page.getByRole('button', { name: 'History' }).click();
  await card.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo update' }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/?view=applications');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Design Lead at Example' })).toHaveCount(0);
});

test('an edited coding challenge appears on the calendar and can be reviewed on a phone', async ({ page }) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New Opportunity' }).click();
  await page.getByPlaceholder('Acme Corp').fill('Bluefin');
  await page.getByPlaceholder('Senior Engineer').fill('Developer');
  await page.getByRole('button', { name: 'Save Details' }).click();
  await expect(page.getByText('Application Added')).toBeVisible();
  for (const width of [1024, 1200, 1300, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.locator('.topbar-inner').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Smart Inbox', exact: true }).click();
  const subject = 'Bluefin coding challenge';
  await paste(page, subject);
  const card = page.getByRole('article', { name: subject });
  await card.getByRole('button', { name: 'Edit' }).click();
  const day = await page.evaluate(() => {
    const date = new Date();
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-14T11:30';
  });
  await card.getByLabel('Challenge deadline').fill(day);
  expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await card.getByRole('button', { name: 'Accept update' }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/?view=calendar');
  await page.getByRole('button', { name: /14, .*1 event$/ }).click();
  await expect(page.getByRole('region', { name: 'Day details' })).toContainText(/Bluefin.*Coding Challenge/);
});

test('mail consent callback is consumed once and unrelated returns never link a mailbox', async ({ page }) => {
  await signUp(page);
  const state = 'jj_inbox_example';
  await page.evaluate(value => sessionStorage.setItem('jj_mail_state', 'gmail:' + value), state);
  let finished = 0;
  await page.route('**/inbox/gmail/finish', async route => {
    expect(route.request().postDataJSON()).toEqual({ state, code: 'sample' });
    finished++;
    await route.fulfill({ json: { connected: true } });
  });
  await page.goto('/?code=sample&state=' + state);
  await expect(page.getByText('Gmail connected.')).toBeVisible();
  await expect(page).toHaveURL(/\?view=inbox$/);
  await page.goto('/?code=sample&state=' + state);
  await expect(page.getByText(/Mailbox connection cancelled/)).toBeVisible();
  expect(finished).toBe(1);
  await page.goto('/?error=access_denied&state=jj_inbox_cancelled');
  await expect(page.getByRole('heading', { name: 'Smart Inbox' })).toBeVisible();
  await expect(page).toHaveURL(/\?view=inbox$/);
});
