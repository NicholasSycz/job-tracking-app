CREATE TYPE "JobActivityType" AS ENUM ('ADDED', 'UPDATED');

ALTER TABLE "User"
ADD COLUMN "dailyReportEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "dailyReportMinute" INTEGER NOT NULL DEFAULT 570,
ADD COLUMN "timeZone" TEXT,
ADD COLUMN "dailyReportLastSentFor" TEXT;

CREATE TABLE "JobActivity" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "userId" TEXT,
    "type" "JobActivityType" NOT NULL,
    "fromStatus" "ApplicationStatus",
    "toStatus" "ApplicationStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "JobActivity_tenantId_createdAt_idx" ON "JobActivity"("tenantId", "createdAt");
CREATE INDEX "JobActivity_jobId_idx" ON "JobActivity"("jobId");

ALTER TABLE "JobActivity" ADD CONSTRAINT "JobActivity_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobActivity" ADD CONSTRAINT "JobActivity_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobActivity" ADD CONSTRAINT "JobActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
