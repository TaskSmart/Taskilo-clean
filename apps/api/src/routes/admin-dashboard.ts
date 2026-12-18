import { DashboardReaderSchema } from "@rakazo/contracts";
import { ClientError, deadlineSignal } from "@rakazo/core";
import {
  accountPreferencesChangesScope,
  deploymentIntegrationChangesScope,
  deploymentModelChangesScope,
  runAsSystem,
} from "@rakazo/db";
import { deploymentActivity } from "../deployment/activity.js";
import {
  dashboardAiBilling,
  deploymentAccounts,
  deploymentAccountUsage,
  deploymentOverview,
  readDashboardSignupPolicy,
  updateDashboardSignupPolicy,
} from "../deployment/dashboard.js";
import {
  addDashboardAdmin,
  dashboardRole,
  setDashboardGrant,
} from "../deployment/dashboard-access.js";
import { accountAction, dashboardProfile } from "../deployment/dashboard-accounts.js";
import {
  accessSummary,
  dashboardHistory,
  dashboardPresence,
} from "../deployment/dashboard-history.js";
import { adoption, dashboardRevenue, dashboardSpend } from "../deployment/dashboard-insights.js";
import { financeSnapshot, inventory, operationsSnapshot } from "../deployment/management.js";
import {
  getDashboardModelSettings,
  saveDeploymentModelSettings,
} from "../models/deployment-model-settings.js";
import type { RouterContext } from "./context.js";

