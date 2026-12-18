CREATE TABLE "dashboard_admins" (
  "userId" TEXT PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "dashboard_admins" ENABLE ROW LEVEL SECURITY;
CREATE POLICY dashboard_admins_system ON "dashboard_admins"
  USING ((SELECT app_rls_bypass()));
