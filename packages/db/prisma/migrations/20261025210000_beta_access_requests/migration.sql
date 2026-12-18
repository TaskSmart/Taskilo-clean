CREATE TABLE "beta_access_requests" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "platform" TEXT NOT NULL CHECK ("platform" IN ('ios', 'android')),
  "consentVersion" TEXT NOT NULL DEFAULT 'beta-access-v1',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tokenHash" TEXT,
  "tokenExpiresAt" TIMESTAMP(3),
  "confirmedAt" TIMESTAMP(3),
  "instructionsSentAt" TIMESTAMP(3),
  CONSTRAINT "beta_access_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "beta_access_requests_email_platform_key" ON "beta_access_requests"("email", "platform");
CREATE UNIQUE INDEX "beta_access_requests_tokenHash_key" ON "beta_access_requests"("tokenHash");
CREATE INDEX "beta_access_requests_confirmedAt_createdAt_idx" ON "beta_access_requests"("confirmedAt", "createdAt");
CREATE TABLE "beta_email_quotas" (
  "day" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  CONSTRAINT "beta_email_quotas_pkey" PRIMARY KEY ("day")
);
