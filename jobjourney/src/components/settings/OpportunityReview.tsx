import React, { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { integrations, type Batch, type Row } from "../../services/integrations";
import "./integrations.css";

const labels: Record<string, string> = {
  link: "Application link", originalUrl: "Original posting", externalJobId: "Posting ID",
  location: "Location", description: "Description", salary: "Listed salary",
  salaryMin: "Minimum salary", salaryMax: "Maximum salary", salaryCurrency: "Currency",
  salaryPeriod: "Period", source: "Source", country: "Country", workMode: "Work arrangement",
  employmentType: "Employment", postedOn: "Posted", requiredQualifications: "Required skills",
  preferredQualifications: "Preferred skills", recommendedResume: "Suggested résumé",
  qualificationGaps: "Qualification gaps", fitAssessment: "Job fit", researchNotes: "Research notes",
};
const shared = ["location", "source", "link", "externalJobId", "description", "salary", "salaryMin",
  "salaryMax", "salaryCurrency", "salaryPeriod"];

function ListingFields({ job }: { job: NonNullable<Row["job"]> }) {
  const link = job.link ?? job.originalUrl;
  const privateKeys = Object.keys(labels).filter(key => !shared.includes(key) &&
    job[key] != null && !(key === "originalUrl" && job[key] === link));
  return <>
    <Fields data={{ ...job, link, source: job.source ?? "ai_assistant" }} keys={shared} />
    {!!privateKeys.length && <div className="jj-personal">
      <strong>Private research</strong>
      <Fields data={job} keys={privateKeys} />
    </div>}
  </>;
}

export function PrivateResearch({ jobId }: { jobId: string }) {
  const [data, setData] = useState<Row["job"]>();
  React.useEffect(() => {
    let active = true;
    integrations.research(jobId).then(details => { if (active) setData(details); }).catch(() => {});
    return () => { active = false; };
  }, [jobId]);
  if (!data || !Object.values(data).some(value => value != null)) return null;
  return <details className="jj-integrations">
    <summary>Private research · Only you</summary>
    <Fields data={data} />
  </details>;
}

export function Fields({ data, keys = Object.keys(labels) }: { data: NonNullable<Row["job"]>; keys?: string[] }) {
  return <dl>{keys.filter(key => data[key] != null).map(key => {
    const value = data[key]!;
    return <div key={key}><dt>{labels[key]}</dt><dd>
      {["link", "originalUrl"].includes(key) && typeof value === "string" && value.startsWith("https://")
        ? <a href={value} rel="noreferrer noopener" target="_blank">{value} <ExternalLink size={12} /></a>
        : typeof value === "number" ? value.toLocaleString(undefined, { maximumSignificantDigits: 17 }) : value}
    </dd></div>;
  })}</dl>;
}

function download(items: Row[]) {
  const jobs = items.flatMap(row => row.job ? [row.job] : []);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ jobs }, null, 2)], { type: "application/json" }));
  link.download = "jobjourney-recommendations.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function OpportunityReview({ batch, onDecide, onClose }: {
  batch: Batch; onDecide: (indices: number[]) => void; onClose: () => void;
}) {
  const [selected, select] = useState(() => batch.items.filter(i => i.result === "pending" && !i.reason).map(i => i.index));
  const pending = batch.items.filter(i => i.result === "pending").length;
  const count = batch.items.filter(i => i.result === "created").length;
  return <div className="jj-review">
    <div className="jj-line">
      <h3>{batch.key?.name ?? "JSON recommendations"}</h3>
      <button type="button" onClick={onClose}>Close review</button>
    </div>
    {pending ? <p>Only selected jobs will be shared with your workspace as Interested. The rest will be dismissed.
      Review by {new Date(batch.expiresAt).toLocaleString()}.</p>
      : <strong role="status">{count} saved as Interested</strong>}
    {batch.items.map(({ index, job, reason, match, result }) =>
      <article key={index}>
        <label className="jj-entry">
          {result === "pending" && <input type="checkbox" checked={selected.includes(index)}
            onChange={e => select(e.target.checked ? [...selected, index] : selected.filter(i => i !== index))} />}
          <strong>{job ? job.role + " at " + job.company : "Row " + (index + 1)}</strong>
          <span>{result}</span>
        </label>
        {reason && <p className="jj-warning">{reason}{match && <> · {match.company} · {match.role} · {match.status}</>}</p>}
        {job && <ListingFields job={job} />}
      </article>)}
    <div className="jj-line">
      {!!pending && <>
        <button className="jj-primary" type="button" disabled={!selected.length}
          onClick={() => onDecide(selected)}>Approve selected ({selected.length})</button>
        <button type="button" onClick={() => onDecide([])}>Dismiss all</button>
      </>}
      {batch.items.some(i => i.job) && <button type="button" onClick={() => download(batch.items)}>
        <Download size={15} /> Export JSON with research</button>}
    </div>
  </div>;
}
