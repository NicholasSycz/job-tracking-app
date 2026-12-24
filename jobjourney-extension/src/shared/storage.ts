import { APP_URL, STORAGE_KEYS, DEFAULT_SETTINGS } from './constants';
import type { ConnectedAccount, ExtensionSettings } from './types';

// Only the selected account is remembered. The session stays on the dashboard.
export async function getAccount(): Promise<ConnectedAccount | null> {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ACCOUNT);
  const account = data[STORAGE_KEYS.ACCOUNT];
  return account?.origin === APP_URL ? account : null;
}

export function setAccount(account: ConnectedAccount) {
  return chrome.storage.local.set({ [STORAGE_KEYS.ACCOUNT]: account });
}

export function disconnect() {
  return chrome.storage.local.remove(STORAGE_KEYS.ACCOUNT);
}

export async function getSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...result[STORAGE_KEYS.SETTINGS] };
}

export async function setSettings(settings: Partial<ExtensionSettings>): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: { ...await getSettings(), ...settings } });
}
