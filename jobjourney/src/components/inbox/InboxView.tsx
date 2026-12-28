import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ClipboardPaste, History, Inbox, LockKeyhole, MailPlus, RefreshCw } from "lucide-react";
import { Account, InboxPage, inbox, ReviewAction, Suggestion, takeMailboxReturn } from "../../services/inbox";
import { JobApplication } from "../../types";
import ConfirmModal from "../ConfirmModal";
import ReviewCard, { mailboxLabel } from "./ReviewCard";
import "./inbox.css";

type Tab = "pending" | "history";
type Confirmation = { title: string; message: string; label: string; confirm: () => void };
type Props = { applications: JobApplication[]; userId: string; onRefresh: () => void };
const failure = (error: unknown) => error instanceof Error ? error.message : "Could not update Smart Inbox.";

export default function InboxView({ applications, userId, onRefresh }: Props) {
  const [data, setData] = useState<InboxPage>();
  const [view, setView] = useState<{ tab: Tab; offset: number }>({ tab: "pending", offset: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pasting, setPasting] = useState(false);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [confirmation, ask] = useState<Confirmation>();
  const active = useRef(true);
  const latest = useRef(0);
  const saving = useRef(false);
  const jobs = useMemo(() => applications.filter(job => job.createdByUserId === userId), [applications]);

  async function load(tab: Tab, offset: number) {
    const id = ++latest.current;
    try {
      const page = await inbox.page(tab, offset);
      if (!active.current || id !== latest.current) return;
      if (!page.items.length && offset > 0) return await load(tab, 0);
      setView({ tab, offset });
      setData(page);
    } catch (err) {
      if (active.current && id === latest.current) setError(failure(err));
    }
  }

  async function run(work: () => Promise<string>, tab = view.tab, offset = view.offset) {
    if (saving.current) return;
    saving.current = true;
    latest.current++;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await work();
      if (active.current) setNotice(result);
    } catch (err) {
      if (active.current) setError(failure(err));
    } finally {
      if (active.current) await load(tab, offset);
      saving.current = false;
      if (active.current) setBusy(false);
    }
  }

  useEffect(() => {
    active.current = true;
    const callback = takeMailboxReturn();
    if (callback) {
      void run(async () => {
        const { provider, state, code } = callback;
        if (!provider || !code) throw new Error("Mailbox connection cancelled or expired. Connect again in this tab.");
        await inbox.finish(provider, state, code);
        if (!active.current) return "";
        const account = (await inbox.page("pending", 0)).accounts.find(a => a.provider === provider);
        if (account?.id && !account.syncing && active.current) await inbox.sync(account);
        return mailboxLabel[provider] + " connected.";
      });
    } else if (!saving.current) void load("pending", 0);
    return () => { active.current = false; latest.current++; };
  }, []);

  useEffect(() => {
    if (!data?.accounts.some(a => a.id)) return;
    const refresh = () => {
      if (!document.hidden && !saving.current) void load(view.tab, view.offset);
    };
    const timer = window.setInterval(refresh, data.accounts.some(a => a.syncing) ? 4000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [data, view]);

  function navigate(tab: Tab, offset = 0) {
    setError(""); setNotice("");
    void load(tab, offset);
  }
  function review(item: Suggestion, action: ReviewAction, edits?: object) {
    const apply = () => run(async () => {
      await inbox.review(item, action, edits);
      if (action === "accept" || action === "undo") onRefresh();
      return { accept: "Application saved. You can undo this in History.", undo: "Update undone and returned to review.",
        dismiss: "Dismissed. You can restore this in History.", restore: "Returned to review." }[action];
    });
    if (action === "undo") ask({ title: "Undo this update?", label: "Undo update", confirm: apply,
      message: "This will restore the previous application or remove the new job created by this update. Later edits are protected." });
    else void apply();
  }

  function remove(account?: Account) {
    ask({
      title: account ? "Disconnect " + mailboxLabel[account.provider] + "?" : "Clear pasted emails?",
      label: account ? "Disconnect" : "Clear pasted emails",
      message: (account ? "This removes the saved connection and all suggestions from this mailbox. " : "This removes all pasted suggestions. ")
        + "Accepted jobs stay in your workspace. You will lose the related history and undo options.",
      confirm: () => run(async () => {
        await inbox.remove(account);
        return account ? "Disconnected. You can also revoke access in your provider’s account settings." : "Pasted suggestions cleared.";
      }),
    });
  }

  const { tab, offset } = view;
  const paste = <button className="mail-primary" disabled={busy} onClick={() => setPasting(true)}>
    <ClipboardPaste size={16} />Paste email</button>;
  return <section className="smart-inbox" aria-label="Email updates">
    <div className="mail-main">
      <div className="mail-toolbar">
        <div className="mail-switch">
          <button aria-pressed={tab === "pending"} onClick={() => navigate("pending")} disabled={busy}>
            <Inbox size={17} />Review {data && <span>{data.pending}</span>}</button>
          <button aria-pressed={tab === "history"} onClick={() => navigate("history")} disabled={busy}><History size={16} />History</button>
        </div>
        {!pasting && paste}
      </div>
      {pasting && <form className="mail-card" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          await inbox.paste(subject, text);
          setPasting(false); setSubject(""); setText("");
          return "Ready for review. Check the suggested job and status.";
        }, "pending", 0);
      }}>
        <h2>Paste a job email</h2>
        <p>Only the subject and suggestion are saved. Remove sensitive details before submitting.</p>
        <label>Subject<input autoFocus required maxLength={240} value={subject} disabled={busy}
          placeholder="Interview invitation for Designer at Acme" onChange={event => setSubject(event.target.value)} /></label>
        <label>Email text (optional)<textarea rows={4} value={text} maxLength={10000} disabled={busy}
          placeholder="Include the role, company and proposed date if available." onChange={event => setText(event.target.value)} /></label>
        <div className="mail-actions">
          <button className="mail-primary" type="submit" disabled={busy || !subject.trim()}>Find update</button>
          <button type="button" disabled={busy} onClick={() => { setSubject(""); setText(""); setPasting(false); }}>Cancel</button>
        </div>
      </form>}
      {error && <div className="mail-error" role="alert">{error}
        <button onClick={() => { onRefresh(); navigate(tab, offset); }} disabled={busy}>Refresh</button></div>}
      {(busy || notice) && <div role="status" className="mail-notice">{busy ? "Updating inbox…" : notice}</div>}
      {!data && !error && !busy && <p role="status">Loading inbox…</p>}
      {data && !data.items.length && !pasting && <div className="mail-empty">
        <div className="mail-illustration">{tab === "history" ? <History size={32} /> : <MailPlus size={32} />}</div>
        <h2>{tab === "history" ? "No reviewed updates yet" : data.accounts.some(a => a.id) ? "You're all caught up" : "Turn emails into job updates"}</h2>
        <p>{tab === "history" ? "Accepted and dismissed updates will appear here." :
          "Connect a mailbox or paste an email. Review each suggestion before it changes your applications or calendar."}</p>
      </div>}
      {data?.items.map(item => <ReviewCard key={item.id + item.updatedAt} item={item} jobs={jobs} busy={busy} onReview={review} />)}
      {data && (offset > 0 || data.more) && <div className="mail-actions">
        <button disabled={busy || !offset} onClick={() => navigate(tab, offset - 20)}><ChevronLeft size={15} />Previous</button>
        Page {1 + offset / 20}
        <button disabled={busy || !data.more} onClick={() => navigate(tab, offset + 20)}>Next<ChevronRight size={15} /></button>
      </div>}
    </div>

    <aside className="mail-card mail-settings">
      <h2>Mailboxes</h2>
      <p>Check the last seven days on connection, then check for new mail every 15 minutes.</p>
      {data?.accounts.map(account => <div key={account.provider} className="mail-account">
        <div className="mail-row">
          <strong>{mailboxLabel[account.provider]}</strong>
          {account.id ? <span className="mail-linked"><Check size={13} />Connected</span>
            : <button disabled={busy || !account.ready} aria-label={"Connect " + mailboxLabel[account.provider]}
              onClick={() => run(async () => { await inbox.connect(account.provider); return ""; })}>
              {account.ready ? "Connect" : "Setup needed"}</button>}
        </div>
        {account.id && <>
          <p>{account.more ? "More messages to check" : account.lastSyncAt ?
            "Last checked " + new Date(account.lastSyncAt).toLocaleString() : "Waiting for first sync"}</p>
          {account.lastError && <p className="mail-error">{account.lastError}</p>}
          <div className="mail-actions">
            <button disabled={busy || account.syncing} onClick={() => run(async () => {
              const result = await inbox.sync(account);
              return result.added + " new suggestion" + (result.added === 1 ? "" : "s") + (result.more ? ". More mail will be checked shortly." : ".");
            }, "pending", 0)}><RefreshCw size={14} />{account.syncing ? "Syncing…" : "Sync now"}</button>
            <button disabled={busy} onClick={() => remove(account)}>Disconnect</button>
          </div>
        </>}
      </div>)}
      {data?.accounts.some(a => !a.ready) && <details>
        <summary>How to enable connections</summary>
        <p>Configure the provider’s web OAuth app, client ID and secret on the JobJourney server. See Smart Inbox in the project README. You can paste an email now.</p>
      </details>}
      <div className="mail-privacy">
        <strong><LockKeyhole size={15} />Private review</strong>
        <p>Read-only access. JobJourney checks subjects, senders and short previews on your server. It saves subjects and suggestions without sending email to AI.</p>
        <p>Only you see the queue. Accepted jobs and calendar rounds are visible to your workspace.</p>
        <button disabled={busy} onClick={() => remove()}>Clear pasted emails</button>
      </div>
    </aside>
    {confirmation && <ConfirmModal isOpen title={confirmation.title} message={confirmation.message} confirmLabel={confirmation.label}
      onCancel={() => ask(undefined)} onConfirm={() => { ask(undefined); confirmation.confirm(); }} />}
  </section>;
}
