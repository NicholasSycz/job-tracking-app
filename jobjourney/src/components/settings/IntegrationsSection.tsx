import React, { useEffect, useRef, useState } from "react";
import { Copy, KeyRound, Plug, RefreshCw } from "lucide-react";
import { integrations, type Batch, type Credential, type Dashboard } from "../../services/integrations";
import SettingsSection from "./SettingsSection";
import OpportunityReview, { Fields } from "./OpportunityReview";
import "./integrations.css";

const date = (value?: string | null) => value ? new Date(value).toLocaleString() : "Never";
const errorText = (e: unknown) => e instanceof Error ? e.message : "Please try again.";
const reviewParam = () => new URLSearchParams(window.location.search).get("review");

function Credentials({ credentials, run }: { credentials: Credential[]; run: (action: () => Promise<void>) => void }) {
  const [name, setName] = useState("JobJourney AI Assistant");
  const [canPropose, setCanPropose] = useState(true);
  const [days, setDays] = useState(90);
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<{ key: Credential; action: "Rotate" | "Revoke" }>();
  function issue(replace?: Credential) {
    run(async () => {
      const data = replace ? { name: replace.name, canPropose: replace.canPropose, days: 90 } : { name, canPropose, days };
      const { token } = await integrations.issue(data, replace?.id);
      setCopied(false);
      setSecret(token);
      setOpen(false);
      setConfirm(undefined);
    });
  }
  return <>
    <div className="jj-line">
      <h3>Access credentials</h3>
      {!secret && <button type="button" onClick={() => setOpen(!open)}>
        <KeyRound size={15} /> {open ? "Cancel" : "New credential"}
      </button>}
    </div>
    {open && <form onSubmit={e => { e.preventDefault(); issue(); }} className="jj-box">
      <label>Integration name
        <input type="text" value={name} onChange={e => setName(e.target.value)} maxLength={80} required />
      </label>
      <label>Expires after
        <select value={days} onChange={e => setDays(Number(e.target.value))}>
          {[7, 30, 90, 365].map(n => <option key={n} value={n}>{n} days</option>)}
        </select>
      </label>
      <p>Read access includes your current and archived jobs. Your notes and interviews stay private.</p>
      <label className="jj-entry"><input type="checkbox" checked={canPropose} onChange={e => setCanPropose(e.target.checked)} />
        Allow proposals for my approval</label>
      <button className="jj-primary" disabled={!name.trim()}>Create credential</button>
    </form>}
    {secret && <div className="jj-box">
      <strong>Copy this credential now</strong>
      <p>It is shown once. Save it in your private MCP configuration. Keep it out of chat and Git.</p>
      <code>{secret}</code>
      <div className="jj-line">
        <button type="button" onClick={() => run(async () => {
          await navigator.clipboard.writeText(secret);
          setCopied(true);
        })}><Copy size={15} /> {copied ? "Copied" : "Copy credential"}</button>
        <button type="button" onClick={() => setSecret("")}>Done</button>
      </div>
    </div>}
    {!credentials.length && <p>No credentials yet. Create one for each device or assistant you connect.</p>}
    {credentials.map(key => {
      const state = key.revokedAt ? "Revoked" : Date.parse(key.expiresAt) <= Date.now() ? "Expired" : "Active";
      return <article key={key.id}>
        <strong>{key.name}</strong> · {state} · {key.canPropose ? "Read and propose" : "Read only"}
        <p>Created {date(key.createdAt)} · Last used {date(key.lastUsedAt)} · Expires {date(key.expiresAt)}</p>
        {!key.revokedAt && !secret && <div className="jj-line">
          {confirm?.key.id === key.id ? <>
            <p>Invalidate this credential and its pending reviews? {confirm.action === "Rotate" && "The replacement lasts 90 days."}</p>
            <button type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
            <button type="button" onClick={() => confirm.action === "Rotate" ? issue(key) : run(async () => {
              await integrations.revoke(key.id);
              setConfirm(undefined);
            })}>Confirm {confirm.action.toLowerCase()}</button>
          </> : <>
            <button type="button" onClick={() => setConfirm({ key, action: "Rotate" })}>Rotate</button>
            <button type="button" onClick={() => setConfirm({ key, action: "Revoke" })}>Revoke</button>
          </>}
        </div>}
      </article>;
    })}
  </>;
}

