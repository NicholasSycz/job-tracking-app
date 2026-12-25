import { test, expect, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openApplications(page: Page, role = 'owner', count?: number) {
  const applications = [
    { id: 'acme', company: 'Acme Studio', role: 'Software Engineer', status: 'APPLIED', dateApplied: '2026-11-22', location: 'Tokyo', salary: '$120k – $150k', link: 'https://example.com/jobs/engineer', reminderEnabled: true, followUpDate: '2026-11-24T09:00:00Z', description: 'Build helpful software with a small team.', createdByUserId: 'mobile-user' },
    { id: 'northstar', company: 'Northstar', role: 'Senior Product Designer', status: 'INTERVIEWING', dateApplied: '2026-11-24', location: 'Remote', description: 'Design the next generation of products.', createdByUserId: 'mobile-user' },
    { id: 'orbit', company: 'Orbit Labs', role: 'Frontend Developer', status: 'OFFER', dateApplied: '2026-11-23', location: 'Osaka', description: '', createdByUserId: 'mobile-user' },
    { id: 'shared', company: 'Shared Workspace Company With A Longer Name', role: 'Senior Engineer for International Product Development', status: 'INTERESTED', dateApplied: '2026-11-21', location: 'Tokyo / Hybrid', description: '', createdByUserId: 'another-user' },
  ];
  if (count) {
    const sample = applications[1];
    applications.length = 0;
    for (let i = 1; i <= count; i++) {
      applications.push({ ...sample, id: String(i), company: 'Company ' + i,
        status: i % 2 ? 'APPLIED' : 'INTERVIEWING' });
    }
  }
  const bulkRequests: { ids: string[]; status: string }[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'mobile-applications-test');
    localStorage.setItem('tenant_id', 'mobile-workspace');
  });
  const handle = async (route: import('@playwright/test').Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/auth/me') return route.fulfill({ json: {
      user: { id: 'mobile-user', name: 'Example User', email: 'mobile@example.test' }, tenantId: 'mobile-workspace', role,
    } });
    if (path.endsWith('/applications/bulk') && request.method() === 'PATCH') {
      const body = request.postDataJSON();
      bulkRequests.push(body);
      applications.forEach(application => { if (body.ids.includes(application.id)) application.status = body.status; });
      return route.fulfill({ json: { updated: body.ids.length } });
    }
    if (path.endsWith('/applications')) return route.fulfill({ json: applications });
    if (path.includes('/applications/') && request.method() === 'DELETE') {
      const index = applications.findIndex(application => application.id === path.split('/').pop());
      applications.splice(index, 1);
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/unread-count')) return route.fulfill({ json: { count: 0 } });
    if (path === '/api/goals/current') return route.fulfill({ json: { target: 25 } });
    if (path === '/api/settings') return route.fulfill({ json: { applicationGoal: 25, jobSources: null, recruitingServices: null, interviewTypes: null } });
    return route.fulfill({ json: [] });
  };
  await page.route('**/api/**', handle);
  await page.route('**/auth/**', handle);
  await page.goto('/?view=applications');
  await expect(page.getByRole('article').first()).toBeVisible();
  if (!count) await expect(page.getByRole('article')).toHaveCount(4);
  return { applications, bulkRequests };
}

