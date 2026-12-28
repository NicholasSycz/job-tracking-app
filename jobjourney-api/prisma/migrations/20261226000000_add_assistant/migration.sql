-- CreateTable
CREATE TABLE "Assistant" (
    "membershipId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "credential" TEXT,
    "role" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "preferences" TEXT NOT NULL DEFAULT '',
    "maxResults" INTEGER NOT NULL DEFAULT 5,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "minute" INTEGER NOT NULL DEFAULT 540,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "scheduledDay" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "runId" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastResults" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Assistant_pkey" PRIMARY KEY ("membershipId")
);

-- CreateIndex
CREATE INDEX "Assistant_enabled_idx" ON "Assistant"("enabled");

-- AddForeignKey
ALTER TABLE "Assistant" ADD CONSTRAINT "Assistant_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
