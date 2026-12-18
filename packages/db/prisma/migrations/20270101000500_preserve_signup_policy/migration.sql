CREATE TABLE "signup_policy" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "signupsEnabled" BOOLEAN NOT NULL DEFAULT true,
  "signupAllowlist" TEXT NOT NULL DEFAULT '',
  "signupPolicyInitialized" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "signup_policy_pkey" PRIMARY KEY ("id")
);

-- Copy an existing policy before the deferred removal of its old columns.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'deployment_settings'
      AND column_name = 'signupPolicyInitialized'
  ) THEN
    EXECUTE 'INSERT INTO "signup_policy" ("id", "signupsEnabled", "signupAllowlist", "signupPolicyInitialized")
      SELECT "id", "signupsEnabled", "signupAllowlist", "signupPolicyInitialized" FROM "deployment_settings"';
  END IF;
END $$;
