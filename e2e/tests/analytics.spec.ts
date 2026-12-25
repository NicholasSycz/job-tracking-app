import { test, expect, Page } from '@playwright/test';

const uniqueEmail = () => `test${Date.now()}@example.com`;

async function signUp(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /create (an )?account/i }).click();
  await page.getByPlaceholder('name@company.com').fill(uniqueEmail());
  await page.getByPlaceholder('••••••••').fill('password123');
  await page.getByPlaceholder('Alex Explorer').fill(`User ${Date.now()}`);
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('button', { name: 'New Opportunity' })).toBeVisible({ timeout: 10000 });
}

async function createApp(page: Page, company: string, role: string, status: string) {
  await page.getByRole('button', { name: 'New Opportunity' }).click();
  await page.getByPlaceholder('Acme Corp').fill(company);
  await page.getByPlaceholder('Senior Engineer').fill(role);
  await page.getByLabel('Status', { exact: true }).selectOption(status);
  await page.getByRole('button', { name: /save/i }).click();
  await expect(page.getByText(company, { exact: true })).toBeVisible({ timeout: 5000 });
}

test.describe('Analytics', () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test.describe('Charts render', () => {
    test('should show analytics sections with no data', async ({ page }) => {
      await page.getByRole('button', { name: 'Analytics' }).click();

      await expect(page.getByText('Application Status')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Application Pace' })).toBeVisible();
      await expect(page.getByText('Your Conversion Funnel')).toBeVisible();
      await expect(page.getByText('Run a Report')).toBeVisible();
    });

    test('should show source performance chart after adding applications', async ({ page }) => {
      await createApp(page, 'Acme', 'Eng', 'APPLIED');
      await page.getByRole('button', { name: 'Analytics' }).click();
      await expect(page.getByText('Source Performance')).toBeVisible();
    });

    test('should show conversion funnel with correct counts', async ({ page }) => {
      await createApp(page, 'Co A', 'Dev', 'APPLIED');
      await createApp(page, 'Co B', 'Dev', 'INTERVIEWING');
      await createApp(page, 'Co C', 'Dev', 'OFFER');

      await page.getByRole('button', { name: 'Analytics' }).click();
      await expect(page.getByText('Total Applications')).toBeVisible();
      await expect(page.getByText('Interviews Landed')).toBeVisible();
      await expect(page.getByText('Job Offers')).toBeVisible();
    });
  });

  test('a challenge survives rejection and individual rounds replace the stage estimate', async ({ page }) => {
    await createApp(page, 'History Co', 'Dev', 'CODING_CHALLENGE');
    await page.getByText('History Co', { exact: true }).click();
    await page.getByLabel('Status', { exact: true }).selectOption('REJECTED');
    await page.getByRole('button', { name: 'Save Details' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.reload();
    const analytics = page.getByRole('button', { name: 'Analytics', exact: true });
    await analytics.click();
    const challenges = page.getByRole('region', { name: 'Coding challenges' });
    await expect(challenges).toContainText('1 across 1 application');
    await expect(challenges.getByText('Status only').locator('..')).toContainText('1');
    await challenges.getByRole('button', { name: 'View details' }).click();
    await expect(challenges.getByRole('listitem')).toContainText(/rejected/i);
    await challenges.getByRole('button', { name: 'Edit Dev at History Co' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Add challenge' }).click();
    await expect(dialog.getByLabel('Round 1 type')).toHaveValue('coding_challenge');
    await expect(dialog.getByRole('button', { name: 'Save Details' })).toBeDisabled();
    await dialog.getByLabel('Round 1 date and time').fill('2026-01-03T10:30');
    await dialog.getByRole('button', { name: 'Passed', exact: true }).click();
    await dialog.getByRole('button', { name: 'Add round' }).click();
    await dialog.getByLabel('Round 2 type').selectOption({ label: 'Coding Challenge' });
    await dialog.getByLabel('Round 2 date and time').fill('2026-01-04T11:00');
    await dialog.getByRole('button', { name: 'Failed', exact: true }).last().click();
    await dialog.getByRole('button', { name: 'Save Details' }).click();
    await expect(challenges).toContainText('2 across 1 application');
    await page.reload();
    await analytics.click();
    await expect(challenges).toContainText('2 across 1 application');
    await expect(challenges.getByText('Status only').locator('..')).toContainText('0');
    await expect(challenges.getByText('Passed').locator('..')).toContainText('1');
    await expect(challenges.getByText('Failed').locator('..')).toContainText('1');
    await expect(page.getByText('Applications with challenges').locator('..')).toContainText('1 (100%)');
    await page.getByRole('button', { name: 'All Time' }).click();
    await expect(page.getByText('Coding Challenge Rate').locator('../..')).toContainText('100%');
    await expect(page.getByText('Challenge count', { exact: true }).locator('../..')).toContainText('2');
    await expect(page.getByText('Interview Rate', { exact: true }).locator('../..').locator('p').first()).toHaveText('0%');
    await expect(page.getByText('Avg Days to Interview').locator('../..')).toContainText('N/A');
  });

  test('a challenge recorded without a status change stays separate from interview outcomes', async ({ page }) => {
    await page.route('**/api/settings', route => route.fulfill({ json: {
      applicationGoal: 25, interviewTypes: [{ label: 'Panel', value: 'panel' }],
    } }));
    await page.reload();
    await page.getByRole('button', { name: 'New Opportunity' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Company', { exact: true }).fill('Mixed Co');
    await dialog.getByLabel('Role', { exact: true }).fill('Dev');
    await dialog.getByLabel('Status', { exact: true }).selectOption('APPLIED');
    await dialog.getByLabel('Application Date').fill('2026-02-01');
    await dialog.getByRole('button', { name: 'Add challenge' }).click();
    await dialog.getByLabel('Round 1 date and time').fill('2026-02-02T09:00');
    await dialog.getByRole('button', { name: 'Add round' }).click();
    await dialog.getByLabel('Round 2 type').selectOption('panel');
    await dialog.getByLabel('Round 2 date and time').fill('2026-02-05T09:00');
    await dialog.getByRole('button', { name: 'Passed', exact: true }).last().click();
    await dialog.getByRole('button', { name: 'Add challenge' }).click();
    await dialog.getByLabel('Round 3 date and time').fill('2026-02-06T09:00');
    await dialog.getByRole('button', { name: 'Failed', exact: true }).last().click();
    await dialog.getByRole('button', { name: 'Save Details' }).click();
    await expect(dialog).not.toBeVisible();
    await createApp(page, 'Other Co', 'Designer', 'APPLIED');
    await page.getByRole('button', { name: 'Analytics', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Coding challenges' })).toContainText('2 across 1 application');
    await page.getByRole('button', { name: 'All Time' }).click();
    await expect(page.getByText('Coding Challenge Rate').locator('../..')).toContainText('50%');
    await expect(page.getByText('Interview Pass Rate').locator('../..')).toContainText('100%');
    await expect(page.getByText('Interview Fail Rate').locator('../..').locator('p').first()).toHaveText('0%');
    await expect(page.getByText('Avg Days to Interview').locator('../..')).toContainText('4d');
    await page.getByRole('textbox', { name: 'Search applications' }).fill('Other Co');
    await expect(page.getByText('Coding Challenge Rate').locator('../..').locator('p').first()).toHaveText('0%');
  });

  test.describe('Report Generator', () => {
    test.beforeEach(async ({ page }) => {
      await createApp(page, 'Report Co', 'Dev', 'INTERVIEWING');
      await page.getByRole('button', { name: 'Analytics' }).click();
    });

    test('should run a report with All Time preset', async ({ page }) => {
      await page.getByRole('button', { name: 'All Time' }).click();

      // Use exact:true to avoid matching "Total Applications" in the funnel
      await expect(page.getByText('Total', { exact: true })).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Response Rate')).toBeVisible();
      await expect(page.getByText('Interview Rate', { exact: true })).toBeVisible();
      await expect(page.getByText('Offer Rate')).toBeVisible();
      await expect(page.getByText('Status Breakdown')).toBeVisible();
    });

    test('rolling presets include today and cover the selected number of days', async ({ page }) => {
      for (const days of [30, 90]) {
        await page.getByRole('button', { name: 'Last ' + days + 'd' }).click();
        await expect(page.getByText('Current Status Breakdown')).toBeVisible();
        const [start, end] = await page.locator('input[type=date]').evaluateAll(inputs =>
          inputs.map(input => (input as HTMLInputElement).valueAsNumber));
        expect((end - start) / 86400000 + 1).toEqual(days);
      }
    });

    test('should run a report with This Quarter preset', async ({ page }) => {
      await page.getByRole('button', { name: 'This Quarter' }).click();
      await expect(page.getByText('Status Breakdown')).toBeVisible({ timeout: 5000 });
    });

    test('should show empty state for date range with no applications', async ({ page }) => {
      await page.locator('input[type="date"]').first().fill('2020-01-01');
      await page.locator('input[type="date"]').last().fill('2020-01-31');
      await page.getByRole('button', { name: 'Run Report' }).click();
      await expect(page.getByText(/no applications found/i)).toBeVisible({ timeout: 5000 });
    });

    test('should show interview pass/fail rate labels in the report', async ({ page }) => {
      await page.getByRole('button', { name: 'All Time' }).click();
      await expect(page.getByText('Interview Pass Rate')).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Interview Fail Rate')).toBeVisible();
    });
  });
});
