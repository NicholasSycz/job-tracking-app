import type {
  Message,
  MessageResponse,
  MessageType,
  ConnectedAccount,
  ExtensionSettings,
  JobApplication,
  CreateJobRequest,
} from './types';

// Send message to background worker
function sendMessage<T>(type: MessageType, payload?: unknown): Promise<MessageResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload } as Message, (response: MessageResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({
          success: false,
          error: chrome.runtime.lastError.message || 'Failed to send message',
        });
      } else {
        resolve(response ?? { success: false, error: 'Reopen JobJourney and try again.' });
      }
    });
  });
}

// Auth messaging
export const authMessages = {
  connect(): Promise<MessageResponse<ConnectedAccount>> {
    return sendMessage('CONNECT');
  },

  logout(): Promise<MessageResponse<void>> {
    return sendMessage('LOGOUT');
  },
};

// Settings messaging
export const settingsMessages = {
  get(): Promise<MessageResponse<ExtensionSettings>> {
    return sendMessage('GET_SETTINGS');
  },

  update(settings: Partial<ExtensionSettings>): Promise<MessageResponse<ExtensionSettings>> {
    return sendMessage('UPDATE_SETTINGS', settings);
  },
};

// Job messaging
export const jobMessages = {
  save(job: CreateJobRequest): Promise<MessageResponse<{ duplicate: boolean }>> {
    return sendMessage('SAVE_JOB', job);
  },

  getRecent(limit?: number): Promise<MessageResponse<JobApplication[]>> {
    return sendMessage('GET_RECENT_JOBS', { limit });
  },

  updateStatus(applicationId: string, status: string): Promise<MessageResponse<JobApplication>> {
    return sendMessage('UPDATE_JOB_STATUS', { applicationId, status });
  },
};

// Reminder messaging
export const reminderMessages = {
  set(
    applicationId: string,
    followUpDate?: string,
    reminderEnabled?: boolean
  ): Promise<MessageResponse<JobApplication>> {
    return sendMessage('SET_REMINDER', { applicationId, followUpDate, reminderEnabled });
  },

  snooze(applicationId: string, days: number): Promise<MessageResponse<JobApplication>> {
    return sendMessage('SNOOZE_REMINDER', { applicationId, days });
  },
};