export function adminDashboardRoutes({ deps, authed }: RouterContext) {
  const dashboard = authed.use(async ({ context, next }) => {
    const email = deps.env.adminDashboardEmail;
    const actor = context.actor;
    if (!email || context.adminDashboardAllowed === false)
      throw new ClientError("FORBIDDEN", "Admin dashboard access is required.");
    const user = await deps.prisma.user.findUnique({
      where: { id: actor.userId },
      select: { email: true, emailVerified: true, deactivatedAt: true },
    });
    const role = await dashboardRole(deps, actor.userId, user);
    if (!role) throw new ClientError("FORBIDDEN", "Admin dashboard access is required.");
    return runAsSystem("read or update the explicitly authorized deployment dashboard", () =>
      next({ context: { dashboardRole: role } }),
    );
  });
  const section = (role?: "support" | "finance" | "operations") =>
    dashboard.use(({ context, next }) => {
      if (
        context.dashboardRole !== role &&
        context.dashboardRole !== "owner" &&
        context.dashboardRole !== "admin"
      )
        throw new ClientError("FORBIDDEN", "This section is restricted.");
      return next();
    });
  const manage = section();
  const support = section("support");
  const finance = section("finance");
  const operations = section("operations");
  const owner = dashboard.use(({ context, next }) => {
    if (context.dashboardRole !== "owner")
      throw new ClientError("FORBIDDEN", "Only the dashboard owner can manage administrators.");
    return next();
  });
  const security = owner.use(({ context, next }) => {
    if (context.adminDashboardAllowed !== true || !context.actor.isDeploymentOwner)
      throw new ClientError("FORBIDDEN", "Deployment ownership is required.");
    return next();
  });
  return {
    adminDashboard: {
      adoption: manage.adminDashboard.adoption.handler(() => adoption(deps.prisma)),
      spend: finance.adminDashboard.spend.handler(() => dashboardSpend(deps.prisma)),
      revenue: finance.adminDashboard.revenue.handler(() => dashboardRevenue(deps)),
      profile: security.adminDashboard.profile.handler(({ context, input }) =>
        dashboardProfile(deps, context.actor.userId, input.userId),
      ),
      accountAction: security.adminDashboard.accountAction.handler(({ context, input }) =>
        accountAction(deps, context.actor.userId, input),
      ),
      history: security.adminDashboard.history.handler(({ input }) =>
        dashboardHistory(deps.prisma, input),
      ),
      presence: security.adminDashboard.presence.handler(() => dashboardPresence(deps.prisma)),
      accessSummary: security.adminDashboard.accessSummary.handler(() =>
        accessSummary(deps.prisma),
      ),
      inventory: support.adminDashboard.inventory.handler(({ input }) =>
        inventory(deps.prisma, input),
      ),
      operations: operations.adminDashboard.operations.handler(() =>
        operationsSnapshot(deps.prisma),
      ),
      finance: finance.adminDashboard.finance.handler(() => financeSnapshot(deps.prisma)),
      administrators: owner.adminDashboard.administrators.handler(async () => {
        const grants = await deps.prisma.dashboardAdmin.findMany({
          orderBy: { user: { email: "asc" } },
          select: { userId: true, user: { select: { email: true } } },
        });
        const readers = await deps.prisma.dashboardReader.findMany({
          select: { userId: true, role: true, user: { select: { email: true } } },
        });
        return [
          ...grants.map(({ userId, user }) => ({
            userId,
            email: user.email,
            role: "admin" as const,
          })),
          ...readers.map(({ userId, user, role }) => ({
            userId,
            email: user.email,
            role: DashboardReaderSchema.parse(role),
          })),
        ].sort((a, b) => a.email.localeCompare(b.email));
      }),
      addAdministrator: owner.adminDashboard.addAdministrator.handler(async ({ input }) => {
        await addDashboardAdmin(deps, input.email, input.role);
        return { ok: true as const };
      }),
      removeAdministrator: owner.adminDashboard.removeAdministrator.handler(async ({ input }) => {
        await setDashboardGrant(deps.prisma, input.userId, null);
        return { ok: true as const };
      }),
      overview: manage.adminDashboard.overview.handler(() => deploymentOverview(deps)),
      accounts: support.adminDashboard.accounts.handler(async ({ input, context }) => {
        const page = await deploymentAccounts(deps.prisma, input);
        if (context.dashboardRole === "owner") return page;
        return {
          ...page,
          accounts: page.accounts.map((row) => ({
            ...row,
            name: row.name ? `${row.name.slice(0, 1)}•••` : "",
            email: `${row.email.slice(0, 1)}•••${row.email.slice(row.email.lastIndexOf("@"))}`,
          })),
        };
      }),
      accountUsage: support.adminDashboard.accountUsage.handler(({ input }) =>
        deploymentAccountUsage(deps.prisma, input.userId),
      ),
      activity: manage.adminDashboard.activity.handler(() => deploymentActivity(deps.prisma)),
      connectors: manage.adminDashboard.connectors.handler(
        () => deps.integrationSettings?.setupStatus() ?? [],
      ),
      saveConnector: manage.adminDashboard.saveConnector.handler(
        async ({ context, input, signal }) => {
          if (!deps.integrationSettings)
            throw new ClientError("NOT_FOUND", "Managed connectors are unavailable.");
          const operationId = "deployment.connectors.save";
          await deps.integrationSettings.save(
            { ...input.fields, provider: input.provider },
            {
              userId: context.actor.userId,
              spaceId: context.actor.spaceId,
              operationId,
              traceId: operationId,
              signal: deadlineSignal(15_000, signal),
            },
          );
          void deps.events?.publishSpaceChange?.(
            accountPreferencesChangesScope(context.actor.userId),
            "preferences",
          );
          void deps.events?.publishSpaceChange?.(deploymentIntegrationChangesScope, "integrations");
          return { ok: true as const };
        },
      ),
      modelSettings: manage.adminDashboard.modelSettings.handler(() =>
        getDashboardModelSettings(deps),
      ),
      updateModelSettings: manage.adminDashboard.updateModelSettings.handler(
        async ({ context, input }) => {
          const saved = await saveDeploymentModelSettings(
            deps,
            context.actor,
            input,
            context.signal,
          );
          void deps.events?.publishSpaceChange?.(deploymentModelChangesScope, "deploymentModel");
          return saved;
        },
      ),
      aiBilling: finance.adminDashboard.aiBilling.handler(() => dashboardAiBilling(deps)),
      signupPolicy: manage.adminDashboard.signupPolicy.handler(() =>
        readDashboardSignupPolicy(deps.prisma),
      ),
      updateSignupPolicy: manage.adminDashboard.updateSignupPolicy.handler(
        async ({ context, input }) => {
          const saved = await updateDashboardSignupPolicy(deps.prisma, input);
          void deps.events?.publishSpaceChange?.(
            accountPreferencesChangesScope(context.actor.userId),
            "preferences",
          );
          return saved;
        },
      ),
    },
  };
}
