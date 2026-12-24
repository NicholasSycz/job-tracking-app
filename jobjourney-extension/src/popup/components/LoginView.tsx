import { useState } from 'react';
import { authMessages } from '../../shared/messaging';
import { APP_URL } from '../../shared/constants';

export default function LoginView() {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');

  async function connect() {
    setWaiting(true);
    setError('');
    const result = await authMessages.connect();
    if (!result.success) setError(result.error || 'Could not connect to JobJourney.');
    setWaiting(false);
  }

  return (
    <main className="min-h-[480px] bg-white text-slate-900 dark:bg-slate-950 dark:text-white">
      <div className="bg-emerald-950 p-6 text-white">
        <div className="flex items-center gap-2 font-semibold">
          <img width="30" height="30" src="icons/jobjourney.png" alt="" className="rounded-lg" />
          JobJourney
        </div>
        <h1 className="mt-7 text-[25px] leading-8 font-bold tracking-tight">Save jobs as you browse</h1>
        <p className="mt-2 text-sm text-emerald-100">Use your signed-in account on {new URL(APP_URL).hostname}.</p>
      </div>
      <div className="p-6 space-y-4 text-sm">
        <p>Sign in to <a href={APP_URL} target="_blank" rel="noreferrer" className="underline text-emerald-700 font-semibold">JobJourney</a> in this Chrome profile, then connect here.</p>
        <p className="text-slate-500">The extension uses your dashboard tab to save jobs. It can reopen the tab in the background when needed.</p>
        {error && <p role="alert" className="p-3 rounded-lg bg-rose-50 text-rose-800">{error}</p>}
        <button className="primary" onClick={connect} disabled={waiting}>{waiting ? 'Connecting…' : 'Connect to JobJourney'}</button>
        <a className="block text-center text-emerald-700 font-semibold" href={APP_URL} target="_blank" rel="noreferrer">Open JobJourney ↗</a>
      </div>
    </main>
  );
}
