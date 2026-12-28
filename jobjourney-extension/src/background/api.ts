import { API_BASE_URL, APP_URL, APPLICATIONS_URL } from '../shared/constants';
import { getAccount, disconnect } from '../shared/storage';
import type { ConnectedAccount, CreateJobRequest, JobApplication, ReminderData } from '../shared/types';

const signIn = 'Sign in to JobJourney, then connect the extension.';
const unavailable = 'Open JobJourney and check your connection and HTTPS certificate.';

export async function isCurrentAccount(expected: ConnectedAccount) {
  const current = await getAccount();
  return current?.user.id === expected.user.id && current.tenantId === expected.tenantId;
}

async function findDashboard(open: boolean): Promise<number> {
  const origin = new URL(APP_URL);
  const tabs = await chrome.tabs.query({ url: origin.protocol + '//' + origin.hostname + '/*' });
  let tab = tabs.find(t => t.url && new URL(t.url).origin === APP_URL && !t.discarded);
  if (!tab && open) tab = await chrome.tabs.create({ url: APPLICATIONS_URL, active: false });
  if (!tab?.id) throw new Error(unavailable);

  const id = tab.id;
  for (let i = 0; i < 60; i++) {
    const current = await chrome.tabs.get(id);
    if (current.status === 'complete' && current.url && new URL(current.url).origin === APP_URL) return id;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(unavailable);
}

interface Request<Body = unknown> {
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  body?: Body;
}

// Runs only in the isolated world of the configured dashboard. No bearer token
// or password is passed through extension messages or saved by the extension.
async function requestInDashboard(app: string, api: string, account: ConnectedAccount | null, request: Request<string>) {
  if (location.origin !== app) return { status: 0 };
  const token = localStorage.getItem('auth_token');
  if (!token) return { status: 401 };
  if (account) {
    // Detect a different account signing in, even when both share a workspace.
    // The API authenticates every request. This check just prevents stale saves.
    try {
      const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (claims.userId !== account.user.id || localStorage.getItem('tenant_id') !== account.tenantId) {
        return { status: 401 };
      }
    } catch {
      return { status: 401 };
    }
  }
  const prefix = account ? '/api/tenants/' + encodeURIComponent(account.tenantId) : '';
  try {
    const result = await fetch(api + prefix + request.path, {
      method: request.method || 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: request.body,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    const data = await result.json();
    return { status: result.status, data };
  } catch {
    return { status: 0 };
  }
}

async function send<T>(account: ConnectedAccount | null, request: Request, open = true): Promise<T> {
  const tabId = await findDashboard(open);
  // Serialize before injection. Chrome can drop null object properties in
  // executeScript arguments, including the explicit null for text-only pay.
  const serialized = { ...request, body: JSON.stringify(request.body) };
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: requestInDashboard,
    args: [APP_URL, API_BASE_URL, account, serialized],
  }).catch(() => []);
  const result = injection?.result;
  if (!result?.status) throw new Error(unavailable);
  if (result.status === 401) {
    if (account && await isCurrentAccount(account)) await disconnect();
    throw new Error(signIn);
  }
  if (result.status >= 400) throw new Error(result.data?.error || 'JobJourney could not complete the request.');
  return result.data;
}

export async function connect(): Promise<ConnectedAccount> {
  const { user, tenantId } = await send<ConnectedAccount>(null, { path: '/auth/me' });
  if (!user?.id || !tenantId) throw new Error(signIn);
  return { user: { id: user.id, name: user.name, email: user.email }, tenantId, origin: APP_URL };
}

export async function requireAccount() {
  const account = await getAccount();
  if (!account) throw new Error(signIn);
  return account;
}

export async function saveJob(job: CreateJobRequest): Promise<{ duplicate: boolean }> {
  const account = await requireAccount();
  const query = new URLSearchParams();
  if (job.link) query.set('link', job.link);
  if (job.externalJobId) query.set('externalJobId', job.externalJobId);
  if (query.size) {
    const check = await send<{ isDuplicate: boolean }>(account, {
      path: '/applications/check-duplicate?' + query,
    });
    if (check?.isDuplicate) return { duplicate: true };
    if (check?.isDuplicate !== false) throw new Error('Could not check for a duplicate. Try again.');
  }
  if (!await isCurrentAccount(account)) throw new Error(signIn);
  const saved = await send<JobApplication>(account, { method: 'POST', path: '/applications', body: job });
  if (!saved?.id) throw new Error('Could not confirm the save. Check your dashboard.');
  return { duplicate: false };
}

export async function listJobs() {
  return send<JobApplication[]>(await requireAccount(), { path: '/applications' });
}

export async function updateJob(id: string, body: Partial<CreateJobRequest>) {
  return send<JobApplication>(await requireAccount(), {
    path: '/applications/' + encodeURIComponent(id), method: 'PUT', body,
  });
}

export const remindersApi = {
  async getPending(account: ConnectedAccount) {
    return send<ReminderData[]>(account, { path: '/reminders/pending' }, false);
  },
  async markSent(account: ConnectedAccount, id: string) {
    return send(account, { path: '/applications/' + encodeURIComponent(id) + '/reminder-sent', method: 'POST' }, false);
  },
  async updateReminder(id: string, body: { followUpDate?: string; reminderEnabled?: boolean; reminderSentAt?: null }) {
    return send<JobApplication>(await requireAccount(), {
      path: '/applications/' + encodeURIComponent(id) + '/reminder', method: 'PATCH', body,
    });
  },
  snooze(id: string, days: number) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return this.updateReminder(id, { followUpDate: date.toISOString(), reminderSentAt: null });
  },
};
