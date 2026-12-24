import { useEffect, useState, type FormEvent } from 'react';
import { APP_URL, APPLICATIONS_URL, REMINDER_PRESETS } from '../../shared/constants';
import { jobMessages, settingsMessages } from '../../shared/messaging';
import { ApplicationStatus, type CreateJobRequest } from '../../shared/types';
import type { Capture } from '../../content/job';
import { rememberCurrency } from '../../../../jobjourney/src/utils/salary';
import SalaryEditor, { salaryDraft, salaryPayload } from './SalaryFields';

async function capturePage(): Promise<Capture | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url) || new URL(tab.url).origin === APP_URL) return;
  const [result] = await chrome.scripting.executeScript<[], Capture>({
    target: { tabId: tab.id }, files: ['capture.js'],
  });
  return result?.result;
}

function newDraft(): CreateJobRequest {
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return { company: '', role: '', status: ApplicationStatus.INTERESTED, dateApplied: today, source: 'extension' };
}

export default function QuickAddForm() {
  const [draft, setDraft] = useState(newDraft);
  const [pay, setPay] = useState(() => salaryDraft());
  const salaryFields = salaryPayload(pay);
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<'saved' | 'duplicate'>();
  const [reminderDays, setReminderDays] = useState(7);
  const [reminder, setReminder] = useState(false);

  useEffect(() => {
    let active = true;
    settingsMessages.get().then(response => {
      if (active && response.data) setReminderDays(response.data.defaultReminderDays);
    });
    capturePage().catch(() => undefined).then(capture => {
      if (!active) return;
      if (capture) {
        const { salary, salaryMin, salaryMax, salaryCurrency, salaryPeriod, ...details } = capture.job;
        setDraft({ ...newDraft(), ...details });
        setPay(salaryDraft({ salary, salaryMin, salaryMax, salaryCurrency, salaryPeriod }));
      }
      setNotice(capture ? capture.message || '' : 'Open a job posting to fill these fields automatically, or add one here.');
      setReading(false);
    });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !draft.role.trim() || !draft.company.trim() || !salaryFields) return;
    setSaving(true);
    setError('');
    const followUp = new Date();
    followUp.setDate(followUp.getDate() + reminderDays);
    const response = await jobMessages.save({
      ...draft, ...salaryFields, reminderEnabled: reminder, followUpDate: reminder ? followUp.toISOString() : undefined,
    });
    if (response.success && response.data) {
      if (!response.data.duplicate && salaryFields.salaryCurrency) rememberCurrency(salaryFields.salaryCurrency);
      setResult(response.data.duplicate ? 'duplicate' : 'saved');
    } else setError(response.error || 'Could not save this job. Try again.');
    setSaving(false);
  }

  if (reading) return <p className="p-5 text-sm text-slate-500" role="status">Reading job details…</p>;
  if (result) return (
    <section className="p-7 text-center space-y-4" role="status">
      <div className="mx-auto rounded-full h-12 w-12 text-2xl leading-[48px] bg-emerald-100 text-emerald-800">✓</div>
      <h2 className="text-xl font-bold">{result === 'saved' ? 'Saved to JobJourney' : 'Already in JobJourney'}</h2>
      <p className="text-sm break-words">{draft.role} · {draft.company}</p>
      <a className="primary block" href={APPLICATIONS_URL} target="_blank" rel="noreferrer">View applications ↗</a>
    </section>
  );

  return (
    <form className="job-form" onSubmit={save}>
      <fieldset disabled={saving} className="p-4 space-y-3">
        {notice ? <p className="bg-amber-50 text-amber-900 text-xs p-2.5 rounded-lg" role="status">{notice}</p> :
          <p className="text-emerald-700 text-xs font-medium">Details from this page</p>}
        <label>Job title
          <input value={draft.role} placeholder="Software Engineer" required maxLength={200}
            onChange={e => setDraft({ ...draft, role: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>Company
            <input required value={draft.company} placeholder="Acme Corp" maxLength={200}
              onChange={e => setDraft({ ...draft, company: e.target.value })} />
          </label>
          <label>Source
            <input value={draft.source || ''} maxLength={50}
              onChange={e => setDraft({ ...draft, source: e.target.value })} />
          </label>
          <label>Location
            <input value={draft.location || ''} placeholder="Remote" maxLength={200}
              onChange={e => setDraft({ ...draft, location: e.target.value })} />
          </label>
          <label>Status
            <select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as ApplicationStatus })}>
              {Object.values(ApplicationStatus).map(status => (
                <option key={status} value={status}>{status[0] + status.slice(1).toLowerCase().replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>
        </div>
        <SalaryEditor value={pay} onChange={setPay} />
        <details>
          <summary className="cursor-pointer text-xs font-semibold py-1">Posting link, description &amp; follow-up</summary>
          <div className="space-y-3 pt-3">
            <label>Posting link
              <input type="url" value={draft.link || ''} placeholder="https://…" maxLength={500}
                onChange={e => setDraft({ ...draft, link: e.target.value, externalJobId: undefined })} />
            </label>
            <label>Description
              <textarea rows={5} maxLength={10000} value={draft.description || ''}
                onChange={e => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <label>Notes
              <textarea rows={2} maxLength={5000} value={draft.notes || ''}
                onChange={e => setDraft({ ...draft, notes: e.target.value })} />
            </label>
            <label>Date
              <input type="date" value={draft.dateApplied} onChange={e => setDraft({ ...draft, dateApplied: e.target.value })} />
            </label>
            <label><input type="checkbox" checked={reminder} onChange={e => setReminder(e.target.checked)} /> Set follow-up reminder</label>
            {reminder && <select aria-label="Reminder delay" value={reminderDays} onChange={e => setReminderDays(Number(e.target.value))}>
              {REMINDER_PRESETS.filter(p => p.value > 0).map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>}
          </div>
        </details>
      </fieldset>
      <div className="sticky bottom-0 bg-white px-4 py-3 border-t border-slate-100 dark:bg-slate-950">
        {error && <p className="text-rose-700 text-xs mb-2" role="alert">{error}</p>}
        <button className="primary" disabled={saving || !draft.company.trim() || !draft.role.trim() || !salaryFields} type="submit">
          {saving ? 'Saving…' : 'Save to JobJourney'}
        </button>
      </div>
    </form>
  );
}
