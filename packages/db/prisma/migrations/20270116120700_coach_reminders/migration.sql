CREATE TABLE "coach_reminders" (
    "botId" TEXT PRIMARY KEY REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "spaceId" TEXT NOT NULL REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "settings" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "nextAt" TIMESTAMP(3),
    "lastScheduledDate" TEXT
);

CREATE INDEX "coach_reminders_spaceId_userId_idx" ON "coach_reminders"("spaceId", "userId");
CREATE INDEX "coach_reminders_userId_idx" ON "coach_reminders"("userId");

ALTER TABLE "coach_reminders" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "coach_reminders_owner" ON "coach_reminders"
  USING (
    "spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), '')
  );
CREATE POLICY "coach_reminders_system" ON "coach_reminders" USING ((SELECT app_rls_bypass()));
