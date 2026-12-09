import type { ApplicationStatus, JobActivityType, Prisma } from "@prisma/client";

export interface JobActivityEntry {
  tenantId: string;
  jobId: string;
  userId: string;
  type: JobActivityType;
  fromStatus?: ApplicationStatus | null;
  toStatus?: ApplicationStatus | null;
}

/** Logs jobs added or edited, inside the same transaction as the change. Read by the daily email report. */
export async function recordJobActivity(tx: Prisma.TransactionClient, entries: JobActivityEntry[]) {
  if (!entries.length) return;
  await tx.jobActivity.createMany({ data: entries });
}
