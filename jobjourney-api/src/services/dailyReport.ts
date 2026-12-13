import { createHmac, timingSafeEqual } from "crypto";
import type { ApplicationStatus, User } from "@prisma/client";
import { prisma } from "../db";
import { API_PUBLIC_URL, FRONTEND_URL, JWT_SECRET } from "../config";
import { emailConfigured, sendEmail } from "./email";
import { addDays, isValidTimeZone, localDateTime, localDayRange } from "../utils/timeZone";

export const DEFAULT_REPORT_MINUTE = 9 * 60 + 30;
const RETRY_DELAY = 15 * 60 * 1000;

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  INTERESTED: "Interested", APPLIED: "Applied", CODING_CHALLENGE: "Coding challenge", INTERVIEWING: "Interviewing",
  OFFER: "Offer", REJECTED: "Rejected", GHOSTED: "Ghosted",
};
const STATUS_COLORS: Record<ApplicationStatus, string> = {
  INTERESTED: "#64748b", APPLIED: "#2563eb", CODING_CHALLENGE: "#0891b2", INTERVIEWING: "#d97706",
  OFFER: "#059669", REJECTED: "#e11d48", GHOSTED: "#7c3aed",
};

// ---------- Building the report ----------

export interface ReportJob {
  company: string;
  role: string;
  /** Status now (applied jobs) or at the end of the day (status changes). */
  status: ApplicationStatus;
  /** Status before the day's first change; null for applied jobs. */
  fromStatus: ApplicationStatus | null;
  by: string[];
}

/** Same definitions as the dashboard's Application Pace card, as of the end of the report day. */
export interface PaceStats {
  totalApplied: number;
  thisWeek: number;
  thisMonth: number;
  perDay: number;
  perWeek: number;
  perMonth: number;
}

export interface ReportWorkspace {
  name: string;
  shared: boolean;
  /** Jobs whose applied date is the report day. */
  applied: ReportJob[];
  /** Jobs moved to Rejected that day. */
  rejected: ReportJob[];
  /** Other status moves that day (Interviewing, Offer, Ghosted...). */
  moved: ReportJob[];
  pace: PaceStats;
}

export interface DailyReport {
  date: string;
  workspaces: ReportWorkspace[];
  totals: { applied: number; rejected: number; moved: number };
}

const DAY_MS = 86400000;
const AVG_DAYS_PER_MONTH = 365.25 / 12;
const utcDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

export function reportTimeZone(user: Pick<User, "timeZone">) {
  return isValidTimeZone(user.timeZone) ? user.timeZone : "UTC";
}

/** Application Pace from applied dates ("YYYY-MM-DD", already limited to the report day or earlier). */
export function paceStats(appliedDays: string[], date: string): PaceStats {
  // Weeks start on Monday, like the dashboard.
  const weekStart = addDays(date, -((new Date(utcDay(date)).getUTCDay() + 6) % 7));
  const monthStart = `${date.slice(0, 8)}01`;
  const since = appliedDays.reduce<string | null>((min, day) => (!min || day < min ? day : min), null);
  const spanDays = since ? Math.round((utcDay(date) - utcDay(since)) / DAY_MS) + 1 : 0;
  const perDay = spanDays ? appliedDays.length / spanDays : 0;
  return {
    totalApplied: appliedDays.length,
    thisWeek: appliedDays.filter(day => day >= weekStart).length,
    thisMonth: appliedDays.filter(day => day >= monthStart).length,
    perDay,
    perWeek: perDay * 7,
    perMonth: perDay * AVG_DAYS_PER_MONTH,
  };
}

/**
 * The report for local day `date` across the user's workspaces (current job search only):
 * - Applied: jobs whose applied date is that day, whenever they were entered. Applied dates are
 *   calendar dates stored at UTC midnight, so they're matched on the UTC date.
 * - Rejected and other status moves: from the activity log, in the user's time zone.
 * - Pace: applications up to and including that day.
 */