async function expectNoOverflow(page: Page) {
  const sizes = await page.locator('main').evaluate(main => ({ width: main.clientWidth, content: main.scrollWidth }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.width + 1);
}

test('list pages follow the full sort and reset on search, filter and page size changes', async ({ page }) => {
  await openApplications(page, 'owner', 81);
  const pages = page.getByRole('navigation', { name: 'Application pages' });
  const rows = page.getByRole('article');
  const first = rows.first().locator('h3 + p');
  await expect(rows).toHaveCount(10);
  await expect(pages).toContainText('1–10 of 81 applications');
  await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await pages.getByRole('button', { name: 'Page 9', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(first).toHaveText('Company 81');
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await rows.getByRole('button', { name: 'Delete application' }).click();
  await expect(pages).toContainText('71–80 of 80 applications');
  await expect(first).toBeInViewport();
  const company = page.getByRole('button', { name: 'Sort by Company' });
  await company.click();
  await expect(first).toHaveText('Company 1');
  await company.click();
  await expect(first).toHaveText('Company 80');
  await pages.getByRole('button', { name: 'Next page' }).click();
  await expect(first).toHaveText('Company 70');
  await page.getByRole('textbox', { name: 'Search applications' }).fill('Company 2');
  await expect(pages).toContainText('1–10 of 11 applications');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await pages.getByRole('button', { name: 'Page 8', exact: true }).click();
  await page.getByRole('button', { name: 'APPLIED', exact: true }).click();
  await expect(pages).toContainText('1–10 of 40 applications');
  await pages.getByRole('button', { name: 'Next page' }).click();
  await pages.getByLabel('Rows per page').selectOption('25');
  await expect(pages).toContainText('1–25 of 40 applications');
  await page.reload();
  await expect(rows).toHaveCount(25);
  await expect(pages.getByLabel('Rows per page')).toHaveValue('25');
  await page.setViewportSize({ width: 768, height: 900 });
  await expectNoOverflow(page);
});

test('bulk selection is explicit across pages and exports include all matching pages', async ({ page }) => {
  await openApplications(page, 'owner', 43);
  await page.getByRole('button', { name: 'APPLIED', exact: true }).click();
  await page.getByRole('button', { name: 'Select this page' }).click();
  await expect(page.getByText('10 applications selected')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('10 applications selected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deselect application', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Select all 22 results' }).click();
  await expect(page.getByText('22 applications selected')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export as JSON' }).click();
  const file = await (await downloaded).path();
  const jobs = JSON.parse(await readFile(file, 'utf8'));
  expect(jobs).toHaveLength(22);
  expect(jobs[21].company).toBe('Company 43');
  await page.getByRole('textbox', { name: 'Search applications' }).fill('Company 43');
  await expect(page.getByText('1 application selected')).toBeVisible();
});

test('tiles can be loaded manually when automatic scrolling is unavailable', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'IntersectionObserver', { value: undefined }); });
  await page.setViewportSize({ width: 320, height: 740 });
  await openApplications(page, 'owner', 14);
  const more = page.getByRole('button', { name: 'Load more' });
  await more.scrollIntoViewIfNeeded();
  await expect(page.getByRole('article')).toHaveCount(12);
  await more.click();
  await expect(page.getByRole('article')).toHaveCount(14);
  await expect(more).toHaveCount(0);
  await expectNoOverflow(page);
});

for (const width of [390, 1280]) {
  test(`tiles append as the workspace scrolls and stop at the last match at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await openApplications(page, 'owner', 29);
    if (width >= 768) await page.getByRole('button', { name: 'Card view' }).click();
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(12);
    await expect(page.getByRole('navigation', { name: 'Application pages' })).toHaveCount(0);
    const scroll = () => page.locator('main').evaluate(el => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    await scroll();
    await expect(rows).toHaveCount(24);
    await scroll();
    await expect(rows).toHaveCount(29);
    await expect(rows.last().locator('h3 + p')).toHaveText('Company 29');
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
    await expectNoOverflow(page);
    await page.getByRole('textbox', { name: 'Search applications' }).fill('Company 29');
    await expect(rows).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(rows).toHaveCount(12);
    await expect(rows.first()).toBeInViewport();
    if (width >= 768) {
      await page.getByRole('button', { name: 'List view' }).click();
      await expect(rows).toHaveCount(10);
    }
  });
}

for (const width of [320, 390]) {
  test(`application rows and touch controls fit a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openApplications(page);
    await expectNoOverflow(page);
    const first = page.getByRole('article', { name: 'Senior Product Designer at Northstar', exact: true });
    const height = await first.evaluate(card => card.getBoundingClientRect().height);
    expect(height).toBeLessThan(210);
    const actions = first.getByRole('button', { name: 'Application actions', exact: true });
    const box = await actions.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByText('No description provided.', { exact: true }).filter({ visible: true })).toHaveCount(0);
    if (width === 390) await page.screenshot({ path: '/private/tmp/jobjourney-mobile-applications.png' });
    await actions.click();
    const menu = page.getByRole('menu', { name: 'Application actions', exact: true });
    await expect(menu.getByRole('menuitem', { name: 'Edit application', exact: true })).toBeVisible();
    await expectNoOverflow(page);
    await page.keyboard.press('Escape');
    await expect(menu).not.toBeVisible();
  });
}

