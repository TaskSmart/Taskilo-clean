CREATE TABLE "coach_records" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "coach_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "coach_records_spaceId_userId_recordId_key"
  ON "coach_records"("spaceId", "userId", "recordId");
CREATE INDEX "coach_records_spaceId_userId_kind_date_recordId_idx"
  ON "coach_records"("spaceId", "userId", "kind", "date", "recordId");
CREATE INDEX "coach_records_userId_idx" ON "coach_records"("userId");

ALTER TABLE "coach_records" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "coach_records_owner" ON "coach_records"
  USING (
    "spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), '')
  );
CREATE POLICY "coach_records_system" ON "coach_records"
  USING ((SELECT app_rls_bypass()));
