import { expect, chromium, test, type BrowserContext, type Page } from '@playwright/test';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import { execFileSync } from 'node:child_process';

const extensionRoot = path.resolve(__dirname, '../../jobjourney-extension');
const fixtureOrigin = 'https://jobjourney.example.test';

function buildExtension(directory: string, origin: string) {
  // Override both addresses so local deployment settings never enter the test bundle.
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', directory], {
    cwd: extensionRoot,
    env: { ...process.env, VITE_APP_URL: origin, VITE_API_BASE_URL: origin },
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  const url = new URL(origin);
  expect(manifest.host_permissions).toEqual([url.protocol + '//' + url.hostname + '/*']);
  return manifest;
}

let fixtureBuild: string;
let dashboard: string;
let server: Server | undefined;
let context: BrowserContext;
let popup: Page;
let app: Page;
let saved: Record<string, unknown>[];
let failCheck: boolean;

test.beforeAll(async ({}, info) => {
  fixtureBuild = path.join(info.project.outputDir, 'extension-' + info.workerIndex);
  buildExtension(fixtureBuild, fixtureOrigin);
});

test.beforeEach(async ({}, testInfo) => {
  saved = [];
  failCheck = false;
  dashboard = fixtureOrigin;
  let extension = fixtureBuild;
  if (testInfo.tags.includes('@toolbar')) {
    // Extension-created tabs can navigate before Playwright attaches. Use a
    // loopback origin so reopening the tab never hits a live dashboard.
    server = createServer((_, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<h1>JobJourney</h1>');
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server unavailable');
    dashboard = 'http://localhost:' + address.port;
    extension = testInfo.outputPath('extension');
    const manifest = buildExtension(extension, dashboard);
    // Headless Chromium can't physically click the toolbar to grant activeTab.
    // Give only this temporary build access to the fixture origin.
    const file = path.join(extension, 'manifest.json');
    manifest.host_permissions.push('https://careers.example.test/*');
    fs.writeFileSync(file, JSON.stringify(manifest));
  }

  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const token = 'test.' + Buffer.from(JSON.stringify({ userId: 'owner' })).toString('base64url') + '.test';
  await context.route(/^https?:/, async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== dashboard) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<h1>JobJourney</h1>' });
    const headers = req.headers();
    if (headers.authorization !== 'Bearer ' + token) return route.fulfill({ status: 401, json: {} });
    if (url.pathname === '/auth/me') return route.fulfill({ json: {
      user: { id: 'owner', email: 'owner@example.test', name: 'Owner' }, tenantId: 'workspace',
    } });
    if (url.pathname === '/api/tenants/workspace/applications/check-duplicate') {
      if (failCheck) return route.fulfill({ status: 503, json: { error: 'Check unavailable' } });
      return route.fulfill({ json: { isDuplicate: saved.some(j => j.link === url.searchParams.get('link')) } });
    }
    if (url.pathname === '/api/tenants/workspace/applications') {
      if (req.method() === 'GET') return route.fulfill({ json: saved });
      if (headers.origin !== dashboard || req.method() !== 'POST') return route.fulfill({ status: 403, json: {} });
      const job = { ...req.postDataJSON(), id: String(saved.length + 1) };
      saved.push(job);
      return route.fulfill({ status: 201, json: job });
    }
    return route.abort();
  });

  app = await context.newPage();
  await app.goto(dashboard);
  await app.evaluate(value => {
    localStorage.setItem('auth_token', value);
    localStorage.setItem('tenant_id', 'workspace');
  }, token);
  popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto('chrome-extension://' + id + '/popup.html');
  if (testInfo.tags.includes('@toolbar')) await popup.screenshot({ path: testInfo.outputPath('connect.png') });
  await popup.getByRole('button', { name: 'Connect to JobJourney' }).click();
  await expect(popup.getByText('owner@example.test')).toBeVisible();
  const storage = await worker.evaluate('chrome.storage.local.get(null)');
  expect(JSON.stringify(storage)).not.toContain(token);
});

test.afterEach(async () => {
  await context?.close();
  server?.close();
  server = undefined;
});

async function posting(url: string, html: string) {
  const page = await context.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8">' + html }));
  await page.goto(url);
  await page.bringToFront();
  return page;
}

const linkedIn = '<section class="jobs-search__job-details"><h1>Developer</h1>' +
  '<div class="job-details-jobs-unified-top-card__company-name">Aster</div>' +
  '<div class="jobs-unified-top-card__bullet">Boston, MA</div>' +
  '<div class="salary-main-rail__data-body">$110K–$140K per year</div>' +
  '<p id="job-details">Build useful tools.</p></section>';

