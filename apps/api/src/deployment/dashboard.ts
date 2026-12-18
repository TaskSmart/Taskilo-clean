import {
  availableModelCreditOfferings,
  modelCreditOfferings,
  modelProviderAllowed,
  modelProviderAllowlist,
} from "@rakazo/adapters";
import type { DashboardSignupPolicy, DeploymentAccountsInput } from "@rakazo/contracts";
import { ClientError, MESSAGING_EMAIL_SUFFIX, parseAllowlist } from "@rakazo/core";
import type { RouterDeps } from "../router.js";
import { dashboardActivityWindow, deploymentRunActivity } from "./activity.js";
import { deploymentAiUsage } from "./ai-usage.js";

const PAGE_SIZE = 25;
const humanAccounts = {
  NOT: { email: { endsWith: MESSAGING_EMAIL_SUFFIX, mode: "insensitive" as const } },
};

export async function deploymentAccountUsage(prisma: RouterDeps["prisma"], userId: string) {
  const account = await prisma.user.findFirst({
    where: { id: userId, ...humanAccounts },
    select: { id: true },
  });
  if (!account) throw new ClientError("NOT_FOUND", "Account not found.");

  const window = dashboardActivityWindow(new Date());
  const [{ usage }, runs] = await Promise.all([
    deploymentAiUsage(prisma, window, userId),
    deploymentRunActivity(prisma, window, userId),
  ]);
  return { usage, runs };
}

export async function dashboardAiBilling({
  billing,
  prisma,
  secrets,
}: Pick<RouterDeps, "billing" | "prisma" | "secrets">) {
  const config = modelCreditOfferings();
  const allowlist = modelProviderAllowlist();
  const providers = new Set(
    config?.offerings
      .map(({ provider }) => provider)
      .filter((provider) => modelProviderAllowed(allowlist, provider)),
  );
  const connected = new Set(
    config?.offerings.length
      ? (await availableModelCreditOfferings(prisma, secrets, { providers })).map(({ id }) => id)
      : [],
  );
  return {
    billingConfigured: Boolean(billing),
    creditPurchasesEnabled: (await billing?.creditPurchasesEnabled()) ?? false,
    models:
      config?.offerings.map(({ id, provider, modelId, price }) => ({
        provider,
        model: modelId,
        isDefault: id === config.defaultOfferingId,
        connectionReady: connected.has(id),
        ratePerMillion: price,
      })) ?? [],
  };
}

export async function readDashboardSignupPolicy(
  prisma: RouterDeps["prisma"],
): Promise<DashboardSignupPolicy> {
  const policy = await prisma.signupPolicy.findUnique({
    where: { id: "default" },
    select: { signupsEnabled: true, signupAllowlist: true },
  });
  return {
    signupsEnabled: policy?.signupsEnabled ?? true,
    signupAllowlist: parseAllowlist(policy?.signupAllowlist),
  };
}

export async function updateDashboardSignupPolicy(
  prisma: RouterDeps["prisma"],
  { signupsEnabled, signupAllowlist }: DashboardSignupPolicy,
): Promise<DashboardSignupPolicy> {
  const allowlist = [...new Set(parseAllowlist(signupAllowlist.join(",")))];
  if (allowlist.some((entry) => !/^[^@\s]*@[^@\s]+$/.test(entry))) {
    throw new ClientError("BAD_REQUEST", "Enter email addresses or domains starting with @.");
  }
  const data = {
    signupsEnabled,
    signupAllowlist: allowlist.join(","),
    signupPolicyInitialized: true,
  };
  await prisma.signupPolicy.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
  });
  return { signupsEnabled, signupAllowlist: allowlist };
}

export async function deploymentOverview({
  prisma,
  integrationSettings,
}: Pick<RouterDeps, "prisma" | "integrationSettings">) {
  const [accounts, spaces, activeBots, policy, providers] = await Promise.all([
    prisma.user.count({ where: humanAccounts }),
    prisma.space.count({ where: { deletingAt: null } }),
    prisma.bot.count({ where: { archivedAt: null, space: { deletingAt: null } } }),
    readDashboardSignupPolicy(prisma),
    integrationSettings?.status() ?? [],
  ]);
  return {
    accounts,
    spaces,
    activeBots,
    signupsEnabled: policy.signupsEnabled,
    signupRestrictionCount: policy.signupAllowlist.length,
    providers,
  };
}

export async function deploymentAccounts(
  prisma: RouterDeps["prisma"],
  { query, cursor }: DeploymentAccountsInput,
) {
  const search = query ? { contains: query, mode: "insensitive" as const } : null;
  const before = cursor ? new Date(cursor.createdAt) : null;
  const rows = await prisma.user.findMany({
    where: {
      ...humanAccounts,
      AND: [
        ...(search ? [{ OR: [{ name: search }, { email: search }] }] : []),
        ...(before && cursor
          ? [
              {
                OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: cursor.id } }],
              },
            ]
          : []),
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      deactivatedAt: true,
      createdAt: true,
    },
  });
  const accounts = rows.slice(0, PAGE_SIZE).map(({ deactivatedAt, createdAt, ...account }) => ({
    ...account,
    deactivated: deactivatedAt !== null,
    createdAt: createdAt.toISOString(),
  }));
  const last = accounts.at(-1);
  return {
    accounts,
    nextCursor: rows.length > PAGE_SIZE && last ? { id: last.id, createdAt: last.createdAt } : null,
  };
}