export default function IntegrationsSection({ onRefresh }: { onRefresh: () => void }) {
  const [page, setPage] = useState<Dashboard>();
  const [batch, setBatch] = useState<Batch>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [json, setJson] = useState("");
  const [research, setResearch] = useState<{ id: string; data: Record<string, string | number | null> }>();
  const section = useRef<HTMLDivElement>(null);
  const scroll = () => requestAnimationFrame(() => section.current?.closest("#settings-integrations")?.scrollIntoView({ block: "start" }));
  useEffect(() => {
    let active = true;
    const review = reviewParam();
    integrations.page().then(async result => {
      if (!active) return;
      setPage(result);
      if (review) {
        if (!/^[a-f0-9-]{36}$/.test(review)) throw Error("Invalid review link.");
        const row = await integrations.get(review);
        if (active) setBatch(row);
      }
    }).catch(e => { if (active) setError(errorText(e)); })
      .finally(() => { if (active && review) scroll(); });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      setPage(await integrations.page());
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  const name = (id: string | null) => page?.credentials.find(k => k.id === id)?.name ?? "JSON import";
  async function review(id: string) {
    setBatch(await integrations.get(id));
    scroll();
  }
  function close() {
    setBatch(undefined);
    if (reviewParam()) history.replaceState({}, "", "/?view=settings");
  }
  function preview() {
    run(async () => {
      let value;
      try { value = JSON.parse(json); } catch { throw Error("Enter valid JSON."); }
      const jobs = Array.isArray(value) ? value : value?.jobs;
      if (!Array.isArray(jobs) || !jobs.length || jobs.length > 10) throw Error("Provide an array of 1 to 10 jobs.");
      const { batchId } = await integrations.import(jobs);
      await review(batchId);
      setJson("");
    });
  }
  return <SettingsSection title="Integrations" icon={<Plug size={20} className="text-indigo-600 dark:text-indigo-300" />}
    iconClass="bg-indigo-100 dark:bg-indigo-900/40" description="Connect a local AI assistant to your own application history.">
    <div className="jj-integrations" ref={section}>
      {error && <p className="jj-warning" role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {batch && <OpportunityReview key={batch.id} batch={batch} onClose={close} onDecide={selected => run(async () => {
          await integrations.decide(batch.id, selected);
          onRefresh();
          await review(batch.id);
        })} />}
        <div className="jj-line">
          <h3>Pending reviews {page && "(" + page.batches.length + ")"}</h3>
          <button type="button" onClick={() => run(async () => { if (batch) await review(batch.id); })}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
        {page?.batches.map(row => row.id !== batch?.id && <div className="jj-line" key={row.id}>
          <span>{name(row.keyId)} · {date(row.createdAt)}</span>
          <button type="button" onClick={() => run(() => review(row.id))}>Review jobs</button>
        </div>)}
        {page && !page.batches.length && <p>New proposals will appear here for 24 hours.</p>}
        <details>
          <summary>Import recommendations from JSON</summary>
          <p>Paste or open up to ten jobs. Include company and role for each. You can review before saving.</p>
          <input aria-label="Open JSON file" type="file" accept=".json,application/json" onChange={e => {
            const file = e.target.files?.[0];
            if (file) run(async () => {
              if (file.size > 380000) throw Error("Select a smaller JSON file.");
              setJson(await file.text());
            });
          }} />
          <textarea aria-label="Recommendations JSON" value={json} maxLength={380000}
            onChange={e => setJson(e.target.value)} placeholder={'[{"company":"Example","role":"Engineer"}]'} />
          <button type="button" disabled={!json.trim()} onClick={preview}>Preview jobs</button>
        </details>
        {page && <Credentials credentials={page.credentials} run={run} />}
        <details>
          <summary>Recent integration activity</summary>
          {page && !page.events.length && <p>No activity yet.</p>}
          {page?.events.map(entry => <article key={entry.id}>
            <strong>{name(entry.keyId)}</strong> · {entry.operation.replaceAll("_", " ")} · {entry.result}
            <p>{date(entry.createdAt)} · Request {entry.requestId}</p>
            {entry.jobId && <p>Job {entry.jobId}</p>}
            {entry.jobId && entry.result === "created" && <button type="button"
              onClick={() => run(async () => setResearch({ id: entry.id, data: await integrations.research(entry.jobId!) }))}>
              View private research
            </button>}
            {research?.id === entry.id && <Fields data={research.data} />}
          </article>)}
        </details>
      </fieldset>
    </div>
  </SettingsSection>;
}
