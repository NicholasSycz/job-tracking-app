-- CreateTable
CREATE TABLE "InboxAccount" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "credential" TEXT,
    "stateHash" TEXT,
    "verifier" TEXT,
    "expiresAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "nextSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "runId" TEXT,
    "cursor" TEXT,
    "windowEnd" TIMESTAMP(3),

    CONSTRAINT "InboxAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxSuggestion" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "company" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "jobId" TEXT,
    "status" "ApplicationStatus" NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "decision" TEXT NOT NULL DEFAULT 'pending',
    "undo" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboxAccount_nextSyncAt_idx" ON "InboxAccount"("nextSyncAt");

-- CreateIndex
CREATE UNIQUE INDEX "InboxAccount_membershipId_provider_key" ON "InboxAccount"("membershipId", "provider");

-- CreateIndex
CREATE INDEX "InboxSuggestion_membershipId_decision_receivedAt_idx" ON "InboxSuggestion"("membershipId", "decision", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "InboxSuggestion_membershipId_provider_fingerprint_key" ON "InboxSuggestion"("membershipId", "provider", "fingerprint");

-- AddForeignKey
ALTER TABLE "InboxAccount" ADD CONSTRAINT "InboxAccount_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxSuggestion" ADD CONSTRAINT "InboxSuggestion_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
