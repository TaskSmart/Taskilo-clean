import { signupAllowlistBootUpdate, signupPolicyFromEnv } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

export async function initializeSignupPolicy(
  prisma: PrismaClient,
  env: { signupsEnabled?: string; signupAllowlist?: string },
) {
  const logger = getLogger();
  const environmentSignupPolicy = signupPolicyFromEnv({
    signupsEnabled: env.signupsEnabled,
    signupAllowlist: env.signupAllowlist,
  });
  // Multiple API processes can start on an empty database together. An upsert with
  // an empty update can race between Prisma's initial read and its insert.
  const created = await prisma.signupPolicy.createMany({
    skipDuplicates: true,
    data: {
      id: "default",
      signupsEnabled: environmentSignupPolicy.enabled,
      signupAllowlist: environmentSignupPolicy.allowlist.join(","),
      signupPolicyInitialized: true,
    },
  });
  if (created.count > 0) return;
  const deploymentSettings = await prisma.signupPolicy.findUniqueOrThrow({
    where: { id: "default" },
  });
  if (!deploymentSettings.signupPolicyInitialized) {
    // Older versions created this row with schema defaults even though auth
    // still enforced the environment policy. Copy that effective policy once
    // so upgrades preserve behavior. Later starts reapply a non-empty
    // SIGNUP_ALLOWLIST; a blank value leaves the stored list alone.
    await prisma.signupPolicy.updateMany({
      where: { id: "default", signupPolicyInitialized: false },
      data: {
        signupsEnabled: environmentSignupPolicy.enabled,
        signupAllowlist: environmentSignupPolicy.allowlist.join(","),
        signupPolicyInitialized: true,
      },
    });
  } else {
    const signupAllowlist = signupAllowlistBootUpdate(
      deploymentSettings.signupAllowlist,
      env.signupAllowlist,
      true,
    );
    if (signupAllowlist !== null) {
      await prisma.signupPolicy.update({
        where: { id: "default" },
        data: { signupAllowlist },
      });
      logger.info("applied SIGNUP_ALLOWLIST from the environment");
    }
  }
}
