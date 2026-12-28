import type { ApplicationStatus } from "@prisma/client";
import type { MailPreview } from "./providers";
import { hash } from "./providers";

export type Candidate = { id: string; company: string; role: string };

const patterns: [ApplicationStatus, RegExp][] = [
  ["REJECTED", /\b(not (?:be )?(?:moving forward|proceeding|progressing)|not to (?:move forward|proceed|progress)|(?:will not|won't) (?:move forward|proceed|be taking)|application (?:was |is )?(?:unsuccessful|rejected|declined)|other candidates|not been selected|unable to (?:offer|move forward)|decline your application)\b/i],
  ["OFFER", /\b(job offer|offer (?:letter|of employment|for the (?:position|role))|(?:pleased|delighted|excited) to offer you|employment offer)\b/i],
  ["CODING_CHALLENGE", /\b(coding (?:challenge|test|assessment|exercise)|technical assessment|take[- ]home (?:assignment|test|project|challenge)|hackerrank|codesignal)\b/i],
  ["INTERVIEWING", /\b(interview(?::| (?:invitation|confirmation|scheduled|request|with|for|at|details|on))|(?:schedule|scheduled|invite you to|invitation to|confirm) (?:your |an? |the )?(?:\w+ ){0,2}interview|phone screen|technical interview|onsite interview)\b/i],
  ["APPLIED", /\b(application (?:received|confirmation|submitted|has been received|was submitted)|(?:thanks|thank you) for (?:applying|your application)|received your application|you applied (?:to|for)|application (?:to|for) .{1,90} (?:received|submitted))\b/i],
  ["INTERESTED", /\b((?:job|career|new|exciting|employment) opportunity|recruiter outreach|(?:came across|impressed by) your profile|recruiting for|(?:we are|we're) hiring (?:a|an|for)|interested in (?:a|the) (?:new )?(?:role|position))\b/i],
];

const clean = (s: string) => s.replace(/&amp;/gi, "&").replace(/&#(?:39|x27);|&apos;|’/gi, "'")
  .replace(/&nbsp;|\s+/gi, " ").trim();
const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const contains = (haystack: string, name: string) => {
  const needle = normalize(name);
  return !!needle && haystack.includes(" " + needle + " ");
};

function matchJob(jobs: Candidate[], text: string, from: string) {
  const evidence = " " + normalize(text + " " + from) + " ";
  const companies = jobs.filter(job => contains(evidence, job.company));
  const exact = companies.filter(job => contains(evidence, job.role));
  if (exact.length === 1) return exact[0];
  return companies.length === 1 ? companies[0] : undefined;
}

// Keep ambiguous dates editable and blank. Never interpret the server's time zone as the sender's.
function invitationTime(text: string) {
  const iso = text.match(/\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)\b/i);
  const named = text.match(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2},? \d{4},? (?:at )?\d{1,2}:\d{2} ?(?:am|pm)? (?:UTC|GMT|JST|EST|EDT|CST|CDT|PST|PDT|[+-]\d{2}:?\d{2})\b/i);
  const raw = iso?.[0] ?? named?.[0].replace(/ at /i, " ").replace(/JST/i, "+0900").replace(/(\d)(am|pm)/i, "$1 $2");
  if (!raw || !Number.isFinite(Date.parse(raw))) return null;
  if (iso && new Date(raw.slice(0, 10)).toISOString().slice(0, 10) !== raw.slice(0, 10)) return null;
  return new Date(raw);
}

function extract(text: string) {
  const roleAndCompany = text.match(/\b(?:for|as|position:|role:|opportunity:|interview:|offer:|application received:)\s+(?:the |an? )?([\p{L}\d][\p{L}\d +#/&()-]{1,80}?) (?:position |role )?(?:at|with) ([\p{L}\d][\p{L}\d &'-]{0,60}?)(?=$|[.,:!|–—]|\s(?:on|for|is|has|at|we|your|thank)\b)/iu);
  if (roleAndCompany) return { role: roleAndCompany[1].trim(), company: roleAndCompany[2].trim() };
  const applied = text.match(/(?:applying|application) to (.{2,55}?) for (?:the )?(.{2,65}?)(?: position| role)?(?:$|[.,!|–—])/i);
  if (applied) return { company: applied[1].trim(), role: applied[2].trim() };
  return { company: "", role: "" };
}

export function detect(mail: MailPreview, jobs: Candidate[], manual = false) {
  const subject = clean(mail.subject).slice(0, 240);
  const preview = clean(mail.preview).slice(0, 3000);
  const text = subject + ". " + preview;
  const extracted = extract(text);
  const candidate = matchJob(jobs, text, mail.from);
  const job = candidate && (!extracted.role || normalize(extracted.role) === normalize(candidate.role)) ? candidate : undefined;
  const detected = patterns.find(([, pattern]) => pattern.test(text))?.[0]
    ?? (/^interview\s*[:–-]/i.test(subject) ? "INTERVIEWING" : undefined);
  if (!manual && (!detected || /job alert|jobs for you|unsubscribe from job recommendations/i.test(subject))) return null;
  const status = detected ?? "INTERESTED";
  if (!manual && detected === "REJECTED" && !job && !/\b(application|position|role|candidate[s]?|interview|hiring|recruitment|job)\b/i.test(text)) return null;
  const timed = status === "INTERVIEWING" || status === "CODING_CHALLENGE";
  return {
    fingerprint: hash(mail.id), subject: subject || "Job update", receivedAt: mail.receivedAt,
    status, company: job?.company ?? extracted.company, role: job?.role ?? extracted.role,
    jobId: job?.id ?? null, scheduledAt: timed ? invitationTime(text) : null,
  };
}
