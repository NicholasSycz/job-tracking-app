-- CreateTable
CREATE TABLE "IntegrationKey" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "canPropose" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "IntegrationKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpportunityBatch" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "keyId" TEXT,
    "requestKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "OpportunityBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpportunityResearch" (
    "jobId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "details" JSONB NOT NULL,

    CONSTRAINT "OpportunityResearch_pkey" PRIMARY KEY ("jobId")
);

-- CreateTable
CREATE TABLE "IntegrationEvent" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "keyId" TEXT,
    "requestId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "jobId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationKey_digest_key" ON "IntegrationKey"("digest");

-- CreateIndex
CREATE INDEX "IntegrationKey_membershipId_idx" ON "IntegrationKey"("membershipId");

-- CreateIndex
CREATE INDEX "OpportunityBatch_membershipId_decidedAt_createdAt_idx" ON "OpportunityBatch"("membershipId", "decidedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OpportunityBatch_membershipId_requestKey_key" ON "OpportunityBatch"("membershipId", "requestKey");

-- CreateIndex
CREATE INDEX "OpportunityResearch_membershipId_idx" ON "OpportunityResearch"("membershipId");

-- CreateIndex
CREATE INDEX "IntegrationEvent_membershipId_createdAt_idx" ON "IntegrationEvent"("membershipId", "createdAt");

-- AddForeignKey
ALTER TABLE "IntegrationKey" ADD CONSTRAINT "IntegrationKey_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityBatch" ADD CONSTRAINT "OpportunityBatch_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityBatch" ADD CONSTRAINT "OpportunityBatch_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "IntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityResearch" ADD CONSTRAINT "OpportunityResearch_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityResearch" ADD CONSTRAINT "OpportunityResearch_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationEvent" ADD CONSTRAINT "IntegrationEvent_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationEvent" ADD CONSTRAINT "IntegrationEvent_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "IntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