export async function buildDailyReport(userId: string, date: string, timeZone: string): Promise<DailyReport> {
  const { start, end } = localDayRange(date, timeZone);
  const memberships = await prisma.tenantUser.findMany({
    where: { userId },
    select: { tenant: { select: { id: true, name: true, _count: { select: { tenantUsers: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  const tenantIds = memberships.map(m => m.tenant.id);
  const dayStart = new Date(utcDay(date));
  const dayEnd = new Date(utcDay(date) + DAY_MS);

  const appliedJobs = await prisma.job.findMany({
    where: { tenantId: { in: tenantIds }, archiveId: null, status: { not: "INTERESTED" }, dateApplied: { lt: dayEnd } },
    select: { id: true, tenantId: true, company: true, role: true, status: true, dateApplied: true, createdAt: true, createdByUser: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const statusChanges = await prisma.jobActivity.findMany({
    where: { tenantId: { in: tenantIds }, type: "UPDATED", toStatus: { not: null }, createdAt: { gte: start, lt: end }, job: { archiveId: null } },
    include: { job: { select: { company: true, role: true } }, user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });

  const totals = { applied: 0, rejected: 0, moved: 0 };
  const workspaces: ReportWorkspace[] = [];
  for (const { tenant } of memberships) {
    const inTenant = appliedJobs.filter(job => job.tenantId === tenant.id);
    const appliedToday = inTenant.filter(job => job.dateApplied >= dayStart);

    // Net status change per job over the day: first "from", last "to".
    const changes = new Map<string, ReportJob>();
    for (const change of statusChanges) {
      if (change.tenantId !== tenant.id || change.fromStatus === change.toStatus) continue;
      const who = change.user ? change.user.name || change.user.email : "A former member";
      const job = changes.get(change.jobId) ?? { company: change.job.company, role: change.job.role, status: change.toStatus!, fromStatus: change.fromStatus, by: [] };
      job.status = change.toStatus!;
      if (!job.by.includes(who)) job.by.push(who);
      changes.set(change.jobId, job);
    }
    const appliedIds = new Set(appliedToday.map(job => job.id));
    const netChanges = [...changes.entries()].filter(([, job]) => job.status !== job.fromStatus);

    const workspace: ReportWorkspace = {
      name: tenant.name,
      shared: tenant._count.tenantUsers > 1,
      applied: appliedToday.map(job => ({
        company: job.company, role: job.role, status: job.status, fromStatus: null,
        by: [job.createdByUser.name || job.createdByUser.email],
      })),
      rejected: netChanges.filter(([, job]) => job.status === "REJECTED").map(([, job]) => job),
      // A job applied to that day is already listed under Applied with its current status.
      moved: netChanges.filter(([id, job]) => job.status !== "REJECTED" && !appliedIds.has(id)).map(([, job]) => job),
      pace: paceStats(inTenant.map(job => job.dateApplied.toISOString().slice(0, 10)), date),
    };
    totals.applied += workspace.applied.length;
    totals.rejected += workspace.rejected.length;
    totals.moved += workspace.moved.length;
    workspaces.push(workspace);
  }
  return { date, workspaces, totals };
}

/** Nothing applied to or moved that day. Pace alone isn't worth an email. */
export const reportIsEmpty = (report: DailyReport) =>
  report.totals.applied + report.totals.rejected + report.totals.moved === 0;

// ---------- Unsubscribe links ----------
// Not a JWT: login tokens are JWTs signed with the same secret, and an unsubscribe link must never work as one.

function unsubscribeSignature(userId: string) {
  return createHmac("sha256", JWT_SECRET).update(`daily-report-unsubscribe:${userId}`).digest("base64url");
}

export function unsubscribeToken(userId: string) {
  return `${Buffer.from(userId).toString("base64url")}.${unsubscribeSignature(userId)}`;
}

/** The user id a token was issued for, or null if it's forged or malformed. */
export function verifyUnsubscribeToken(token: unknown): string | null {
  if (typeof token !== "string" || token.length > 300) return null;
  const [encodedId, signature] = token.split(".");
  if (!encodedId || !signature) return null;
  const userId = Buffer.from(encodedId, "base64url").toString();
  const expected = Buffer.from(unsubscribeSignature(userId));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null;
}

// ---------- Rendering ----------

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** One decimal place, dropping a trailing ".0" (matches the dashboard). */
const formatRate = (rate: number) => rate.toFixed(1).replace(/\.0$/, "");

export function formatReportDate(date: string) {
  return new Date(utcDay(date)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  });
}

function jobChange(job: ReportJob) {
  if (!job.fromStatus) return job.status === "APPLIED" ? "Applied" : `Applied, now ${STATUS_LABELS[job.status]}`;
  return `${STATUS_LABELS[job.fromStatus]} → ${STATUS_LABELS[job.status]}`;
}

function summaryLine(report: DailyReport) {
  const { applied, rejected, moved } = report.totals;
  const bits: string[] = [];
  if (applied) bits.push(`${applied} applied`);
  if (rejected) bits.push(`${rejected} rejected`);
  if (moved) bits.push(plural(moved, "status change"));
  return bits.join(", ");
}

const NOTHING_TODAY = "Nothing was applied to or changed status on this day.";

export function renderDailyReport(report: DailyReport, recipient: { name: string | null; userId: string }, options: { test?: boolean } = {}) {
  const dateLabel = formatReportDate(report.date);
  const appUrl = `${FRONTEND_URL}/?view=applications`;
  const settingsUrl = `${FRONTEND_URL}/?view=settings`;
  const unsubscribeUrl = `${API_PUBLIC_URL}/api/email-reports/unsubscribe?token=${unsubscribeToken(recipient.userId)}`;
  const empty = reportIsEmpty(report);
  const subject = `${options.test ? "[Test] " : ""}Your JobJourney day: ${dateLabel}${empty ? "" : ` · ${summaryLine(report)}`}`;
  const showWorkspaceNames = report.workspaces.length > 1;
  const sections = (workspace: ReportWorkspace) =>
    [["Applied", workspace.applied], ["Rejected", workspace.rejected], ["Status changes", workspace.moved]] as const;

  // ----- Plain text -----
  const text: string[] = [`JobJourney daily report: ${dateLabel}`];
  if (empty) text.push("", NOTHING_TODAY);
  for (const workspace of report.workspaces) {
    const { pace } = workspace;
    text.push("");
    if (showWorkspaceNames) text.push(`== ${workspace.name} ==`);
    text.push(`Applied: ${workspace.applied.length}   Rejected: ${workspace.rejected.length}   Total applied: ${pace.totalApplied}`);
    text.push(`Pace: ${pace.thisWeek} this week (avg ${formatRate(pace.perWeek)}/week), ${pace.thisMonth} this month (avg ${formatRate(pace.perMonth)}/month)`);
    for (const [title, jobs] of sections(workspace)) {
      if (!jobs.length) continue;
      text.push("", `${title} (${jobs.length})`);
      for (const job of jobs) {
        text.push(`- ${job.role} at ${job.company}: ${jobChange(job)}${workspace.shared ? ` (by ${job.by.join(", ")})` : ""}`);
      }
    }
  }
  text.push("", `Open JobJourney: ${appUrl}`, `Change the send time: ${settingsUrl}`, `Unsubscribe: ${unsubscribeUrl}`);

  // ----- HTML (inline styles; email clients ignore <style> blocks) -----
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const stat = (label: string, value: number, color: string) => `
    <td width="33%" style="padding:14px 8px;text-align:center;background:#f8fafc;border-radius:12px;">
      <div style="${font}font-size:28px;font-weight:700;color:${color};line-height:1;">${value}</div>
      <div style="${font}font-size:12px;color:#64748b;margin-top:6px;text-transform:uppercase;letter-spacing:.06em;">${label}</div>
    </td>`;
  const paceCell = (label: string, count: number, average: number, unit: string) => `
    <td width="50%" style="padding:12px 14px;background:#f8fafc;border-radius:12px;">
      <div style="${font}font-size:12px;color:#64748b;">${label}</div>
      <div style="${font}font-size:20px;font-weight:700;color:#0f172a;margin-top:2px;">${count}</div>
      <div style="${font}font-size:12px;color:#94a3b8;margin-top:2px;">avg ${formatRate(average)} / ${unit}</div>
    </td>`;
  const pill = (status: ApplicationStatus) =>
    `<span style="${font}display:inline-block;margin:0 6px 0 0;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;color:${STATUS_COLORS[status]};background:${STATUS_COLORS[status]}14;border:1px solid ${STATUS_COLORS[status]}40;">${STATUS_LABELS[status]}</span>`;
  const jobRow = (job: ReportJob, shared: boolean) => `
    <tr><td style="padding:12px 0;border-top:1px solid #f1f5f9;">
      <div style="${font}font-size:15px;font-weight:600;color:#0f172a;">${escapeHtml(job.role)}</div>
      <div style="${font}font-size:13px;color:#475569;margin-top:2px;">${escapeHtml(job.company)}${shared ? ` · by ${escapeHtml(job.by.join(", "))}` : ""}</div>
      <div style="${font}font-size:13px;color:#64748b;margin-top:6px;">${pill(job.status)}${job.fromStatus ? `from ${STATUS_LABELS[job.fromStatus]}` : ""}</div>
    </td></tr>`;
  const group = (title: string, jobs: readonly ReportJob[], shared: boolean) => !jobs.length ? "" : `
    <tr><td style="${font}padding:20px 0 4px;font-size:12px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.08em;">${title} (${jobs.length})</td></tr>
    ${jobs.map(job => jobRow(job, shared)).join("")}`;

  const body = `
    ${empty ? `<p style="${font}font-size:15px;color:#475569;margin:0 0 18px;">${NOTHING_TODAY}</p>` : ""}
    ${report.workspaces.map((workspace, i) => `
      ${showWorkspaceNames ? `<h2 style="${font}font-size:16px;color:#0f172a;margin:${i ? 32 : 0}px 0 10px;">${escapeHtml(workspace.name)}</h2>` : ""}
      <table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="margin:0 -6px;"><tr>
        ${stat("Applied", workspace.applied.length, "#2563eb")}${stat("Rejected", workspace.rejected.length, "#e11d48")}${stat("Total applied", workspace.pace.totalApplied, "#059669")}
      </tr></table>
      <p style="${font}font-size:12px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.08em;margin:18px 0 4px;">Application pace</p>
      <table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="margin:0 -6px;"><tr>
        ${paceCell("This week", workspace.pace.thisWeek, workspace.pace.perWeek, "week")}${paceCell("This month", workspace.pace.thisMonth, workspace.pace.perMonth, "month")}
      </tr></table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        ${sections(workspace).map(([title, jobs]) => group(title, jobs, workspace.shared)).join("")}
      </table>`).join("")}`;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:28px;">
      <tr><td>
        <div style="${font}font-size:13px;font-weight:700;color:#059669;letter-spacing:.04em;">JobJourney${options.test ? " · Test email" : ""}</div>
        <h1 style="${font}font-size:22px;color:#0f172a;margin:6px 0 4px;">${recipient.name ? `${escapeHtml(recipient.name.split(" ")[0])}, here's your day` : "Here's your day"}</h1>
        <p style="${font}font-size:14px;color:#64748b;margin:0 0 22px;">${escapeHtml(dateLabel)}</p>
        ${body}
        <p style="margin:28px 0 0;"><a href="${escapeHtml(appUrl)}" style="${font}display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:12px;">Open JobJourney</a></p>
      </td></tr>
    </table>
    <p style="${font}font-size:12px;color:#94a3b8;margin:16px 0 0;max-width:560px;">
      You're getting this because you turned on the daily report.
      <a href="${escapeHtml(settingsUrl)}" style="color:#64748b;">Change the send time</a> ·
      <a href="${escapeHtml(unsubscribeUrl)}" style="color:#64748b;">Unsubscribe</a>
    </p>
  </td></tr></table>
</body></html>`;

  return {
    subject,
    html,
    text: text.join("\n"),
    headers: {
      // One-click unsubscribe (RFC 8058); Gmail and Yahoo show it next to the sender.
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

// ---------- Sending ----------

type ReportUser = Pick<User, "id" | "email" | "name" | "timeZone">;

/** Builds and emails one day's report. Returns false (and sends nothing) when the day is empty, unless forced. */
export async function sendDailyReport(user: ReportUser, date: string, options: { test?: boolean } = {}) {
  const report = await buildDailyReport(user.id, date, reportTimeZone(user));
  if (reportIsEmpty(report) && !options.test) return false;
  await sendEmail({ to: user.email, ...renderDailyReport(report, { name: user.name, userId: user.id }, options) });
  return true;
}

/** The day a report sent at `now` covers: yesterday, in the user's time zone. */
export function reportDateFor(now: Date, timeZone: string) {
  return addDays(localDateTime(now, timeZone).date, -1);
}

const retryAfter = new Map<string, number>();

/** Sends every report that is due. Each user gets at most one per day, at or after their chosen time. */
export async function runDailyReportCycle(now = new Date()) {
  if (!emailConfigured()) return;
  const users = await prisma.user.findMany({
    where: { dailyReportEnabled: true, isActive: true },
    select: { id: true, email: true, name: true, timeZone: true, dailyReportMinute: true, dailyReportLastSentFor: true },
  });
  for (const user of users) {
    const timeZone = reportTimeZone(user);
    const local = localDateTime(now, timeZone);
    if (local.minutes < user.dailyReportMinute) continue;
    const date = addDays(local.date, -1);
    if (user.dailyReportLastSentFor && user.dailyReportLastSentFor >= date) continue;
    if ((retryAfter.get(user.id) ?? 0) > now.getTime()) continue;

    // Claim the day first so two overlapping cycles can't both send it.
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, dailyReportLastSentFor: user.dailyReportLastSentFor },
      data: { dailyReportLastSentFor: date },
    });
    if (!claimed.count) continue;
    try {
      await sendDailyReport(user, date);
      retryAfter.delete(user.id);
    } catch (error) {
      // Release the claim so the next cycle retries, after a pause so a broken SMTP setup doesn't loop every minute.
      await prisma.user.updateMany({ where: { id: user.id, dailyReportLastSentFor: date }, data: { dailyReportLastSentFor: user.dailyReportLastSentFor } });
      retryAfter.set(user.id, now.getTime() + RETRY_DELAY);
      console.error(`Daily report for user ${user.id} failed; retrying in 15 minutes.`, error instanceof Error ? error.message : error);
    }
  }
}

export function startDailyReportWorker() {
  if (!emailConfigured()) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runDailyReportCycle(); }
    catch (error) { console.error("Daily report cycle failed; it will retry on the next cycle.", error instanceof Error ? error.message : error); }
    finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
