import { test, expect, Page, Route } from '@playwright/test';

const job = {
  id: 'assistant-job', company: 'Acme', role: 'Frontend Engineer', status: 'INTERESTED', location: 'Tokyo',
  source: 'ai_assistant', createdByUserId: 'member', dateApplied: '2026-12-26', description: 'Build dashboards.',
  link: 'https://jobs.example.com/opening/123',
};

// Exercise the UI without sending a key, a résumé or a search to an external provider.
async function openSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'assistant-test');
    localStorage.setItem('tenant_id', 'workspace');
  });
  const modelOptions = {
    openai: ['gpt-5.4-mini', 'gpt-5.4', 'gpt-5.5'],
    anthropic: ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-opus-5-6'],
    groq: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  };
  const initial = { ready: true, connected: false, connectionId: null, provider: 'openai', model: 'gpt-5.4-mini', modelOptions,
    tavilyConnected: false, running: false, settings: null, planVersion: null, lastResults: null, lastRunAt: null, lastError: null };
  const state: Record<string, unknown> = { ...initial };
  const jobs: typeof job[] = [];
  const handle = async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/auth/me') return route.fulfill({ json: {
      user: { id: 'member', name: 'Test User', email: 'member@example.test' }, tenantId: 'workspace', role: 'owner',
    } });
    if (path.endsWith('/applications')) return route.fulfill({ json: jobs });
    if (path.endsWith('/assistant/connection')) {
      if (req.method() === 'DELETE') Object.assign(state, initial);
      else {
        const { provider, model, tavilyApiKey } = req.postDataJSON();
        Object.assign(state, { connected: true, connectionId: 'test-connection' + (tavilyApiKey ? '-search' : ''), provider,
          tavilyConnected: provider === 'groq' && (!!tavilyApiKey || state.tavilyConnected),
          model: model ?? state.model });
      }
    }
    if (path.endsWith('/assistant/model')) {
      const { model, connectionId, planVersion, expectedModel } = req.postDataJSON();
      expect(req.method()).toBe('PUT');
      expect(connectionId).toBe(state.connectionId);
      expect(planVersion).toBe(state.planVersion);
      expect(expectedModel).toBe(state.model);
      expect(req.postDataJSON()).not.toHaveProperty('apiKey');
      state.model = model;
    }
    if (path.endsWith('/assistant/settings')) {
      const { connectionId, planVersion, expectedModel, ...settings } = req.postDataJSON();
      expect(expectedModel).toBe(state.model);
      expect(connectionId).toBe(state.connectionId);
      expect(planVersion).toBe(state.planVersion);
      state.settings = settings;
      state.planVersion = 'settings-v1';
    }
    if (path.endsWith('/assistant/search')) {
      expect(req.postDataJSON()).toMatchObject({ connectionId: state.connectionId, planVersion: state.planVersion, expectedModel: state.model });
      jobs.push(job);
      state.lastResults = { added: [job], skipped: 1 };
      state.lastRunAt = new Date().toISOString();
      return route.fulfill({ json: state.lastResults });
    }
    if (path.endsWith('/assistant/chat')) return route.fulfill({ json: { answer: 'Lead with your project results.' } });
    if (path.includes('/assistant')) return route.fulfill({ json: state });
    if (path.endsWith('/unread-count')) return route.fulfill({ json: { count: 0 } });
    if (path === '/api/goals/current') return route.fulfill({ json: { target: 25 } });
    if (path === '/api/settings') return route.fulfill({ json: { applicationGoal: 25 } });
    return route.fulfill({ json: [] });
  };
  await page.route('**/api/**', handle);
  await page.route('**/auth/**', handle);
  await page.goto('/');
  const mobile = page.viewportSize()!.width < 1024;
  if (mobile) await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connect your AI provider' })).toBeVisible();
  return state;
}

async function connect(page: Page) {
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('anthropic');
  await page.getByLabel('API key', { exact: true }).fill('fake-browser-test-key');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByRole('button', { name: 'Manage Claude connection' })).toBeVisible();
}

