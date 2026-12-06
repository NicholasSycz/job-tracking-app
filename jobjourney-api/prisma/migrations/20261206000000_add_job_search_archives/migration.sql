-- CreateTable
CREATE TABLE "JobSearchArchive" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobSearchArchive_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Job" ADD COLUMN "archiveId" TEXT;

-- CreateIndex
CREATE INDEX "JobSearchArchive_tenantId_idx" ON "JobSearchArchive"("tenantId");

-- CreateIndex
CREATE INDEX "Job_tenantId_archiveId_idx" ON "Job"("tenantId", "archiveId");

-- AddForeignKey
ALTER TABLE "JobSearchArchive" ADD CONSTRAINT "JobSearchArchive_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobSearchArchive" ADD CONSTRAINT "JobSearchArchive_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_archiveId_fkey" FOREIGN KEY ("archiveId") REFERENCES "JobSearchArchive"("id") ON DELETE SET NULL ON UPDATE CASCADE;
