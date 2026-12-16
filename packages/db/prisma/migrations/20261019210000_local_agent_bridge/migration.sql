-- CreateTable
CREATE TABLE "local_agent_devices" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "credentialHash" TEXT NOT NULL,
    "credentialExpiresAt" TIMESTAMP(3) NOT NULL,
    "name" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "appVersion" TEXT NOT NULL,
    "protocolVersion" INTEGER NOT NULL,
    "presenceSequence" INTEGER NOT NULL DEFAULT 0,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "runtimes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "local_agent_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_agent_folder_grants" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "local_agent_folder_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_agent_sessions" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "folderGrantId" TEXT NOT NULL,
    "nativeSessionId" TEXT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "terminalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "local_agent_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_agent_runs" (
    "runId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "folderGrantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "sessionGeneration" INTEGER NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "lastEventSequence" INTEGER NOT NULL DEFAULT 0,
    "eventBytes" INTEGER NOT NULL DEFAULT 0,
    "commandSequence" INTEGER NOT NULL DEFAULT 1,
    "dispatchedAt" TIMESTAMP(3),
    "cancelRequestedAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "errorCode" TEXT,
    "pendingApprovalId" TEXT,
    "approvalExpiresAt" TIMESTAMP(3),
    "approvalDecision" TEXT,
    "approvalActorId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "local_agent_runs_pkey" PRIMARY KEY ("runId")
);

-- CreateTable
CREATE TABLE "local_agent_run_events" (
    "runId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "envelope" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "local_agent_run_events_pkey" PRIMARY KEY ("runId","sequence")
);

-- CreateIndex
CREATE UNIQUE INDEX "local_agent_devices_publicKey_key" ON "local_agent_devices"("publicKey");

-- CreateIndex
CREATE UNIQUE INDEX "local_agent_devices_credentialHash_key" ON "local_agent_devices"("credentialHash");

-- CreateIndex
CREATE INDEX "local_agent_devices_spaceId_userId_idx" ON "local_agent_devices"("spaceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "local_agent_folder_grants_deviceId_botId_fingerprint_key" ON "local_agent_folder_grants"("deviceId", "botId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "local_agent_sessions_threadId_key" ON "local_agent_sessions"("threadId");

-- CreateIndex
CREATE INDEX "local_agent_runs_deviceId_state_idx" ON "local_agent_runs"("deviceId", "state");

-- CreateIndex
CREATE INDEX "local_agent_runs_state_updatedAt_idx" ON "local_agent_runs"("state", "updatedAt");

-- AddForeignKey
ALTER TABLE "local_agent_devices" ADD CONSTRAINT "local_agent_devices_spaceId_userId_fkey" FOREIGN KEY ("spaceId", "userId") REFERENCES "space_members"("spaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_folder_grants" ADD CONSTRAINT "local_agent_folder_grants_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "local_agent_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_sessions" ADD CONSTRAINT "local_agent_sessions_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_sessions" ADD CONSTRAINT "local_agent_sessions_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "local_agent_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_sessions" ADD CONSTRAINT "local_agent_sessions_folderGrantId_fkey" FOREIGN KEY ("folderGrantId") REFERENCES "local_agent_folder_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_runs" ADD CONSTRAINT "local_agent_runs_runId_fkey" FOREIGN KEY ("runId") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_runs" ADD CONSTRAINT "local_agent_runs_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "local_agent_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_runs" ADD CONSTRAINT "local_agent_runs_folderGrantId_fkey" FOREIGN KEY ("folderGrantId") REFERENCES "local_agent_folder_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_runs" ADD CONSTRAINT "local_agent_runs_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "local_agent_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_agent_run_events" ADD CONSTRAINT "local_agent_run_events_runId_fkey" FOREIGN KEY ("runId") REFERENCES "local_agent_runs"("runId") ON DELETE CASCADE ON UPDATE CASCADE;
