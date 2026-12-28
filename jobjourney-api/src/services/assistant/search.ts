import { randomUUID } from "node:crypto";
import type { Assistant, Prisma } from "@prisma/client";
import { prisma } from "../../db";
import { AppError, ConflictError, ValidationError } from "../../utils/errors";
import { localDateTime } from "../../utils/timeZone";
import { parseSalaryText } from "../../utils/salary";
import { dispatchApplicationNotifications, queueApplicationNotification } from "../applicationNotifications";
import { recordJobActivity } from "../jobActivity";
import { canonicalLink, Listing, searchJobs } from "./provider";

const membership = { select: { tenantId: true, userId: true, user: { select: { isActive: true } } } } as const;
export const withMembership = { membership };
type Search = Prisma.AssistantGetPayload<{ include: typeof withMembership }>;
type Result = { id: string; company: string; role: string; link: string; location: string };

export function dueDay(s: Assistant, now: Date) {
  const { date, minutes } = localDateTime(now, s.timeZone);
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  return s.enabled && s.days.includes(day) && minutes >= s.minute && (!s.scheduleStartsOn || date >= s.scheduleStartsOn) &&
    (!s.scheduledDay || s.scheduledDay < date) ? date : null;
}

function identity(job: { company: string; role: string; location: string | null }) {
  return JSON.stringify([job.company, job.role, job.location].map(
    s => (s ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()));
}

async function saveJobs(tx: Prisma.TransactionClient, s: Search, listings: Listing[], date: string) {
  const { tenantId, userId } = s.membership;
  // Serialize imports from different schedulers sharing this workspace.
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
  const existing = await tx.job.findMany({
    where: { tenantId }, select: { company: true, role: true, location: true, link: true },
  });
  const links = new Set(existing.map(job => job.link && canonicalLink(job.link)));
  const matches = new Set(existing.map(identity));
  const added: Result[] = [];
  let skipped = 0;
  for (const job of listings) {
    if (added.length >= s.maxResults) break;
    const key = identity(job);
    const normalized = canonicalLink(job.link);
    if (!normalized || links.has(normalized) || matches.has(key)) {
      skipped++;
      continue;
    }
    const { company, role, location, salary, link, description } = job;
    const created = await tx.job.create({
      data: {
        tenantId, createdByUserId: userId, company, role, location: location || null,
        link, description, salary: salary || null, ...parseSalaryText(salary),
        source: "ai_assistant", status: "INTERESTED", dateApplied: new Date(date + "T00:00:00Z"),
        stageAudits: { create: { tenantId, userId, status: "INTERESTED" } },
        statusHistory: { create: { status: "INTERESTED", changedByUserId: userId, changedAt: new Date(), notes: "Found by JobJourney Assistant" } },
      },
    });
    links.add(normalized);
    matches.add(key);
    added.push({ id: created.id, company, role, location, link });
  }
  await recordJobActivity(tx, added.map(job => ({
    tenantId, jobId: job.id, userId, type: "ADDED", toStatus: "INTERESTED",
  })));
  if (added.length) {
    await queueApplicationNotification(tx, tenantId, userId, "JOB_ADDED", "Assistant found new jobs",
      added.length === 1 ? added[0].role + " at " + added[0].company : added.length + " new jobs in Interested");
  }
  return { added, skipped };
}

export async function runSearch(s: Search, now = new Date(), scheduled = false) {
  if (!s.credential || !s.role || !s.membership.user.isActive) throw new ValidationError("Connect a provider and enter a job title first.");
  if (s.provider === "groq" && !s.tavilyCredential) throw new ValidationError("Add a Tavily API key to search for jobs with Groq.");
  const day = dueDay(s, now);
  if (scheduled && !day) return;
  const runId = randomUUID();
  // Several searches can share one scheduler tick. Start each lease when its
  // provider call actually starts, even if earlier requests took a long time.
  const startedAt = new Date();
  const claimed = await prisma.assistant.updateMany({
    where: { membershipId: s.membershipId, updatedAt: s.updatedAt, scheduledDay: s.scheduledDay,
      membership: { user: { isActive: true } }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: startedAt } }] },
    data: { runId, leaseUntil: new Date(startedAt.getTime() + 120000), ...(day && { scheduledDay: day }) },
  });
  if (!claimed.count) {
    if (scheduled) return;
    throw new ConflictError("Search already running or settings changed. Refresh and try again.");
  }
  const where = { membershipId: s.membershipId, runId };
  try {
    const { date } = localDateTime(now, s.timeZone);
    const jobs = await searchJobs(s, date);
    const result = await prisma.$transaction(async tx => {
      // Lock and recheck the claim before importing. A changed schedule or disconnect invalidates it.
      const current = await tx.assistant.updateMany({
        where: { ...where, membership: { user: { isActive: true } } }, data: { runId: null, leaseUntil: null },
      });
      if (!current.count) throw new ConflictError("Search canceled because your settings changed.");
      const results = await saveJobs(tx, s, jobs, date);
      await tx.assistant.update({ where: { membershipId: s.membershipId },
        data: { lastResults: results, lastError: null, lastRunAt: now } });
      return results;
    });
    if (result.added.length) dispatchApplicationNotifications();
    return result;
  } catch (error) {
    const problem = error instanceof AppError ? error : new AppError("Could not save search results.", 500, "ASSISTANT_SEARCH");
    await prisma.assistant.updateMany({ where, data: {
      lastError: problem.message, lastRunAt: now, runId: null, leaseUntil: null,
    } });
    throw problem;
  }
}

export async function runAssistantCycle(now = new Date(), notify?: (tenant: string, user: string) => void) {
  const schedules = await prisma.assistant.findMany({
    where: { enabled: true, credential: { not: null }, membership: { user: { isActive: true } } },
    include: withMembership,
  });
  for (const s of schedules) {
    try {
      const result = await runSearch(s, now, true);
      if (result) notify?.(s.membership.tenantId, s.membership.userId);
    } catch {
      // Errors are recorded per member. Never log prompts, résumés or provider responses.
      console.warn("An assistant search failed. Check the member's assistant status.");
      notify?.(s.membership.tenantId, s.membership.userId);
    }
  }
}

export function startAssistantWorker(notify: (tenant: string, user: string) => void) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await runAssistantCycle(new Date(), notify); }
    catch { console.error("Could not load assistant schedules."); }
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(tick, 60000);
  timer.unref();
  return () => clearInterval(timer);
}
