-- Retain configured connection pins, legacy encrypted checkpoints and import ownership.

ALTER TABLE "agent_skills" DROP CONSTRAINT "agent_skills_installId_fkey";

ALTER TABLE "mcp_servers" DROP CONSTRAINT "mcp_servers_installId_fkey";

ALTER TABLE "thread_reads" DROP CONSTRAINT "thread_reads_threadId_fkey";

ALTER TABLE "bots" ADD COLUMN     "modelCredentialId" TEXT,
ADD COLUMN IF NOT EXISTS "pendingInstructionsRunId" TEXT,
ADD COLUMN IF NOT EXISTS "selfUpdateInstructions" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "title" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "dailyCheckIns" SET DEFAULT false;

ALTER TABLE "computers" ADD COLUMN IF NOT EXISTS "controlRunId" TEXT;

ALTER TABLE "external_effects" ADD COLUMN     "userComputerAllowance" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "plugin_submissions" ADD COLUMN     "locale" TEXT NOT NULL DEFAULT 'en',
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "routines" ADD COLUMN     "modelCredentialId" TEXT;

ALTER TABLE "runs" ADD COLUMN     "modelCredentialId" TEXT,
ADD COLUMN     "turnCheckpoint" TEXT;

ALTER TABLE "steering_messages" ADD COLUMN     "modelCredentialId" TEXT;

CREATE INDEX "bots_modelCredentialId_idx" ON "bots"("modelCredentialId");

CREATE UNIQUE INDEX "capability_installs_id_spaceId_userId_key" ON "capability_installs"("id", "spaceId", "userId");

CREATE INDEX "routines_modelCredentialId_idx" ON "routines"("modelCredentialId");

CREATE INDEX "runs_modelCredentialId_idx" ON "runs"("modelCredentialId");

CREATE INDEX "steering_messages_modelCredentialId_idx" ON "steering_messages"("modelCredentialId");

CREATE UNIQUE INDEX "threads_id_spaceId_key" ON "threads"("id", "spaceId");

CREATE INDEX "user_devices_sessionId_idx" ON "user_devices"("sessionId");

ALTER TABLE "bots" ADD CONSTRAINT "bots_modelCredentialId_userId_fkey" FOREIGN KEY ("modelCredentialId", "userId") REFERENCES "user_model_credentials"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "thread_reads" ADD CONSTRAINT "thread_reads_threadId_spaceId_fkey" FOREIGN KEY ("threadId", "spaceId") REFERENCES "threads"("id", "spaceId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "routines" ADD CONSTRAINT "routines_modelCredentialId_userId_fkey" FOREIGN KEY ("modelCredentialId", "userId") REFERENCES "user_model_credentials"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_installId_spaceId_userId_fkey" FOREIGN KEY ("installId", "spaceId", "userId") REFERENCES "capability_installs"("id", "spaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_installId_spaceId_userId_fkey" FOREIGN KEY ("installId", "spaceId", "userId") REFERENCES "capability_installs"("id", "spaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
