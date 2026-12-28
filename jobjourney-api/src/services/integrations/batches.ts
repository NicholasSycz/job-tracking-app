import type { OpportunityBatch, Prisma } from "@prisma/client";
import { FRONTEND_URL } from "../../config";
import { prisma } from "../../db";
import { ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError } from "../../utils/errors";
import { localDateTime } from "../../utils/timeZone";
import { dispatchApplicationNotifications } from "../applicationNotifications";
import { lockImports, recordImported, saveInterested } from "../opportunities";
import { Actor, audit, digest } from "./access";
import { opportunity, Opportunity, Outcome } from "./contract";
import { cleanUrl, compare, findMatch, history, signature } from "./matching";

type Item = Outcome & { job?: Opportunity };
const itemsOf = (batch: OpportunityBatch) => batch.items as unknown as Item[];

export function publicBatch(batch: OpportunityBatch) {
  return {
    batchId: batch.id, expiresAt: batch.expiresAt.toISOString(),
    reviewUrl: batch.decidedAt ? null : new URL("/?view=settings&review=" + batch.id, FRONTEND_URL).href,
    items: itemsOf(batch).map(({ job, ...outcome }) => outcome),
  };
}

function candidate(raw: unknown, index: number, rows: Awaited<ReturnType<typeof history>>, previous: Item[]): Item {
  const parsed = opportunity.safeParse(raw);
  const reject = (reason: string): Item => ({ index, result: "rejected", reason });
  if (!parsed.success) return reject("Check the required company, role and allowed opportunity fields.");
  const job = parsed.data;
  for (const field of ["link", "originalUrl"] as const) {
    if (!job[field]) continue;
    job[field] = cleanUrl(job[field]!);
    if (!job[field]) return reject("Enter a public HTTPS listing link.");
  }
  if (job.salaryMin != null && job.salaryMax != null && job.salaryMin > job.salaryMax)
    return reject("Minimum salary exceeds maximum salary.");
  const match = findMatch(rows, job);
  if (match?.exact) return { index, job, result: "duplicate", match, reason: match.reason };
  const key = signature(job);
  let similar: number | undefined;
  for (const other of previous) {
    if (other.result !== "pending" || !other.job) continue;
    const same = compare(key, signature(other.job));
    if (same?.exact || (same && !job.link && !job.originalUrl && !job.externalJobId))
      return { index, job, result: "duplicate", reason: "Repeated in row " + (other.index + 1) };
    if (same) similar ??= other.index + 1;
  }
  if (similar && !match) return { index, job, result: "pending", reason: "Similar to row " + similar };
  return { index, job, result: "pending", ...(match && { match, reason: match.reason }) };
}

// Recheck membership after acquiring the import lock. Hold shared row locks
// through commit so concurrent account and key changes cannot slip past review.
async function authorize(tx: Prisma.TransactionClient, actor: Actor) {
  const { member, keyId } = actor;
  const active = await tx.$queryRaw<{ id: string }[]>`
    SELECT m.id FROM "TenantUser" m JOIN "User" u ON u.id = m."userId"
    WHERE m.id = ${member.id} AND m."tenantId" = ${member.tenantId}
      AND u.id = ${member.userId} AND u."isActive" FOR SHARE OF m, u`;
  if (!active.length) throw new ForbiddenError("Access denied to this workspace.");
  if (!keyId) return;
  const [key] = await tx.$queryRaw<{ expiresAt: Date }[]>`
    SELECT "expiresAt" FROM "IntegrationKey" WHERE id = ${keyId} AND "membershipId" = ${member.id}
      AND "canPropose" AND "revokedAt" IS NULL FOR SHARE`;
  // CURRENT_TIMESTAMP would still reflect the beginning of a waiting transaction.
  if (!key || key.expiresAt <= new Date()) throw new ForbiddenError("This integration is no longer active.");
}

async function recordItems(tx: Prisma.TransactionClient, actor: Actor, operation: string, items: Item[]) {
  await tx.integrationEvent.createMany({ data: items.map(item => ({
    membershipId: actor.member.id, keyId: actor.keyId, requestId: actor.requestId, operation,
    result: item.result, jobId: item.jobId ?? item.match?.id,
  })) });
}