test('one click saves the selected posting, blocks repeats and follows in-page navigation', async () => {
  const page = await posting('https://www.linkedin.com/jobs/search/?currentJobId=123&trk=feed', linkedIn);
  const button = page.locator('#jobjourney-save-btn');
  await expect(button).toBeVisible();
  await button.evaluate(el => (el as HTMLElement).click());
  expect(saved).toHaveLength(0);
  await button.click();
  await expect(button).toHaveText('Saved to JobJourney');
  expect(saved[0]).toMatchObject({
    role: 'Developer', company: 'Aster', status: 'INTERESTED', source: 'linkedin',
    location: 'Boston, MA', salary: '$110K–$140K per year', salaryMin: 110000, salaryMax: 140000,
    salaryCurrency: 'USD', salaryPeriod: 'YEARLY',
    description: 'Build useful tools.', link: 'https://www.linkedin.com/jobs/view/123/', externalJobId: '123',
  });
  await page.reload();
  await button.click();
  await expect(button).toHaveText('Already in JobJourney');
  expect(saved).toHaveLength(1);
  await page.evaluate(() => {
    history.pushState({}, '', '?currentJobId=456');
    document.querySelector('h1')!.textContent = 'Designer';
  });
  await expect(button).toHaveText('Save to JobJourney');
  await button.click();
  await expect(button).toHaveText('Saved to JobJourney');
  expect(saved[1]).toMatchObject({ role: 'Designer', externalJobId: '456' });
});

test('toolbar reads a company page, allows corrections and reopens the dashboard for a save', { tag: '@toolbar' }, async ({}, testInfo) => {
  const schema = { '@graph': [{ '@type': ['JobPosting'], title: 'Engineer', hiringOrganization: { name: 'Sora' },
    jobLocation: { address: { addressLocality: 'Tokyo', addressCountry: 'JP' } },
    baseSalary: { currency: 'JPY', value: { minValue: 7000000, maxValue: 9500000, unitText: 'YEAR' } },
    description: '<p>Code &amp; design.</p><p>Help users.</p>',
  }] };
  await app.close();
  await posting('https://careers.example.test/jobs/42?utm_source=newsletter',
    '<script type="application/ld+json">{bad json</script><script type="application/ld+json">' + JSON.stringify(schema) + '</script>');
  await popup.reload();
  await expect(popup.getByLabel('Company')).toHaveValue('Sora');
  await expect(popup.getByLabel('Job title')).toHaveValue('Engineer');
  await expect(popup.getByLabel('Location')).toHaveValue('Tokyo, JP');
  await expect(popup.getByLabel('Salary from')).toHaveValue('7,000,000');
  await expect(popup.getByLabel('Salary to')).toHaveValue('9,500,000');
  await expect(popup.getByLabel('Currency')).toHaveValue('JPY');
  await expect(popup.getByLabel('Pay period')).toHaveValue('YEARLY');
  await expect(popup.getByRole('button', { name: 'Save to JobJourney' })).toBeInViewport();
  await popup.screenshot({ path: testInfo.outputPath('capture.png') });
  expect(saved).toHaveLength(0);
  await popup.getByLabel('Job title').fill('Platform Engineer');
  await popup.getByLabel('Salary to').fill('invalid');
  await expect(popup.getByRole('button', { name: 'Save to JobJourney' })).toBeDisabled();
  await popup.getByLabel('Salary to').fill('10m');
  await popup.getByRole('button', { name: 'Save to JobJourney' }).click();
  await expect(popup.locator('body')).toContainText('Saved to JobJourney', { timeout: 12000 });
  expect(saved[0]).toMatchObject({ role: 'Platform Engineer', company: 'Sora', link: 'https://careers.example.test/jobs/42',
    salaryMin: 7000000, salaryMax: 10000000, salaryPeriod: 'YEARLY', salaryCurrency: 'JPY',
    description: 'Code & design.\nHelp users.', source: 'careers.example.test' });
  expect(saved[0].salary).toContain('10,000,000');
});

test('reads Japanese job detail tables and supports clearing all captured pay', { tag: '@toolbar' }, async () => {
  const html = '<main><h1>採用情報</h1><dl><dt>会社名</dt><dd>空株式会社</dd><dt>職種</dt><dd>デザイナー</dd></dl>' +
    '<table><tr><th>勤務地</th><td>東京</td></tr><tr><th>月給</th><td>３０万円～４０万円</td></tr></table></main>';
  const page = await posting('https://jp.indeed.com/viewjob?jk=tokyo', html);
  await page.locator('#jobjourney-save-btn').click();
  await expect(page.locator('#jobjourney-save-btn')).toHaveText('Saved to JobJourney');
  expect(saved[0]).toMatchObject({
    role: 'デザイナー', company: '空株式会社', location: '東京', salaryCurrency: 'JPY',
    salaryMin: 300000, salaryMax: 400000, salaryPeriod: 'MONTHLY',
  });
  await posting('https://careers.example.test/jobs/tokyo2', html);
  await popup.reload();
  await expect(popup.getByLabel('Pay period')).toHaveValue('MONTHLY');
  await popup.getByRole('button', { name: 'Clear salary' }).click();
  await popup.getByRole('button', { name: 'Save to JobJourney' }).click();
  await expect(popup.getByText('Saved to JobJourney')).toBeVisible();
  expect(Object.keys(saved[1]).filter(key => key.startsWith('salary'))).toEqual([]);
});

