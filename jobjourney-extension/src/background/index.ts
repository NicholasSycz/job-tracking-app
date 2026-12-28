import { ALARM_NAMES, ALARM_INTERVALS, APPLICATIONS_URL } from '../shared/constants';
import { getAccount, setAccount, disconnect, getSettings, setSettings } from '../shared/storage';
import { connect, saveJob, listJobs, updateJob, remindersApi, isCurrentAccount } from './api';
import { ApplicationStatus, type Message, type ExtensionSettings, type CreateJobRequest } from '../shared/types';

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  // Remove credentials from earlier localhost-only versions.
  await chrome.storage.local.remove(['auth_token', 'tenant_id', 'user']);
  await chrome.alarms.create(ALARM_NAMES.CHECK_REMINDERS, {
    periodInMinutes: ALARM_INTERVALS.CHECK_REMINDERS,
  });
});

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== ALARM_NAMES.CHECK_REMINDERS) return;
  const account = await getAccount();
  if (!account || !(await getSettings()).notificationsEnabled) return;
  // Poll only an already-open dashboard. Never open tabs for background tasks.
  try {
    for (const item of await remindersApi.getPending(account)) {
      if (!await isCurrentAccount(account)) return;
      try {
        await chrome.notifications.create('reminder-' + item.id, {
          type: 'basic', iconUrl: chrome.runtime.getURL('icons/jobjourney.png'),
          title: 'Follow-up reminder', message: 'Follow up on ' + item.role + ' at ' + item.company,
          buttons: [{ title: 'Open JobJourney' }, { title: 'Snooze 1 day' }],
          priority: 2, requireInteraction: true,
        });
        await remindersApi.markSent(account, item.id);
      } catch {
        // A deleted or unavailable job must not prevent delivery of the remaining reminders.
      }
    }
  } catch {
    // The browser may be offline or the dashboard closed. Retry on the next alarm.
  }
});

async function handleReminder(id: string, action = 0) {
  if (!id.startsWith('reminder-')) return;
  if (action === 1) await remindersApi.snooze(id.slice('reminder-'.length), 1);
  else await chrome.tabs.create({ url: APPLICATIONS_URL });
  await chrome.notifications.clear(id);
}
chrome.notifications.onButtonClicked.addListener(handleReminder);
chrome.notifications.onClicked.addListener(handleReminder);

const pendingSaves = new Set<string>();
async function save(data: CreateJobRequest) {
  const company = data.company.trim();
  const role = data.role.trim();
  if (!company || !role) throw new Error('Add a company and job title in the extension.');
  const link = data.link?.trim();
  if (link && !/^https?:\/\//i.test(link)) throw new Error('Use an HTTP or HTTPS job posting link.');
  const key = link || data.externalJobId || JSON.stringify([company, role]);
  if (pendingSaves.has(key)) throw new Error('Already saving this job.');
  pendingSaves.add(key);
  try {
    const now = new Date();
    const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return await saveJob({
      ...data, company, role, link, source: data.source?.trim() || 'extension',
      status: data.status || ApplicationStatus.INTERESTED, dateApplied: data.dateApplied || localDate,
    });
  } finally {
    pendingSaves.delete(key);
  }
}

async function handleMessage({ type, payload }: Message, sender: chrome.runtime.MessageSender) {
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  if (sender.id !== chrome.runtime.id || (!popup && type !== 'GET_SETTINGS' && type !== 'SAVE_JOB')) {
    throw new Error('Open the JobJourney extension.');
  }
  switch (type) {
    case 'CONNECT': {
      const account = await connect();
      await setAccount(account);
      return account;
    }
    case 'LOGOUT': return disconnect();
    case 'GET_SETTINGS': return getSettings();
    case 'UPDATE_SETTINGS': {
      await setSettings(payload as Partial<ExtensionSettings>);
      const enabled = (payload as Partial<ExtensionSettings>).autoScrapeEnabled;
      if (enabled !== undefined) {
        // Chrome hides job-board URLs without broad browsing permissions.
        // Only this extension's own content scripts can receive the update.
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          if (tab.id) void chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_BUTTON', enabled }).catch(() => {});
        }
      }
      return getSettings();
    }
    case 'SAVE_JOB': return save(payload as CreateJobRequest);
    case 'GET_RECENT_JOBS': {
      const { limit } = payload as { limit?: number };
      return (await listJobs()).sort((a, b) => b.dateApplied.localeCompare(a.dateApplied)).slice(0, limit || 10);
    }
    case 'UPDATE_JOB_STATUS': {
      const { applicationId, status } = payload as { applicationId: string; status: ApplicationStatus };
      return updateJob(applicationId, { status });
    }
    case 'SET_REMINDER': {
      const { applicationId, ...updates } = payload as { applicationId: string; followUpDate?: string; reminderEnabled?: boolean };
      return remindersApi.updateReminder(applicationId, updates);
    }
    case 'SNOOZE_REMINDER': {
      const { applicationId, days } = payload as { applicationId: string; days: number };
      return remindersApi.snooze(applicationId, days);
    }
  }
}

chrome.runtime.onMessage.addListener((message: Message, sender, respond) => {
  handleMessage(message, sender).then(
    data => respond({ success: true, data }),
    error => respond({ success: false, error: error instanceof Error ? error.message : 'JobJourney unavailable.' })
  );
  return true;
});