test('saves a recurring plan, adds sourced matches to Applications and gives tailored advice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
  const state = await openSession(page);
  await expect(page.getByRole('button', { name: 'Search and save' })).toBeDisabled();
  await connect(page);
  await page.getByLabel('Job title or keywords').fill('Frontend Engineer');
  await page.getByLabel('Location', { exact: true }).fill('Tokyo');
  await page.getByLabel('Preferences').fill('Hybrid');
  await page.getByLabel('Jobs per search').selectOption('3');
  await page.getByLabel('Automatic search').check();
  await page.getByRole('button', { name: 'Mon', exact: true }).click();
  await page.getByLabel('Search time').fill('17:25');
  await page.getByLabel('Time zone').selectOption('Asia/Tokyo');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Schedule on', { exact: true })).toBeVisible();
  expect(state.settings).toMatchObject({
    role: 'Frontend Engineer', location: 'Tokyo', preferences: 'Hybrid', maxResults: 3, enabled: true,
    days: [2, 3, 4, 5], minute: 1045, timeZone: 'Asia/Tokyo',
  });
  await page.getByRole('button', { name: 'Search and save' }).click();
  await expect(page.getByRole('link', { name: /jobs.example.com/ })).toHaveAttribute('href', job.link);
  await expect(page.getByText('1 added to Interested · 1 already tracked')).toBeVisible();
  await expect(page.getByRole('link', { name: /jobs.example.com/ })).toBeInViewport();
  await page.getByRole('button', { name: job.role, exact: true }).click();
  await expect(page.getByLabel('Source', { exact: true })).toHaveValue('AI Assistant');
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('INTERESTED');
  await page.getByRole('button', { name: 'Close application form' }).click();
  await page.getByRole('button', { name: 'Career chat' }).click();
  await page.getByLabel('Target job').selectOption(job.id);
  await page.getByLabel('Résumé text').fill('I build web apps.');
  await page.getByRole('button', { name: /improve my résumé/ }).click();
  const chat = page.waitForRequest(req => req.url().endsWith('/assistant/chat'));
  await page.getByRole('button', { name: 'Send question' }).click();
  expect((await chat).postDataJSON()).toMatchObject({ resume: 'I build web apps.', jobId: job.id });
  await expect(page.getByRole('log')).toContainText('Lead with your project results.');
  const question = page.getByLabel('Your question');
  await question.fill('Give me an example.');
  const followup = page.waitForRequest(req => req.url().endsWith('/assistant/chat'));
  await question.press('Enter');
  expect((await followup).postDataJSON().messages).toHaveLength(3);
  await page.getByRole('button', { name: 'Clear chat' }).click();
  await expect(page.getByLabel('Résumé text')).toHaveValue('');
  await expect(page.getByRole('log')).not.toContainText('project results');
  await page.getByRole('button', { name: 'Manage Claude connection' }).click();
  await page.getByRole('button', { name: 'Disconnect provider' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connect your AI provider' })).toBeVisible();
  await page.getByRole('button', { name: 'Applications', exact: true }).click();
  const card = page.getByRole('article', { name: 'Frontend Engineer at Acme' });
  await expect(card).toContainText('INTERESTED');
  await expect(card).toContainText('Saved');
});

test('chooses a provider-specific model at setup and switches it without losing chat or search drafts', async ({ page }) => {
  const state = await openSession(page);
  const model = page.getByRole('combobox', { name: 'Model', exact: true });
  await expect(model).toHaveValue('gpt-5.4-mini');
  await model.selectOption('gpt-5.4');
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('anthropic');
  await expect(model).toHaveValue('claude-haiku-4-5');
  await expect(model.locator('option[value="gpt-5.4"]')).toHaveCount(0);
  await model.selectOption('claude-sonnet-4-6');
  await page.getByLabel('API key', { exact: true }).fill('fake-browser-test-key');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByRole('button', { name: 'Manage Claude connection' })).toBeVisible();
  await expect(model).toHaveValue('claude-sonnet-4-6');
  await page.getByLabel('Job title or keywords').fill('Draft title');
  await page.getByRole('button', { name: 'Career chat' }).click();
  const question = page.getByLabel('Your question');
  await question.fill('First question');
  await question.press('Enter');
  await expect(page.getByRole('log')).toContainText('Lead with your project results.');
  await question.fill('Second question');
  await model.selectOption('claude-opus-5-6');
  await expect(model).toHaveValue('claude-opus-5-6');
  expect(state.model).toBe('claude-opus-5-6');
  await expect(question).toHaveValue('Second question');
  await expect(page.getByRole('log')).toContainText('First question');
  const chat = page.waitForRequest(req => req.url().endsWith('/assistant/chat'));
  await question.press('Enter');
  expect((await chat).postDataJSON().expectedModel).toBe('claude-opus-5-6');
  await page.getByRole('button', { name: 'Job search', exact: true }).click();
  await expect(page.getByLabel('Job title or keywords')).toHaveValue('Draft title');
  await page.getByRole('button', { name: 'Manage Claude connection' }).click();
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('openai');
  await expect(page.getByRole('combobox', { name: 'New model' })).toHaveValue('gpt-5.4-mini');
  await expect(model).toHaveValue('claude-opus-5-6');
});