test('reads labeled details and pay in the selected job description only', async () => {
  const page = await posting('https://www.indeed.com/viewjob?jk=sample',
    '<p>Company: Other employer</p><p>Salary: $100,000</p><div id="jobsearch-ViewjobPaneWrapper">' +
    '<p>Company: Aster</p><p>Job title: Designer</p><p>Location: Remote</p>' +
    '<div id="jobDescriptionText">3 years of experience<br>The base pay is $40.50 – $52 an hour.</div></div>');
  const button = page.locator('#jobjourney-save-btn');
  await button.click();
  await expect(button).toHaveText('Saved to JobJourney');
  expect(saved[0]).toMatchObject({ company: 'Aster', role: 'Designer', location: 'Remote',
    salaryMin: 40.50, salaryMax: 52, salaryPeriod: 'HOURLY', salaryCurrency: 'USD' });
});

test('captures nested job metadata even when address and hourly pay have no visible text', async () => {
  const page = await posting('https://job-boards.greenhouse.io/acme/jobs/123',
    '<main itemscope itemtype="https://schema.org/JobPosting"><meta itemprop="title" content="Analyst">' +
    '<div itemprop="hiringOrganization"><meta itemprop="name" content="Oasis"></div>' +
    '<div itemprop="jobLocation"><meta itemprop="addressLocality" content="Ottawa">' +
    '<meta itemprop="addressRegion" content="ON"></div>' +
    '<div itemprop="baseSalary"><meta itemprop="currency" content="CAD"><div itemprop="value">' +
    '<meta itemprop="minValue" content="35.25"><meta itemprop="maxValue" content="46">' +
    '<meta itemprop="unitCode" content="HUR"></div></div></main>');
  const button = page.locator('#jobjourney-save-btn');
  await button.click();
  await expect(button).toHaveText('Saved to JobJourney');
  expect(saved[0]).toMatchObject({ company: 'Oasis', role: 'Analyst', location: 'Ottawa, ON',
    salaryMin: 35.25, salaryMax: 46, salaryPeriod: 'HOURLY', salaryCurrency: 'CAD' });
});

test('preserves weekly pay as text without triggering yearly inference in the API', async () => {
  const page = await posting('https://www.indeed.com/viewjob?jk=week',
    '<h1>Analyst at Example</h1><div id="salaryInfoAndJobType">$1500 per week</div>');
  const button = page.locator('#jobjourney-save-btn');
  await button.click();
  await expect(button).toHaveText('Saved to JobJourney');
  expect(saved[0]).toMatchObject({ role: 'Analyst', company: 'Example', salary: '$1500 per week', salaryMin: null });
  expect(saved[0]).not.toHaveProperty('salaryPeriod');
});

test('no save on a failed duplicate check or after the dashboard signs out', async () => {
  const page = await posting('https://jp.indeed.com/viewjob?jk=ABC',
    '<h1>QA Engineer</h1><div data-testid="inlineHeader-companyName">Aster</div>');
  const button = page.locator('#jobjourney-save-btn');
  failCheck = true;
  await button.click();
  await expect(button).toHaveText('Check unavailable');
  expect(saved).toHaveLength(0);
  failCheck = false;
  await app.evaluate(() => localStorage.clear());
  await button.click();
  await expect(button).toContainText('Sign in');
  await expect(popup.getByRole('button', { name: 'Connect to JobJourney' })).toBeVisible();
  expect(saved).toHaveLength(0);
});

test('incomplete and ambiguous postings stay unsaved, and the button respects settings', async () => {
  const page = await posting('https://job-boards.greenhouse.io/acme/jobs/87', '<h1>Product Designer</h1>');
  const button = page.locator('#jobjourney-save-btn');
  await button.click();
  await expect(button).toHaveText('Complete details in the extension');
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(['Designer', 'Engineer'].map(title => ({
      '@type': 'JobPosting', title, hiringOrganization: { name: 'Aster' },
    })));
    document.head.appendChild(script);
  });
  await button.click();
  await expect(button).toHaveText('Complete details in the extension');
  await popup.getByRole('button', { name: 'Settings' }).click();
  await popup.getByRole('checkbox', { name: /One-click save/ }).uncheck();
  await expect(button).toHaveCount(0);
  await popup.getByRole('checkbox', { name: /One-click save/ }).check();
  await expect(button).toBeVisible();
  expect(saved).toHaveLength(0);
});
