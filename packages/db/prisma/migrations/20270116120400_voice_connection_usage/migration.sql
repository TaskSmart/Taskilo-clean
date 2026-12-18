CREATE TABLE "voice_connection_usage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "model" TEXT,
    "unit" TEXT,
    "units" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "voice_connection_usage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_connection_usage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "voice_connection_usage_created" ON "voice_connection_usage"("createdAt");
CREATE INDEX "voice_connection_usage_account" ON "voice_connection_usage"("userId", "createdAt");

ALTER TABLE "voice_connection_usage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "voice_connection_usage_system" ON "voice_connection_usage" USING ((SELECT app_rls_bypass()));
CREATE POLICY "voice_connection_usage_tenant_read" ON "voice_connection_usage" FOR SELECT
  USING ("userId" = NULLIF(current_setting('app.user_id', true), '')
    AND "spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY "voice_connection_usage_tenant_insert" ON "voice_connection_usage" FOR INSERT
  WITH CHECK ("userId" = NULLIF(current_setting('app.user_id', true), '')
    AND "spaceId" = NULLIF(current_setting('app.space_id', true), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON "voice_connection_usage" TO rakazo_app;
