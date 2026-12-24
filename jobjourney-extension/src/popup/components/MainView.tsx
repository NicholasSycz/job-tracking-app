import { useState } from 'react';
import { APPLICATIONS_URL } from '../../shared/constants';
import { authMessages } from '../../shared/messaging';
import type { ConnectedAccount } from '../../shared/types';
import QuickAddForm from './QuickAddForm';
import RecentJobsView from './RecentJobsView';
import SettingsView from './SettingsView';

const tabs = ['Save job', 'Recent', 'Settings'] as const;

export default function MainView({ account }: { account: ConnectedAccount }) {
  const [tab, setTab] = useState<typeof tabs[number]>('Save job');

  return (
    <div className="bg-white dark:bg-slate-950 text-slate-900 dark:text-white">
      <header className="px-4 pt-4 bg-emerald-950 text-white">
        <div className="flex items-center justify-between gap-3">
          <a className="flex items-center gap-2" href={APPLICATIONS_URL} target="_blank" rel="noreferrer" title="View applications">
            <img width="31" height="31" src="icons/jobjourney.png" alt="" className="rounded-lg" />
            <div>
              <h1 className="font-bold text-sm">JobJourney ↗</h1>
              <p className="text-[11px] text-emerald-100 truncate max-w-[190px]">{account.user.email}</p>
            </div>
          </a>
          <span className="text-[11px] text-emerald-100 truncate">{new URL(account.origin).hostname}</span>
        </div>
        <nav className="flex gap-5 mt-3" aria-label="JobJourney">
          {tabs.map(name => (
            <button key={name} onClick={() => setTab(name)} aria-pressed={name === tab}
              className="py-2 text-[13px] font-semibold text-emerald-100 border-b-2 border-transparent aria-pressed:border-emerald-300 aria-pressed:text-white">
              {name}
            </button>
          ))}
        </nav>
      </header>
      <div hidden={tab !== 'Save job'}><QuickAddForm /></div>
      {tab === 'Recent' && <RecentJobsView />}
      {tab === 'Settings' && <>
        <SettingsView />
        <button className="w-full text-sm text-rose-700 pb-4" onClick={() => authMessages.logout()}>Disconnect extension</button>
      </>}
    </div>
  );
}
