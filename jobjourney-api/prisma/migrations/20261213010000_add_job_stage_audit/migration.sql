CREATE TABLE "JobStageAudit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "status" "ApplicationStatus" NOT NULL,
    "reachedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,

    CONSTRAINT "JobStageAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "JobStageAudit_jobId_status_key" ON "JobStageAudit"("jobId", "status");
CREATE INDEX "JobStageAudit_tenantId_status_idx" ON "JobStageAudit"("tenantId", "status");

ALTER TABLE "JobStageAudit" ADD CONSTRAINT "JobStageAudit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobStageAudit" ADD CONSTRAINT "JobStageAudit_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobStageAudit" ADD CONSTRAINT "JobStageAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill from the status history: the first time each job reached each status.
INSERT INTO "JobStageAudit" ("id", "tenantId", "jobId", "status", "reachedAt", "userId")
SELECT DISTINCT ON (h."jobId", h."status")
       gen_random_uuid()::text, j."tenantId", h."jobId", h."status", h."changedAt", h."changedByUserId"
FROM "JobStatusHistory" h
JOIN "Job" j ON j."id" = h."jobId"
ORDER BY h."jobId", h."status", h."changedAt" ASC;

-- Jobs whose current status has no history row (e.g. created before history existed).
INSERT INTO "JobStageAudit" ("id", "tenantId", "jobId", "status", "reachedAt", "userId")
SELECT gen_random_uuid()::text, j."tenantId", j."id", j."status", j."createdAt", j."createdByUserId"
FROM "Job" j
WHERE NOT EXISTS (
  SELECT 1 FROM "JobStageAudit" a WHERE a."jobId" = j."id" AND a."status" = j."status"
);
