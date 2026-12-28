import type { Prisma } from "@prisma/client";
import { queueApplicationNotification } from "./applicationNotifications";
import { recordJobActivity } from "./jobActivity";

type Owner = { userId: string; tenantId: string };
type Listing = Pick<Prisma.JobUncheckedCreateInput, "company" | "role" | "description" | "location" |
  "link" | "salary" | "salaryMin" | "salaryMax" | "salaryCurrency" | "salaryPeriod" | "externalJobId" | "source">;

// Coordinate scheduled imports and reviewed batches, including duplicate rechecks.
export async function lockImports(tx: Prisma.TransactionClient, tenantId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
}

export function saveInterested(tx: Prisma.TransactionClient, { tenantId, userId }: Owner, fields: Listing,
  date: string, notes: string) {
  return tx.job.create({
    data: {
      ...fields, tenantId, createdByUserId: userId, status: "INTERESTED", dateApplied: new Date(date + "T00:00:00Z"),
      stageAudits: { create: { tenantId, userId, status: "INTERESTED" } },
      statusHistory: { create: { status: "INTERESTED", changedByUserId: userId, changedAt: new Date(), notes } },
    },
  });
}

export async function recordImported(tx: Prisma.TransactionClient, { tenantId, userId }: Owner,
  added: { id: string; role: string; company: string }[]) {
  await recordJobActivity(tx, added.map(job => ({
    tenantId, jobId: job.id, userId, type: "ADDED", toStatus: "INTERESTED",
  })));
  if (added.length) {
    await queueApplicationNotification(tx, tenantId, userId, "JOB_ADDED", "Assistant found new jobs",
      added.length === 1 ? added[0].role + " at " + added[0].company : added.length + " new jobs in Interested");
  }
}