test('starts with Groq chat, adds Tavily without retyping the Groq key and enables job searches', async ({ page }) => {
  const state = await openSession(page);
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('groq');
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue('openai/gpt-oss-20b');
  await expect(page.getByRole('link', { name: 'Get a Groq key' })).toHaveAttribute('href', 'https://console.groq.com/keys');
  await page.getByLabel('Groq API key').fill('gsk_browser-test-key');
  const setup = page.waitForRequest(req => req.url().endsWith('/assistant/connection'));
  await page.getByRole('button', { name: 'Save connection' }).click();
  expect((await setup).postDataJSON()).toEqual({
    apiKey: 'gsk_browser-test-key', provider: 'groq', model: 'openai/gpt-oss-20b', connectionId: null,
  });
  await page.getByLabel('Your question').fill('Help me prepare.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByRole('log')).toContainText('Lead with your project results.');
  await page.getByRole('button', { name: 'Job search', exact: true }).click();
  await page.getByLabel('Job title or keywords').fill('Frontend Engineer');
  await expect(page.getByLabel('Automatic search')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Search and save' })).toBeDisabled();
  await page.getByRole('button', { name: 'Add Tavily key' }).click();
  await expect(page.getByLabel('Groq API key')).toHaveValue('');
  await page.getByLabel('Tavily API key').fill('tvly-browser-test-key');
  const update = page.waitForRequest(req => req.url().endsWith('/assistant/connection'));
  await page.getByRole('button', { name: 'Save connection' }).click();
  expect((await update).postDataJSON()).toEqual({
    tavilyApiKey: 'tvly-browser-test-key', provider: 'groq', connectionId: 'test-connection',
  });
  await page.getByLabel('Automatic search').check();
  await page.getByRole('button', { name: 'Search and save' }).click();
  await expect(page.getByRole('link', { name: /jobs.example.com/ })).toHaveAttribute('href', job.link);
  expect(state.settings).toMatchObject({ enabled: true, role: 'Frontend Engineer' });
});

test('connects both keys on mobile and clears them when switching providers', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openSession(page);
  const provider = page.getByRole('combobox', { name: 'Provider' });
  await provider.selectOption('groq');
  const groq = page.getByLabel('Groq API key');
  const tavily = page.getByLabel('Tavily API key');
  await groq.fill('gsk_browser-test-key');
  await tavily.fill('tvly-browser-test-key');
  await provider.selectOption('openai');
  await expect(page.getByLabel('API key', { exact: true })).toHaveValue('');
  await provider.selectOption('groq');
  await expect(tavily).toHaveValue('');
  await expect(groq).toHaveValue('');
  await groq.fill('gsk_browser-test-key');
  await tavily.fill('tvly-browser-test-key');
  await page.getByRole('combobox', { name: 'Model' }).selectOption('openai/gpt-oss-120b');
  const width = () => page.locator('.ai-workspace').evaluate(el => el.scrollWidth - el.clientWidth);
  expect(await width()).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Save connection' }).click();
  await expect(page.getByRole('button', { name: 'Manage Groq connection' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue('openai/gpt-oss-120b');
  await expect(page.getByLabel('Automatic search')).toBeEnabled();
  expect(await width()).toBeLessThanOrEqual(1);
});

test('keeps the saved model visible after a failed switch', async ({ page }) => {
  await openSession(page);
  await connect(page);
  const model = page.getByRole('combobox', { name: 'Model', exact: true });
  await page.route('**/assistant/model', route => route.fulfill({ status: 409,
    json: { error: 'Wait for the current search to finish before changing models.' } }), { times: 1 });
  await model.selectOption('claude-sonnet-4-6');
  await expect(page.getByRole('alert')).toContainText('current search');
  await expect(model).toHaveValue('claude-haiku-4-5');
  await expect(model).toBeEnabled();
});

test('explains depleted OpenAI credits and keeps the question available to retry', async ({ page }) => {
  await openSession(page);
  await page.getByLabel('API key', { exact: true }).fill('fake-browser-test-key');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByRole('button', { name: 'Manage OpenAI connection' })).toBeVisible();
  await page.getByRole('button', { name: 'Career chat' }).click();
  await page.route('**/assistant/chat', route => route.fulfill({ status: 502,
    json: { code: 'ASSISTANT_CREDITS', error: 'This organization has run out of credits.' } }), { times: 1 });
  const question = page.getByLabel('Your question');
  await question.fill('Help me prepare.');
  await question.press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('run out of credits');
  await expect(alert.getByRole('link', { name: 'OpenAI API billing' })).toHaveAttribute('href',
    'https://platform.openai.com/account/billing/overview');
  await expect(question).toHaveValue('Help me prepare.');
  await question.press('Enter');
  await expect(page.getByRole('log')).toContainText('Lead with your project results.');
  await expect(alert).toHaveCount(0);
});

test('returning after a missed schedule update refreshes jobs without discarding unsaved preferences', async ({ page }) => {
  const state = await openSession(page);
  await connect(page);
  await page.getByLabel('Job title or keywords').fill('Engineer');
  await page.getByLabel('Automatic search').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Schedule on', { exact: true })).toBeVisible();
  await page.getByLabel('Preferences').fill('Keep my draft');
  state.lastRunAt = new Date().toISOString();
  state.lastResults = { added: [job], skipped: 0 };
  await page.route('**/applications', route => route.fulfill({ json: [job] }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: job.role, exact: true })).toBeVisible();
  await expect(page.getByLabel('Preferences')).toHaveValue('Keep my draft');
});

test('assistant controls fit on a small phone and compact desktop', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openSession(page);
  const checkWidth = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.ai-workspace').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await checkWidth();
  await connect(page);
  await page.getByLabel('Automatic search').check();
  await checkWidth();
  await page.getByRole('button', { name: 'Career chat' }).click();
  await expect(page.getByLabel('Your question')).toBeVisible();
  await page.getByRole('button', { name: 'Add context' }).click();
  await expect(page.getByLabel('Résumé text')).toBeVisible();
  await checkWidth();
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(page.getByRole('button', { name: 'Assistant', exact: true })).toBeInViewport();
  await checkWidth();
});
