import { Prisma } from "@prisma/client";
import { canonicalLink } from "../assistant/provider";
import type { Match, Opportunity } from "./contract";
import type { Member } from "./access";

const normalize = (s?: string | null) => (s ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const tracking = /^(utm_.*|gclid|fbclid|trk|trackingId|refId|gh_src|mc_cid|mc_eid)$/i;
const sensitive = /token|session|password|secret|authorization|signature|api[-_]?key|^((x-amz-|x-goog-).*|auth|email|code|jwt|sig|key|sid|sso|credential|redirect_uri)$/i;
const jobParameter = /^(id|job|job[-_]?id|job[-_]?key|currentJobId|jobListingId|jl|jk|vjk|gh_jid|posting[-_]?id|position[-_]?id|vacancy[-_]?id|requisition[-_]?id|req[-_]?id|lever[-_]?id|ashby_jid|lang|locale)$/i;

// Keep routing parameters in the saved link. Be more restrictive when sending
// existing links to a model. A previously pasted URL may contain private data.
function cleanParams(params: URLSearchParams, forModel: boolean) {
  for (const [key, value] of [...params]) {
    if (tracking.test(key)) {
      params.delete(key);
    } else if (sensitive.test(key) || /@|:\/\//.test(value)) {
      return false;
    } else if (forModel && (!jobParameter.test(key) || !/^[\w.-]{1,200}$/.test(value))) {
      params.delete(key);
    }
  }
  return true;
}

// Withhold credential-bearing links instead of silently changing where they go.
export function cleanUrl(value: string, forModel = false): string | null {
  try {
    const url = new URL(value);
    if (!canonicalLink(value) || url.hostname.endsWith(".") || !cleanParams(url.searchParams, forModel)) return null;
    if (/^#!?\//.test(url.hash)) {
      const [route, query] = url.hash.split(/\?(.*)/s);
      if (/[@=#]/.test(decodeURIComponent(route.slice(1)))) return null;
      if (query !== undefined) {
        const params = new URLSearchParams(query);
        if (!cleanParams(params, forModel)) return null;
        url.hash = route + (params.size ? "?" + params.toString() : "");
      }
    } else if (!/^#(?:job|posting|position|vacancy)[-_]?\d+$/i.test(url.hash)) {
      url.hash = "";
    }
    if (/@|(?:^|\/)(?:login|password-reset|reset-password|unsubscribe|invite|auth)(?:\/|$)/i.test(decodeURIComponent(url.pathname)))
      return null;
    return url.href.length <= 2000 ? url.href : null;
  } catch { return null; }
}

function postingKey(value?: string | null) {
  const cleaned = value && cleanUrl(value);
  if (!cleaned) return null;
  const url = new URL(cleaned);
  const host = url.hostname;
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const id = url.searchParams.get("currentJobId") || url.pathname.match(/\/jobs\/view\/(?:[^/]+-)?(\d+)/)?.[1];
    if (id) return "linkedin:" + id;
  }
  if (/(^|\.)indeed\.(com|co\.jp)$/.test(host)) {
    const id = url.searchParams.get("jk") || url.searchParams.get("vjk");
    if (id) return "indeed:" + id;
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "");
  if (!url.hash && /\/(jobs?|careers?|apply|search|openings|positions)?$/i.test(url.pathname)
      && ![...url.searchParams.keys()].some(k => jobParameter.test(k) && !/^(lang|locale)$/i.test(k))) return null;
  return url.href;
}

type Candidate = Partial<Opportunity>;
export function signature(job: Candidate) {
  const urls = [postingKey(job.link), postingKey(job.originalUrl)].filter(Boolean);
  const source = normalize(job.source);
  const external = source && !["extension", "manual", "ai_assistant", "email"].includes(source) && job.externalJobId
    ? JSON.stringify([source, job.externalJobId]) : null;
  return { urls, external, company: normalize(job.company), role: normalize(job.role), location: normalize(job.location) };
}
type Signature = ReturnType<typeof signature>;

export function compare(a: Signature, b: Signature) {
  if (a.external && a.external === b.external) return { exact: true, reason: "Same posting ID and source" };
  if (a.urls.some(url => b.urls.includes(url))) return { exact: true, reason: "Same posting URL" };
  if (a.company && a.role && a.company === b.company && a.role === b.role &&
      (!a.location || !b.location || a.location === b.location)) {
    return { exact: false, reason: a.location && b.location ? "Same company, role and location" : "Same company and role" };
  }
  return null;
}

export async function history(tx: Prisma.TransactionClient, m: Member) {
  const jobs = await tx.job.findMany({
    where: { tenantId: m.tenantId, createdByUserId: m.userId },
    select: { id: true, company: true, role: true, status: true, location: true, source: true,
      externalJobId: true, link: true, research: { select: { membershipId: true, details: true } } },
  });
  return jobs.map(({ research, ...job }) => {
    const originalUrl = research?.membershipId === m.id ? (research.details as Candidate).originalUrl : null;
    return { job, key: signature({ ...job, originalUrl }) };
  });
}

export function findMatch(rows: Awaited<ReturnType<typeof history>>, candidate: Candidate): Match | null {
  const key = signature(candidate);
  let possible: Match | null = null;
  for (const { job, key: other } of rows) {
    const result = compare(key, other);
    if (!result) continue;
    const { id, company, role, status } = job;
    const match = { id, company, role, status, ...result };
    if (match.exact) return match;
    possible ??= match;
  }
  return possible;
}
