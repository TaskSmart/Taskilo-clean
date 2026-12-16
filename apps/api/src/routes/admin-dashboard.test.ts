import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const email = "operator@example.test";

afterEach(() => vi.unstubAllEnvs());

function fixture(
  configuredEmail: string | undefined,
  emailVerified: boolean,
  adminDashboardAllowed?: boolean,
) {
  const findUser = vi.fn(async () => ({ email, emailVerified }));
  const findAccounts = vi.fn(async () => []);
  const prisma = { user: { findUnique: findUser, findMany: findAccounts } };
  const actor: Actor = { userId: "person", spaceId: "space", email, isDeploymentOwner: true };
  const router = createRouter({
    prisma,
    env: { adminDashboardEmail: configuredEmail },
  } as unknown as RouterDeps);
  const client = createRouterClient(router, { context: { actor, adminDashboardAllowed } });
  return { client, findUser, findAccounts };
}

it("keeps deployment accounts private until the dashboard is explicitly enabled", async () => {
  const { client, findUser, findAccounts } = fixture(undefined, true);
  await expect(client.adminDashboard.accounts({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(findUser).not.toHaveBeenCalled();
  expect(findAccounts).not.toHaveBeenCalled();
});

it("refuses the configured account before its email is verified", async () => {
  const { client, findAccounts } = fixture(email, false);
  await expect(client.adminDashboard.accounts({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(findAccounts).not.toHaveBeenCalled();
});

it("refuses the owner through the public proxy when the dashboard uses a private proxy", async () => {
  const { client, findUser } = fixture(email, true, false);
  await expect(client.adminDashboard.accounts({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(findUser).not.toHaveBeenCalled();
});

it("keeps deployment activity private before the dashboard account is verified", async () => {
  const { client } = fixture(email, false);
  await expect(client.adminDashboard.activity({})).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("lets the configured verified account read the dashboard directory", async () => {
  const { client, findAccounts } = fixture(email, true);
  await expect(client.adminDashboard.accounts({})).resolves.toEqual({
    accounts: [],
    nextCursor: null,
  });
  expect(findAccounts).toHaveBeenCalledOnce();
});

it("lets the owner grant and revoke dashboard access for a verified account", async () => {
  const delegates = new Set<string>();
  const delegate = { id: "delegate", email: "delegate@example.test", emailVerified: true };
  const user = { id: "owner", email, emailVerified: true };
  const router = createRouter({
    prisma: {
      user: {
        findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
          where.id === user.id
            ? user
            : where.id === delegate.id || where.email === delegate.email
              ? delegate
              : null,
        findMany: async () => [],
      },
      async $transaction(fn: (db: unknown) => Promise<unknown>) {
        return fn(this);
      },
      $queryRaw: async () => [],
      dashboardReader: { findUnique: async () => null, deleteMany: async () => ({ count: 0 }) },
      dashboardAdmin: {
        findUnique: async ({ where }: { where: { userId: string } }) =>
          delegates.has(where.userId) ? where : null,
        upsert: async ({ create }: { create: { userId: string } }) => {
          delegates.add(create.userId);
        },
        deleteMany: async ({ where }: { where: { userId: string } }) => {
          delegates.delete(where.userId);
        },
      },
    },
    env: { adminDashboardEmail: email },
  } as unknown as RouterDeps);
  const signedInAs = (account: typeof user) =>
    createRouterClient(router, {
      context: {
        actor: {
          userId: account.id,
          email: account.email,
          spaceId: "space",
          isDeploymentOwner: false,
        },
      },
    }).adminDashboard;
  const owner = signedInAs(user);
  const admin = signedInAs(delegate);

  await expect(admin.accounts({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(owner.addAdministrator({ email: delegate.email })).resolves.toEqual({ ok: true });
  await expect(admin.accounts({})).resolves.toEqual({ accounts: [], nextCursor: null });
  await expect(admin.removeAdministrator({ userId: delegate.id })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await owner.removeAdministrator({ userId: delegate.id });
  await expect(admin.accounts({})).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("refuses a connector credential write by an unverified operator", async () => {
  const { client } = fixture(email, false);
  await expect(
    client.adminDashboard.saveConnector({
      provider: "example",
      fields: { credential: "fake-credential" },
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("shows an approved model's rates without exposing its connection reference", async () => {
  vi.stubEnv(
    "MODEL_CREDIT_OFFERINGS",
    JSON.stringify({
      defaultOfferingId: "example-offering",
      offerings: [
        {
          id: "example-offering",
          provider: "example-provider",
          modelId: "example-model",
          connectionId: "private-fixture-reference",
          price: { input: 1, output: 3, cacheRead: 0.1, cacheWrite: 1.5 },
        },
      ],
    }),
  );
  const { client } = fixture(email, true);
  await expect(client.adminDashboard.aiBilling()).resolves.toEqual({
    billingConfigured: false,
    creditPurchasesEnabled: false,
    models: [
      {
        provider: "example-provider",
        model: "example-model",
        isDefault: true,
        connectionReady: false,
        ratePerMillion: { input: 1, output: 3, cacheRead: 0.1, cacheWrite: 1.5 },
      },
    ],
  });
});

it("allows a verified dashboard operator to manage the deployment default without app ownership", async () => {
  const findUnique = vi.fn(async () => null);
  const prisma = {
    user: { findUnique: vi.fn(async () => ({ email, emailVerified: true })) },
    deploymentSettings: { findUnique },
    $transaction: vi.fn(async (run) => run(prisma)),
  };
  const actor: Actor = { userId: "person", spaceId: "space", email, isDeploymentOwner: false };
  const router = createRouter({
    prisma,
    env: { adminDashboardEmail: email, adminEmails: [] },
  } as unknown as RouterDeps);
  const client = createRouterClient(router, { context: { actor } });
  await expect(client.adminDashboard.modelSettings()).resolves.toMatchObject({ provider: null });
  await expect(
    client.adminDashboard.updateModelSettings({ provider: null }),
  ).resolves.toMatchObject({
    provider: null,
  });
  await expect(client.models.deployment.get()).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("rejects a deployment model write by an app owner outside the dashboard allowlist", async () => {
  const { client, findUser } = fixture(undefined, true);
  await expect(client.adminDashboard.updateModelSettings({ provider: null })).rejects.toMatchObject(
    {
      code: "FORBIDDEN",
    },
  );
  expect(findUser).not.toHaveBeenCalled();
});
