import { useEffect, useState } from 'react';
import { getAccount } from '../shared/storage';
import { STORAGE_KEYS } from '../shared/constants';
import type { ConnectedAccount } from '../shared/types';
import LoginView from './components/LoginView';
import MainView from './components/MainView';

export default function App() {
  const [account, setAccount] = useState<ConnectedAccount | null>();

  useEffect(() => {
    const load = () => void getAccount().then(setAccount);
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes[STORAGE_KEYS.ACCOUNT]) load();
    };
    load();
    chrome.storage.local.onChanged.addListener(changed);
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);

  if (account === undefined) return <div className="p-6 text-sm text-slate-500">Opening JobJourney…</div>;
  if (!account) return <LoginView />;
  return <MainView account={account} key={account.user.id} />;
}
