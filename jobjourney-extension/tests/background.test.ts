import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { saveJob } from '../src/background/api';
import { ALARM_NAMES, APP_URL, STORAGE_KEYS } from '../src/shared/constants';

vi.mock('../src/shared/constants', async importOriginal => ({
  ...await importOriginal<typeof import('../src/shared/constants')>(),
  APP_URL: 'https://dashboard.example.com',
  API_BASE_URL: 'https://api.example.com',
}));

const account = { origin: APP_URL, user: { id: 'member' }, tenantId: 'first' };
const storage = vi.fn();
const inject = vi.fn();
const notify = vi.fn();
const alarm = vi.fn();
const listener = { addListener: vi.fn() };
const result = (data: unknown, status = 200) => [{ result: { data, status } }];

beforeAll(async () => {
  const tab = { id: 1, url: APP_URL, status: 'complete' };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: listener, onMessage: listener, getURL: (path: string) => path },
    alarms: { onAlarm: { addListener: alarm } },
    notifications: { onButtonClicked: listener, onClicked: listener, create: notify },
    tabs: { query: async () => [tab], get: async () => tab },
    storage: { local: { get: storage } },
    scripting: { executeScript: inject },
  });
  await import('../src/background/index');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  storage.mockReset().mockResolvedValue({
    [STORAGE_KEYS.ACCOUNT]: account,
    [STORAGE_KEYS.SETTINGS]: { notificationsEnabled: true },
  });
  inject.mockReset();
  notify.mockReset();
});

it('stops a save if the workspace changed during the duplicate check', async () => {
  storage.mockResolvedValueOnce({ [STORAGE_KEYS.ACCOUNT]: account })
    .mockResolvedValueOnce({ [STORAGE_KEYS.ACCOUNT]: { ...account, tenantId: 'second' } });
  inject.mockResolvedValueOnce(result({ isDuplicate: false }));
  await expect(saveJob({ company: 'Example', role: 'Engineer', link: 'https://example.com/job' }))
    .rejects.toThrow(/connect the extension/i);
  expect(inject).toHaveBeenCalledTimes(1);
});

it('still delivers the next reminder if the first job disappeared before acknowledgement', async () => {
  inject.mockResolvedValueOnce(result([
    { id: 'a', company: 'Example', role: 'Developer' },
    { id: 'b', company: 'Second', role: 'Engineer' },
  ])).mockResolvedValueOnce(result({ error: 'Job no longer exists' }, 404))
    .mockResolvedValueOnce(result({ success: true }));
  await alarm.mock.calls[0][0]({ name: ALARM_NAMES.CHECK_REMINDERS });
  expect(notify.mock.calls.map(call => call[0])).toEqual(['reminder-a', 'reminder-b']);
  expect(inject.mock.calls[2][0].args[3].path).toBe('/applications/b/reminder-sent');
});
