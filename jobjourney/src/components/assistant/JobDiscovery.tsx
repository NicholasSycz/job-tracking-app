import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, CalendarClock, Compass, Loader2, Search } from 'lucide-react';
import type { AssistantStatus, JobApplication, SearchPlan } from '../../types';
import { CompanyMark } from '../applications/JobIdentity';

interface Props {
  status: AssistantStatus;
  plan: SearchPlan;
  setPlan: (plan: SearchPlan) => void;
  busy: string;
  save: (run: boolean) => void;
  applications: JobApplication[];
  onEdit: (job: JobApplication) => void;
  onManage: () => void;
}
const zones = Array.from(new Set(['UTC', Intl.DateTimeFormat().resolvedOptions().timeZone, ...(Intl.supportedValuesOf?.('timeZone') ?? [])]));
const pad = (n: number) => String(n).padStart(2, '0');

export default function JobDiscovery({ status, plan, setPlan, busy, save, applications, onEdit, onManage }: Props) {
  const patch = (changes: Partial<SearchPlan>) => setPlan({ ...plan, ...changes });
  const results = status.lastResults;
  const searching = busy === 'search' || status.running;
  const resultsPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (busy === 'search') resultsPanel.current?.scrollIntoView({ block: 'start' });
  }, [busy]);
  const pausing = status.settings?.enabled && !plan.enabled;
  const groq = status.provider === 'groq';
  const needsTavily = groq && !status.tavilyConnected;
  const disabled = !status.connected || !status.ready || !plan.role.trim() || (plan.enabled && !plan.days.length) || !!busy;
  return (
    <div className="assistant-columns">
      <section className="panel">
        <h2>Find your next role</h2>
        <p>New matches go into your workspace as <strong>Interested</strong>. You decide where to apply.</p>
        {needsTavily && <div className="assistant-alert">
          <p>Connect Tavily to run manual and scheduled searches. Career chat works with Groq alone.</p>
          <button type="button" className="ai-link" disabled={!!busy} onClick={onManage}>Add Tavily key</button>
        </div>}
        <fieldset disabled={!!busy} className="ai-fields">
          <label>Job title or keywords<input value={plan.role} maxLength={160} placeholder="Frontend engineer"
            onChange={e => patch({ role: e.target.value })} /></label>
          <label>Location<input value={plan.location} maxLength={160} placeholder="Tokyo or remote in Japan"
            onChange={e => patch({ location: e.target.value })} /></label>
          <label>Preferences<textarea rows={3} value={plan.preferences} maxLength={1200}
            placeholder="React, English-speaking team, mid-level, ¥7M or more"
            onChange={e => patch({ preferences: e.target.value })} /></label>
          <label className="ai-row">Jobs per search<select value={plan.maxResults} onChange={e => patch({ maxResults: Number(e.target.value) })}>
            {Array.from({length: 10}, (_, i) => <option key={i}>{i + 1}</option>)}
          </select></label>
          <label className="ai-row schedule-toggle">
            <span><CalendarClock size={18} />Automatic search</span>
            <input type="checkbox" disabled={needsTavily} checked={plan.enabled} onChange={e => patch({ enabled: e.target.checked })} />
          </label>
          {plan.enabled && <>
            <div role="group" aria-label="Search days" className="ai-days">
              {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((label, i) => {
                const day = (i + 1) % 7;
                const active = plan.days.includes(day);
                return <button type="button" key={label} aria-pressed={active}
                  onClick={() => patch({ days: active ? plan.days.filter(d => d !== day) : [...plan.days, day] })}>{label}</button>;
              })}
            </div>
            {!plan.days.length && <p role="alert">Choose at least one day.</p>}
            <div className="ai-clock">
              <label>Search time<input type="time" required value={pad(Math.floor(plan.minute / 60)) + ':' + pad(plan.minute % 60)}
                onChange={e => { if (e.target.value) patch({ minute: e.target.valueAsNumber / 60000 }); }} /></label>
              <label>Time zone<select value={plan.timeZone} onChange={e => patch({ timeZone: e.target.value })}>
                {[...new Set([plan.timeZone, ...zones])].map(zone => <option key={zone}>{zone}</option>)}
              </select></label>
            </div>
            <p>Runs on the server each selected day, even with the app closed. Each run can incur API charges.</p>
          </>}
        </fieldset>
        <div className="ai-actions">
          <button className="ai-secondary" disabled={disabled || (searching && !pausing)} onClick={() => save(false)}>Save settings</button>
          <button className="ai-primary" disabled={disabled || searching || needsTavily} onClick={() => save(true)}>
            {searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
            {searching ? 'Searching…' : 'Search and save'}
          </button>
        </div>
        <p className="ai-footnote">Search and save also saves your settings. {groq
          ? 'Each run sends your job title and location to Tavily for one basic search. Groq receives the results and your search preferences.'
          : 'Only search preferences go to the provider.'}</p>
      </section>
      <section ref={resultsPanel} className="panel ai-results" aria-live="polite">
        <div className="ai-row">
          <h2>Latest search</h2>
          <span className="ai-tag">{status.settings?.enabled ? 'Schedule on' : 'Manual'}</span>
        </div>
        {status.lastRunAt && <p>{new Date(status.lastRunAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>}
        {searching ? <div className="ai-empty"><Loader2 size={29} className="animate-spin" /><h3>Searching job listings…</h3><p>Checking sources and removing duplicates.</p></div>
          : status.lastError ? <p className="assistant-alert">{status.lastError}</p>
          : !results ? <div className="ai-empty">
            <span className="ai-symbol"><Compass size={32} /></span>
            <h3>Your matches will appear here</h3>
            <p>Each saved role includes a link to its source. Jobs you already track are skipped.</p>
          </div> : <>
            <p className="ai-summary"><strong>{results.added.length}</strong> added to Interested · {results.skipped} already tracked</p>
            {!results.added.length && <p>Try broadening your title, location or preferences.</p>}
            {results.added.map(item => {
              const job = applications.find(a => a.id === item.id);
              return <article key={item.id}>
                <CompanyMark company={item.company} />
                <div className="min-w-0">
                  <h3>{job ? <button onClick={() => onEdit(job)}>{item.role}</button> : item.role}</h3>
                  <p>{item.company}{item.location && ' · ' + item.location}</p>
                  {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer">
                    {new URL(item.link).hostname} <ArrowUpRight size={14} /></a>}
                </div>
              </article>;
            })}
            {!!results.added.length && <p className="ai-footnote">Check each source for current availability and accuracy before applying.</p>}
          </>}
      </section>
    </div>
  );
}
