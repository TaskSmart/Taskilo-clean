-- Separate from full admin grants so older API instances cannot elevate readers.
CREATE TABLE dashboard_readers (
  "userId" TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('support','operations','finance'))
);
ALTER TABLE dashboard_readers ENABLE ROW LEVEL SECURITY;
CREATE POLICY dashboard_readers_system ON dashboard_readers USING ((SELECT app_rls_bypass()));
ALTER TABLE "session" ADD COLUMN "lastRequestAt" TIMESTAMP(3);