test('table headings sort both ways and share the saved order with cards and mobile', async ({ page }) => {
  const { applications } = await openApplications(page);
  const rows = page.getByRole('article');
  const headings = page.getByRole('group', { name: 'Sort applications by column' });
  const column = (name: string) => headings.getByRole('button', { name: 'Sort by ' + name, exact: true });
  const checkOrder = async (...ids: string[]) => {
    const names = ids.map(id => applications.find(job => job.id === id)!.company);
    await expect(rows.locator('h3 + p')).toHaveText(names);
  };
  await expect(column('Applied')).toHaveAttribute('aria-pressed', 'true');
  await checkOrder('northstar', 'orbit', 'acme', 'shared');
  await column('Applied').click();
  await checkOrder('shared', 'acme', 'orbit', 'northstar');
  await column('Position').click();
  await checkOrder('orbit', 'shared', 'northstar', 'acme');
  await column('Position').press('Enter');
  await checkOrder('acme', 'northstar', 'shared', 'orbit');
  await column('Location').click();
  await checkOrder('orbit', 'northstar', 'acme', 'shared');
  await column('Location').click();
  await checkOrder('shared', 'acme', 'northstar', 'orbit');
  await column('Status').click();
  await checkOrder('orbit', 'northstar', 'acme', 'shared');
  await column('Status').click();
  await checkOrder('shared', 'acme', 'northstar', 'orbit');
  await column('Company').click();
  await checkOrder('acme', 'northstar', 'orbit', 'shared');
  await column('Company').click();
  await checkOrder('shared', 'orbit', 'northstar', 'acme');
  await page.getByRole('button', { name: 'Card view' }).click();
  await expect(headings).not.toBeVisible();
  await checkOrder('shared', 'orbit', 'northstar', 'acme');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await checkOrder('shared', 'orbit', 'northstar', 'acme');
  await page.getByRole('button', { name: 'Sort applications' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Company (Z-A)' })).toHaveAttribute('aria-checked', 'true');
});

test('salary sorting uses annual range midpoints, groups currencies and leaves missing amounts last', async ({ page }) => {
  const { applications } = await openApplications(page);
  const compensation = [
    { salaryMin: 90000, salaryMax: 150000, salaryCurrency: 'USD', salaryPeriod: 'YEARLY' },
    { salaryMin: 55, salaryCurrency: 'USD', salaryPeriod: 'HOURLY' },
    { salaryMin: 1200000, salaryCurrency: 'JPY', salaryPeriod: 'MONTHLY' },
    {},
  ];
  await page.route('**/applications', route => route.fulfill({
    json: applications.map((job, i) => ({ ...job, ...compensation[i] })),
  }));
  await page.reload();
  const salary = page.getByRole('button', { name: 'Sort by Salary' });
  const companies = page.getByRole('article').locator('h3 + p');
  await salary.click();
  await expect(companies).toHaveText(['Orbit Labs', 'Acme Studio', 'Northstar', applications[3].company]);
  await salary.click();
  await expect(companies).toHaveText(['Orbit Labs', 'Northstar', 'Acme Studio', applications[3].company]);
  await page.getByRole('textbox', { name: 'Search applications' }).fill('Northstar');
  await expect(companies).toHaveText(['Northstar']);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(companies).toHaveText(['Orbit Labs', 'Northstar', 'Acme Studio', applications[3].company]);
});

test('mobile filters, search and persisted sorting control the visible applications', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApplications(page);
  const filters = page.getByRole('group', { name: 'Filter applications by status' });
  await filters.getByRole('button', { name: 'APPLIED', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toHaveAccessibleName('Software Engineer at Acme Studio');
  await filters.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Sort applications', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Company (A-Z)', exact: true }).click();
  await expect(page.getByRole('article').first()).toHaveAccessibleName('Software Engineer at Acme Studio');
  await page.reload();
  await expect(page.getByRole('article').first()).toHaveAccessibleName('Software Engineer at Acme Studio');
  await page.getByRole('textbox', { name: 'Search applications' }).fill('Orbit');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toHaveAccessibleName('Frontend Developer at Orbit Labs');
});

test('mobile card actions open editing and preserve posting links and deletion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApplications(page);
  const card = page.getByRole('article', { name: 'Software Engineer at Acme Studio', exact: true });
  await card.getByRole('button', { name: 'Edit Software Engineer at Acme Studio', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Refine Application', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close application form', exact: true }).click();
  await card.getByRole('button', { name: 'Application actions', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Application actions', exact: true });
  await expect(menu.getByRole('menuitem', { name: 'View job posting', exact: true })).toHaveAttribute('href', 'https://example.com/jobs/engineer');
  await menu.getByRole('menuitem', { name: 'Delete application', exact: true }).click();
  await expect(card).not.toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(3);
});

test('bulk actions stay above the bottom navigation and update only selected applications', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const state = await openApplications(page);
  await page.getByRole('button', { name: 'Select applications', exact: true }).click();
  await page.getByRole('article', { name: 'Software Engineer at Acme Studio', exact: true }).getByRole('button', { name: 'Select application', exact: true }).click();
  await page.getByRole('article', { name: 'Senior Product Designer at Northstar', exact: true }).getByRole('button', { name: 'Select application', exact: true }).click();
  const bar = page.locator('[aria-label="Selected application actions"]');
  await expect(bar).toBeVisible();
  const bounds = await bar.boundingBox();
  const nav = await page.getByRole('navigation', { name: 'Mobile navigation' }).boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(nav!.y);
  await bar.getByRole('button', { name: 'Change Status', exact: true }).click();
  await bar.getByRole('button', { name: 'REJECTED', exact: true }).click();
  await expect(bar).not.toBeVisible();
  expect(state.bulkRequests).toEqual([{ ids: ['acme', 'northstar'], status: 'REJECTED' }]);
  expect(state.applications.find(application => application.id === 'orbit')?.status).toBe('OFFER');
});

test('mobile list actions keep import and export accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openApplications(page);
  await page.getByRole('button', { name: 'Application list actions', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Application list actions', exact: true });
  const download = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'Export as JSON', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('applications.json');
  await page.getByRole('button', { name: 'Application list actions', exact: true }).click();
  await menu.getByRole('menuitem', { name: 'Import applications', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bulk Import Applications', exact: true })).toBeVisible();
});

test('shared applications keep their edit permissions on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApplications(page, 'member');
  const card = page.getByRole('article', { name: 'Senior Engineer for International Product Development at Shared Workspace Company With A Longer Name', exact: true });
  await card.getByRole('button', { name: 'Application actions', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Application actions', exact: true });
  await expect(menu.getByRole('menuitem', { name: 'Edit application', exact: true })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Delete application', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Select applications', exact: true }).click();
  await card.getByRole('button', { name: 'Select application', exact: true }).click();
  const bar = page.locator('[aria-label="Selected application actions"]');
  await expect(bar.getByRole('button', { name: 'Change Status', exact: true })).toBeDisabled();
  await expect(bar.getByRole('status')).toContainText('You can only modify applications you created.');
});
