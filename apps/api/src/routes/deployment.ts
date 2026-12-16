import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listSecurityEvents, runAsSystem } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import type { UpdaterProxyConfig } from "../server-update.js";
import {
  applyServerUpdate,
  checkServerUpdate,
  readServerUpdateStatus,
  UpdaterProxyError,
} from "../server-update.js";
import type { RouterContext } from "./context.js";

export function deploymentRoutes({ deps, authed }: RouterContext) {
  return {
    security: {
      events: authed.security.events.handler(({ context, input }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        return runAsSystem("read security events for the configured deployment owner", () =>
          listSecurityEvents(deps.prisma, input),
        );
      }),
    },
    deployment: {
      get: authed.deployment.get.handler(({ context }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        return deploymentDto(deps.prisma, deps.env.sandboxProvider);
      }),
      update: authed.deployment.update.handler(async ({ context, input }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        if (input.computerHost === "this-mac" && deps.env.sandboxProvider !== "docker") {
          throw new ClientError("BAD_REQUEST", "This Mac mode requires a local computer provider.");
        }
        await deps.prisma.$transaction(async (tx) => {
          if (input.signupsEnabled !== undefined || input.signupAllowlist !== undefined) {
            await tx.signupPolicy.upsert({
              where: { id: "default" },
              create: {
                id: "default",
                signupsEnabled: input.signupsEnabled ?? true,
                signupAllowlist: (input.signupAllowlist ?? []).join(","),
                signupPolicyInitialized: true,
              },
              update: {
                ...(input.signupsEnabled === undefined
                  ? {}
                  : { signupsEnabled: input.signupsEnabled }),
                ...(input.signupAllowlist === undefined
                  ? {}
                  : { signupAllowlist: input.signupAllowlist.join(",") }),
                signupPolicyInitialized: true,
              },
            });
          }
          if (input.computerHost !== undefined) {
            await tx.deploymentSettings.upsert({
              where: { id: "default" },
              create: { id: "default", computerHost: input.computerHost },
              update: { computerHost: input.computerHost },
            });
          }
        });
        return deploymentDto(deps.prisma, deps.env.sandboxProvider);
      }),
    },
    updater: {
      status: authed.updater.status.handler(async ({ context }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        return readServerUpdateStatus(updaterConfig(deps));
      }),
      check: authed.updater.check.handler(async ({ context, input }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        try {
          return await checkServerUpdate(updaterConfig(deps), input);
        } catch (error) {
          mapUpdaterError(error);
        }
      }),
      apply: authed.updater.apply.handler(async ({ context, input }) => {
        if (!context.actor.isDeploymentOwner || context.adminDashboardAllowed !== true)
          throw new ClientError("FORBIDDEN", "Deployment owner access is required.");
        try {
          return await applyServerUpdate(updaterConfig(deps), input);
        } catch (error) {
          mapUpdaterError(error);
        }
      }),
    },
  };
}

function updaterConfig(deps: RouterDeps): UpdaterProxyConfig {
  return {
    url: deps.env.updaterUrl ?? null,
    token: deps.env.updaterToken ?? null,
    gitSha: deps.env.gitSha,
    imageTag: deps.env.imageTag ?? null,
  };
}

function mapUpdaterError(error: unknown): never {
  if (!(error instanceof UpdaterProxyError)) throw error;
  if (error.status === 401 || error.status === 403)
    throw new ClientError("FORBIDDEN", error.message);
  if (error.status >= 500) throw error;
  throw new ClientError("BAD_REQUEST", error.message);
}

async function deploymentDto(prisma: PrismaClient, sandboxProvider: string) {
  const [settings, policy] = await Promise.all([
    prisma.deploymentSettings.findUnique({ where: { id: "default" } }),
    prisma.signupPolicy.findUnique({ where: { id: "default" } }),
  ]);
  return {
    ownerUserId: settings?.ownerUserId ?? null,
    signupsEnabled: policy?.signupsEnabled ?? true,
    signupAllowlist: policy?.signupAllowlist
      ? policy.signupAllowlist.split(",").filter(Boolean)
      : [],
    hasDeploymentModelCredential: Boolean(settings?.deploymentModelCredentialCipher),
    defaultProvider: settings?.defaultModelProvider ?? null,
    defaultModel: settings?.defaultModelId ?? null,
    computerHost: computerHostFor(settings?.computerHost, sandboxProvider),
    canChooseHostComputer: sandboxProvider === "docker",
    sandboxProvider,
  };
}

function computerHostFor(
  stored: string | null | undefined,
  sandboxProvider: string,
): "docker" | "this-mac" | null {
  if (sandboxProvider === "desktop") return "this-mac";
  if (sandboxProvider !== "docker") return null;
  if (stored === "this-mac" || stored === "docker") return stored;
  return null;
}
