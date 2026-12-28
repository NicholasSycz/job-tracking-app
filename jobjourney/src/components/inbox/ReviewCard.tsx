import React, { useState } from "react";
import { ArrowRight, CalendarDays, Check, Mail, Pencil, Undo2, X } from "lucide-react";
import { ApplicationStatus as Status, JobApplication } from "../../types";
import { ReviewAction, Suggestion } from "../../services/inbox";
import { localDay } from "../../utils/date";

export const mailboxLabel = { gmail: "Gmail", outlook: "Outlook", paste: "Pasted email" };
const labels: Record<Status, string> = {
  INTERESTED: "Interested", APPLIED: "Applied", INTERVIEWING: "Interviewing",
  CODING_CHALLENGE: "Coding challenge", OFFER: "Offer", REJECTED: "Rejected", GHOSTED: "Ghosted",
};
function localInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return localDay(date) + "T" + date.toTimeString().slice(0, 5);
}

interface Props {
  item: Suggestion;
  jobs: JobApplication[];
  busy: boolean;
  onReview: (item: Suggestion, action: ReviewAction, edits?: object) => void;
}

export default function ReviewCard({ item, jobs, busy, onReview }: Props) {
  const original = jobs.find(job => job.id === item.jobId);
  const [editing, setEditing] = useState(false);
  const [jobId, setJobId] = useState(original?.id ?? "");
  const [status, setStatus] = useState(item.status);
  const [company, setCompany] = useState(item.company);
  const [role, setRole] = useState(item.role);
  const [time, setTime] = useState(localInput(item.scheduledAt));
  const [dateApplied, setDate] = useState(localDay(new Date(item.receivedAt)));
  const selected = jobs.find(job => job.id === jobId);
  const pending = item.decision === "pending";
  const challenge = status === Status.CODING_CHALLENGE;
  const timed = challenge || status === Status.INTERVIEWING;
  const needsDay = !selected || (selected.status === Status.INTERESTED && status === Status.APPLIED);
  const validTime = !timed || !time || (Number.isFinite(Date.parse(time)) && localInput(time) === time);
  const noChange = selected?.status === status && !(timed && time);
  const valid = (jobId === "new" ? company.trim() && role.trim() : !!selected)
    && validTime && (!needsDay || dateApplied) && !noChange;

  function cancel() {
    setJobId(original?.id ?? "");
    setCompany(item.company);
    setRole(item.role);
    setStatus(item.status);
    setDate(localDay(new Date(item.receivedAt)));
    setTime(localInput(item.scheduledAt));
    setEditing(false);
  }
  function accept() {
    if (!valid) return;
    onReview(item, "accept", {
      jobId: selected?.id ?? null, expectedStatus: selected?.status, status,
      company, role, dateApplied, scheduledAt: timed && time ? new Date(time).toISOString() : null,
    });
  }

  return <article className="mail-card" aria-label={item.subject}>
    <div className="mail-meta"><Mail size={15} /> {mailboxLabel[item.provider]}
      <span>·</span><time dateTime={item.receivedAt}>{new Date(item.receivedAt).toLocaleDateString(undefined,
        { month: "short", day: "numeric", year: "numeric" })}</time>
      {!pending && <strong>{item.decision === "accepted" ? "Accepted" : "Dismissed"}</strong>}
    </div>
    <h3>{item.subject}</h3>
    {editing ? <div className="mail-editor">
      <label className="mail-wide">Application
        <select value={jobId} onChange={e => setJobId(e.target.value)}>
          <option value="">Choose an application</option>
          <option value="new">Create a new application</option>
          {jobs.map(job => <option key={job.id} value={job.id}>{job.company} — {job.role} · {labels[job.status]}</option>)}
        </select>
      </label>
      {jobId === "new" && <>
        <label>Company<input maxLength={200} value={company} onChange={e => setCompany(e.target.value)} /></label>
        <label>Job title<input maxLength={200} value={role} onChange={e => setRole(e.target.value)} /></label>
      </>}
      <label>New status<select value={status} onChange={e => setStatus(e.target.value as Status)}>
        {Object.values(Status).map(value => <option key={value} value={value}>{labels[value]}</option>)}
      </select></label>
      {needsDay && <label>{status === Status.INTERESTED ? "Date saved" : "Date applied"}
        <input type="date" value={dateApplied} onChange={e => setDate(e.target.value)} />
      </label>}
      {timed && <label className="mail-wide">{challenge ? "Challenge deadline" : "Interview time"} (optional, local time)
        <input type="datetime-local" value={time} onChange={e => setTime(e.target.value)} />
        <small>{validTime ? "Add a time to create a round and show it on your calendar." : "Choose a valid local time."}</small>
      </label>}
    </div> : <>
      <div className="mail-target">{pending && original ? original.company + " · " + original.role
        : [item.company, item.role].filter(Boolean).join(" · ") || "Choose an application"}</div>
      <div className="mail-change">
        {pending && original && <>{labels[original.status]} <ArrowRight size={15} /></>}
        <span>{labels[item.status]}</span>
        {pending && !original && <small>{item.jobId ? "Application unavailable" : "Match or create a job"}</small>}
      </div>
      {item.scheduledAt && <p className="mail-time"><CalendarDays size={15} />
        {challenge ? "Due " : ""}{new Date(item.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>}
      {pending && timed && !time && <p>Edit to add {challenge ? "a deadline" : "an interview time"} to the calendar.</p>}
    </>}
    {pending && noChange && <p>This job is already at this stage.</p>}
    <div className="mail-actions">
      {pending ? <>
        {(editing || original) && <button className="mail-primary" disabled={busy || !valid} onClick={accept}>
          <Check size={16} />{jobId === "new" ? "Create application" : "Accept update"}</button>}
        {editing ? <button disabled={busy} onClick={cancel}>Cancel</button> :
          <button disabled={busy} className={!original ? "mail-primary" : ""} onClick={() => setEditing(true)}>
            <Pencil size={15} />{original ? "Edit" : "Review details"}</button>}
        {!editing && <button disabled={busy} onClick={() => onReview(item, "dismiss")}><X size={15} />Dismiss</button>}
      </> : item.decision === "accepted" ?
        <button disabled={busy} onClick={() => onReview(item, "undo")}><Undo2 size={15} />Undo</button> :
        <button disabled={busy} onClick={() => onReview(item, "restore")}><Undo2 size={15} />Restore</button>}
    </div>
  </article>;
}