export async function propose(actor: Actor, operation: string, jobs: unknown[], requestId?: string) {
  const membershipId = actor.member.id;
  // Stable field order for retries from clients that serialize JSON differently.
  const fingerprint = digest(JSON.stringify(jobs.map(raw => {
    const checked = opportunity.safeParse(raw);
    return checked.success ? checked.data : raw;
  })));
  const requestKey = digest((actor.keyId ?? "json") + ":" + (requestId ?? fingerprint));
  return prisma.$transaction(async tx => {
    await lockImports(tx, actor.member.tenantId);
    await authorize(tx, actor);
    const existing = await tx.opportunityBatch.findUnique({ where: { membershipId_requestKey: { membershipId, requestKey } } });
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new ConflictError("Request ID already used with different data.");
      if (!existing.decidedAt && existing.expiresAt <= new Date()) throw new ConflictError("Review expired. Use a new request ID.");
      await audit(tx, actor, operation, "replayed");
      return publicBatch(existing);
    }
    const pendingCount = await tx.opportunityBatch.count({ where: { membershipId, keyId: actor.keyId,
      decidedAt: null, expiresAt: { gt: new Date() } } });
    if (pendingCount >= 20) throw new RateLimitError("Review pending batches before proposing more.");
    const rows = await history(tx, actor.member);
    const items: Item[] = [];
    for (const job of jobs) items.push(candidate(job, items.length, rows, items));
    if (jobs.length === 1 && items[0].result === "rejected" && operation === "add_application")
      throw new ValidationError(items[0].reason!);
    const pending = items.some(item => item.result === "pending");
    const batch = await tx.opportunityBatch.create({ data: {
      membershipId, requestKey, keyId: actor.keyId, fingerprint, items,
      expiresAt: new Date(Date.now() + 86400000), decidedAt: pending ? null : new Date(),
    } });
    await recordItems(tx, actor, operation, items);
    return publicBatch(batch);
  });
}

export async function decide(actor: Actor, id: string, selected: number[]) {
  const { member } = actor;
  const { batch, created } = await prisma.$transaction(async tx => {
    await lockImports(tx, member.tenantId);
    const found = await tx.opportunityBatch.findFirst({ where: { id, membershipId: member.id } });
    if (!found) throw new NotFoundError();
    const reviewer = { ...actor, keyId: found.keyId };
    await authorize(tx, reviewer);
    const items = itemsOf(found);
    if (found.decidedAt) {
      if (items.some(i => (i.result === "created" && !selected.includes(i.index)) ||
          (i.result === "dismissed" && selected.includes(i.index))))
        throw new ConflictError("This review was already decided. Refresh to see the result.");
      return { batch: found, created: false };
    }
    if (found.expiresAt <= new Date()) throw new ConflictError("Review expired.");
    if (selected.some(i => items[i]?.result !== "pending")) throw new ValidationError("Invalid selection.");
    const rows = await history(tx, member);
    const date = localDateTime(new Date(), member.user.timeZone ?? "UTC").date;
    const added: { id: string; company: string; role: string }[] = [];
    for (const item of items) {
      if (item.result !== "pending" || !item.job) continue;
      if (!selected.includes(item.index)) {
        item.result = "dismissed";
        continue;
      }
      const match = findMatch(rows, item.job);
      // A possible match can only be overridden if it was visible at preview time.
      if (match && (match.exact || match.id !== item.match?.id)) {
        Object.assign(item, { result: "duplicate", match, reason: match.reason });
        continue;
      }
      const { company, role, link, location, description, salary, salaryMin, salaryMax,
        salaryPeriod, salaryCurrency, externalJobId, source, ...details } = item.job;
      const job = await saveInterested(tx, member, {
        company, role, link: link ?? details.originalUrl, location, description, salary, salaryMin,
        salaryMax, salaryPeriod, salaryCurrency, externalJobId, source: source ?? "ai_assistant",
      }, date, found.keyId ? "Approved integration proposal" : "Approved JSON proposal");
      await tx.opportunityResearch.create({ data: { jobId: job.id, membershipId: member.id, details } });
      added.push(job);
      item.jobId = job.id;
      item.result = "created";
    }
    await recordImported(tx, member, added);
    await recordItems(tx, reviewer, "review", items);
    const batch = await tx.opportunityBatch.update({ where: { id }, data: { decidedAt: new Date(), items } });
    return { batch, created: added.length > 0 };
  });
  if (created) dispatchApplicationNotifications();
  return { result: publicBatch(batch), created };
}
