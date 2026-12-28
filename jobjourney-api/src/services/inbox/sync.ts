import { randomUUID } from "node:crypto";
import type { InboxAccount } from "@prisma/client";
import { prisma } from "../../db";
import { AppError, ConflictError } from "../../utils/errors";
import { detect } from "./detect";
import { providerName, readPage, refreshAccess } from "./providers";

const minute = 60_000;
const include = { membership: { select: { userId: true, tenantId: true } } } as const;
type Mailbox = InboxAccount & { membership: { tenantId: string; userId: string } };

export function activeJobs({ tenantId, userId }: Mailbox["membership"]) {
  return prisma.job.findMany({ where: { tenantId, createdByUserId: userId, archiveId: null },
    select: { id: true, role: true, company: true } });
}

// Use the same lease for manual and recurring sync. An overlapping window plus
// the provider message ID handles delayed delivery and repeated pages.
export async function sync(account: Mailbox, now = new Date()) {
  const { id, membershipId, membership, provider, cursor } = account;
  const runId = randomUUID();
  const claimed = await prisma.inboxAccount.updateMany({
    where: { id, credential: account.credential, nextSyncAt: account.nextSyncAt, membership: { user: { isActive: true } },
      OR: [{ runId: null }, { nextSyncAt: { lte: now } }] },
    data: { runId, nextSyncAt: new Date(now.getTime() + 3 * minute) },
  });
  if (!claimed.count) throw new ConflictError("A sync is already running or this connection changed.");
  try {
    const access = await refreshAccess(account, runId);
    const until = account.windowEnd ?? now;
    const since = new Date(account.lastSyncAt ? account.lastSyncAt.getTime() - 5 * minute : until.getTime() - 7 * 86400000);
    const { messages, next } = await readPage(providerName(provider), access, since, until, cursor);
    const jobs = await activeJobs(membership);
    const data = messages.flatMap(mail => {
      if (!mail.id || !Number.isFinite(mail.receivedAt.getTime())) return [];
      const suggestion = detect(mail, jobs);
      return suggestion ? [{ ...suggestion, membershipId, provider }] : [];
    });
    return await prisma.$transaction(async tx => {
      const done = await tx.inboxAccount.updateMany({
        where: { id, runId, membership: { user: { isActive: true } } },
        data: { runId: null, lastError: null, cursor: next, windowEnd: next ? until : null,
          lastSyncAt: next ? account.lastSyncAt : until, nextSyncAt: new Date(now.getTime() + (next ? 1 : 15) * minute) },
      });
      if (!done.count) throw new ConflictError("Mailbox disconnected during sync.");
      const { count } = await tx.inboxSuggestion.createMany({ data, skipDuplicates: true });
      return { added: count, more: !!next };
    });
  } catch (error) {
    const failure = error instanceof AppError ? error : new AppError("Could not sync this mailbox. Try again.", 502, "MAIL_SYNC");
    await prisma.inboxAccount.updateMany({ where: { id, runId }, data: {
      runId: null, lastError: failure.message, nextSyncAt: failure.code === "MAIL_EXPIRED" ? null : new Date(now.getTime() + 15 * minute),
      // Resume from the last completed window if a provider page token expired.
      cursor: null, windowEnd: null,
    } });
    throw failure;
  }
}

const connected = { credential: { not: null }, membership: { user: { isActive: true } } };
export function getMailbox(membershipId: string, provider: string) {
  return prisma.inboxAccount.findFirst({ where: { membershipId, provider, ...connected }, include });
}

export async function runInboxCycle(now = new Date()) {
  const due = await prisma.inboxAccount.findMany({
    where: { ...connected, nextSyncAt: { lte: now } }, include, orderBy: { nextSyncAt: "asc" }, take: 20,
  });
  for (const account of due) {
    try { await sync(account, new Date(Math.max(now.getTime(), Date.now()))); }
    catch { /* User-visible error stored per mailbox. Keep provider replies out of logs. */ }
  }
}

export function startInboxWorker() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runInboxCycle(); }
    catch { console.warn("Unable to check mailbox schedules."); }
    finally { running = false; }
  };
  const timer = setInterval(tick, minute);
  timer.unref();
  return () => clearInterval(timer);
}
