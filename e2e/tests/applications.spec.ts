import { test, expect, Page } from '@playwright/test';

const uniqueEmail = () => `test${Date.now()}@example.com`;

// Shared helper: sign up and land on the dashboard
async function signUp(page: Page) {
  const email = uniqueEmail();
  await page.goto('/');
  await page.getByRole('button', { name: /create (an )?account/i }).click();
  await page.getByPlaceholder('name@company.com').fill(email);
  await page.getByPlaceholder('••••••••').fill('password123');
  await page.getByPlaceholder('Alex Explorer').fill(`User ${Date.now()}`);
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('button', { name: 'New Opportunity' })).toBeVisible({ timeout: 10000 });
}

// Open the New Opportunity modal and fill company + role
async function openNewModal(page: Page, company: string, role: string) {
  await page.getByRole('button', { name: 'New Opportunity' }).click();
  await page.getByPlaceholder('Acme Corp').fill(company);
  await page.getByPlaceholder('Senior Engineer').fill(role);
}

test.describe('Applications', () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test.describe('Create Application', () => {
    test('should create a new application', async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Test Company', 'Software Engineer');

      // Use locator('select').first() to target Status unambiguously
      // (Source is now a datalist input, not a select, but both have combobox role)
      await page.locator('select').first().selectOption('APPLIED');
      await page.getByPlaceholder('Remote / Hybrid').fill('Remote');
      await page.getByPlaceholder('$140k - $180k').fill('$150k');
      await page.getByRole('button', { name: /save/i }).click();

      await expect(page.getByText('Application Added')).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Test Company', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Software Engineer' })).toBeVisible();
    });

    test('should require company and role', async ({ page }) => {
      await page.getByRole('button', { name: 'New Opportunity' }).click();
      await expect(page.getByRole('button', { name: /save/i })).toBeDisabled();

      await page.getByPlaceholder('Acme Corp').fill('Test Company');
      await expect(page.getByRole('button', { name: /save/i })).toBeDisabled();

      await page.getByPlaceholder('Senior Engineer').fill('Engineer');
      await expect(page.getByRole('button', { name: /save/i })).toBeEnabled();
    });

    test('should save a selected source on the first save', async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Source Test Co', 'Dev');
      const sourceInput = page.getByPlaceholder('Select or type a source…');
      await sourceInput.fill('We Work Remotely');
      const created = page.waitForResponse(response =>
        response.url().endsWith('/applications') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Save Details' }).click();
      const application = await (await created).json();
      expect(application.source).toBe('weworkremotely');

      await page.goto('/?view=applications');
      await page.getByRole('button', { name: 'Edit Dev at Source Test Co' }).click();
      await expect(sourceInput).toHaveValue('We Work Remotely');
    });

    test('should remember a typed source for future applications and edits', async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Source Test Co', 'Dev');
      const sourceInput = page.getByPlaceholder('Select or type a source…');
      await sourceInput.fill('  AngelList  ');
      await page.getByRole('button', { name: 'Save Details' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();

      await openNewModal(page, 'Second Co', 'Dev');
      const angelList = page.locator('#job-sources-datalist option[value="AngelList" i]');
      await expect(angelList).toHaveCount(1);
      await expect(sourceInput).toHaveValue('');
      await sourceInput.fill('angellist');
      await page.getByRole('button', { name: 'Save Details' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();

      await page.goto('/?view=applications');
      await page.getByRole('button', { name: 'Edit Dev at Source Test Co' }).click();
      await expect(sourceInput).toHaveValue('AngelList');
      await sourceInput.fill('Local Meetup');
      await page.getByRole('button', { name: 'Save Details' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();

      await page.reload();
      await page.getByRole('button', { name: 'Edit Dev at Second Co' }).click();
      await expect(sourceInput).toHaveValue('AngelList');
      await expect(angelList).toHaveCount(1);
      await expect(page.locator('#job-sources-datalist option[value="Local Meetup"]')).toHaveCount(1);
      await expect(page.locator('#job-sources-datalist option[value="LinkedIn"]')).toHaveCount(1);
    });

    test('should only add a source after the application saves and keep the job if settings fail', async ({ page }) => {
      await openNewModal(page, 'Retry Co', 'Dev');
      const source = page.getByPlaceholder('Select or type a source…');
      await source.fill('Community Board');
      let settingsWrites = 0;
      await page.route('**/api/settings', route => {
        if (route.request().method() !== 'PUT') return route.continue();
        settingsWrites++;
        return route.fulfill({ status: 503, json: { error: 'Settings unavailable' } });
      });
      await page.route('**/api/tenants/*/applications', route =>
        route.fulfill({ status: 503, json: { error: 'Save failed' } }), { times: 1 });

      const save = page.getByRole('button', { name: 'Save Details' });
      await save.click();
      await expect(page.getByText('Save Failed', { exact: true })).toBeVisible();
      await expect(source).toHaveValue('Community Board');
      expect(settingsWrites).toBe(0);

      await save.click();
      await expect(page.getByText(/couldn't add the source/i)).toBeVisible();
      await expect(page.getByRole('dialog')).toBeHidden();
      expect(settingsWrites).toBe(1);
      await page.goto('/?view=applications');
      await page.getByRole('button', { name: 'Edit Dev at Retry Co' }).click();
      await expect(source).toHaveValue('Community Board');
    });
  });

  test.describe('Edit Application', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Edit Test Co', 'Developer');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText('Edit Test Co', { exact: true })).toBeVisible();
    });

    test('should edit an existing application', async ({ page }) => {
      await page.getByText('Edit Test Co', { exact: true }).click();
      await page.getByPlaceholder('Acme Corp').fill('Updated Company');
      await page.locator('select').first().selectOption('INTERVIEWING');
      await page.getByRole('button', { name: /save/i }).click();

      await expect(page.getByText('Application Updated')).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Updated Company', { exact: true })).toBeVisible();
    });

    test('should not carry over link from previous modal open', async ({ page }) => {
      // Create a second application with a link
      await openNewModal(page, 'Link Co', 'Dev');
      await page.getByPlaceholder('URL to posting...').fill('https://example.com/job');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText('Link Co', { exact: true })).toBeVisible();

      // Open Link Co, verify link present, close
      await page.getByText('Link Co', { exact: true }).click();
      await expect(page.getByPlaceholder('URL to posting...')).toHaveValue('https://example.com/job');
      await page.getByRole('button', { name: /cancel/i }).click();

      // Open Edit Test Co (no link) — link field must be empty
      await page.getByText('Edit Test Co', { exact: true }).click();
      await expect(page.getByPlaceholder('URL to posting...')).toHaveValue('');
    });
  });

  test.describe('Interview Tracking', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Interview Co', 'Engineer');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText('Interview Co', { exact: true })).toBeVisible();
    });

    test('should show outcome buttons after adding an interview round', async ({ page }) => {
      await page.getByText('Interview Co', { exact: true }).click();
      await page.getByRole('button', { name: /add round/i }).click();
      await page.locator('input[type="datetime-local"]').fill('2026-07-15T10:00');

      await expect(page.getByRole('button', { name: 'Passed' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Failed' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Declined' })).toBeVisible();
    });

    test('should save interview round outcome and notes', async ({ page }) => {
      await page.getByText('Interview Co', { exact: true }).click();
      await page.getByRole('button', { name: /add round/i }).click();
      await page.locator('input[type="datetime-local"]').fill('2026-07-15T10:00');
      await page.getByRole('button', { name: 'Passed' }).click();
      await page.getByPlaceholder(/questions asked|agenda|topics/i).fill('Asked about system design');
      await page.getByRole('button', { name: /save details/i }).click();
      await expect(page.getByText('Application Updated')).toBeVisible({ timeout: 5000 });

      // Reopen and verify the round persisted
      await page.getByText('Interview Co', { exact: true }).click();
      await expect(page.getByRole('button', { name: 'Passed' })).toHaveClass(/bg-emerald/);
      await expect(page.getByPlaceholder(/questions asked|agenda|topics/i)).toHaveValue('Asked about system design');
    });
  });

  test.describe('Delete Application', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();
      await openNewModal(page, 'Delete Test Co', 'Developer');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText('Delete Test Co', { exact: true })).toBeVisible();
    });

    test('should delete an application', async ({ page }) => {
      const card = page.getByText('Delete Test Co', { exact: true }).locator('..').locator('..');
      await card.getByRole('button', { name: 'Delete application' }).click();

      await expect(page.getByText('Application Deleted')).toBeVisible({ timeout: 5000 });
      await expect(page.getByText('Delete Test Co', { exact: true })).not.toBeVisible();
    });
  });

  test.describe('Search and Filter', () => {
    // Creating 3 apps through the UI takes time — give this suite extra headroom
    test.setTimeout(90000);

    test.beforeEach(async ({ page }) => {
      await page.getByRole('button', { name: 'Applications' }).click();

      const apps = [
        { company: 'Google', role: 'Engineer', status: 'APPLIED' },
        { company: 'Meta', role: 'Designer', status: 'INTERVIEWING' },
        { company: 'Apple', role: 'Manager', status: 'OFFER' },
      ];

      for (const app of apps) {
        await openNewModal(page, app.company, app.role);
        await page.locator('select').first().selectOption(app.status);
        await page.getByRole('button', { name: /save/i }).click();
        await expect(page.getByText(app.company, { exact: true })).toBeVisible();
      }
    });

    test('should filter by search query', async ({ page }) => {
      await page.getByPlaceholder('Search...').fill('Google');
      await expect(page.getByText('Google', { exact: true })).toBeVisible();
      await expect(page.getByText('Meta', { exact: true })).not.toBeVisible();
      await expect(page.getByText('Apple', { exact: true })).not.toBeVisible();

      await page.getByPlaceholder('Search...').fill('');
      await expect(page.getByText('Google', { exact: true })).toBeVisible();
      await expect(page.getByText('Meta', { exact: true })).toBeVisible();
      await expect(page.getByText('Apple', { exact: true })).toBeVisible();
    });

    test('should filter by status', async ({ page }) => {
      await page.getByRole('button', { name: 'INTERVIEWING' }).click();
      await expect(page.getByText('Meta', { exact: true })).toBeVisible();
      await expect(page.getByText('Google', { exact: true })).not.toBeVisible();
      await expect(page.getByText('Apple', { exact: true })).not.toBeVisible();
    });
  });

  test.describe('Dashboard Stats', () => {
    test('should update stats when applications are added', async ({ page }) => {
      await expect(page.getByText('0 / 25')).toBeVisible();

      await openNewModal(page, 'Stats Test Co', 'Developer');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText('Stats Test Co', { exact: true })).toBeVisible();

      await expect(page.getByText('1 / 25')).toBeVisible();
    });
  });
});
