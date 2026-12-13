import type { ApplicationStatus, Prisma } from "@prisma/client";

export interface StageReachedEntry {
  tenantId: string;
  jobId: string;
  userId: string;
  status: ApplicationStatus;
}

/** Include for job queries so responses carry the statuses each job has ever reached. */
export const withStageAudits = {
  stageAudits: { select: { status: true, reachedAt: true } },
} as const;

/**
 * Records that jobs reached a status, inside the same transaction as the change.
 * Only the first time counts: a job already audited for that status is skipped,
 * so moving back and forth keeps the original date.
 */
export async function recordStagesReached(tx: Prisma.TransactionClient, entries: StageReachedEntry[]) {
  if (!entries.length) return;
  await tx.jobStageAudit.createMany({ data: entries, skipDuplicates: true });
}
