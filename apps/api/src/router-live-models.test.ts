import { RPCHandler } from "@orpc/server/fetch";
import type { CodexCatalogModel } from "@rakazo/adapters";
import { listPiCatalog, ProviderCatalogCache } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const actor: Actor = {
  userId: "user-test",
  spaceId: "space-test",
  email: "test@example.test",
  isDeploymentOwner: true,
};
const apiAdded = "gpt-future-chat";
const codexAdded = "gpt-future-codex";
function fixture(options: { pinCodexToB?: boolean } = {}) {
  const records = [
    { id: "api", provider: "openai", secretId: "secret-api" },
    { id: "codex-a", provider: "openai-codex", secretId: "secret-a" },
    { id: "codex-b", provider: "openai-codex", secretId: "secret-b" },
    { id: "foreign", provider: "openai-codex", secretId: "secret-foreign", userId: "other-user" },
  ].map((row, index) => ({
    userId: actor.userId,
    label: "Fixture",
    supportsImages: false,
    createdAt: new Date(10 - index),
    updatedAt: new Date(10 - index),
    ...row,
  }));
  const owned = (where: { userId: string; id?: string; provider?: string }) =>
    records
      .filter(
        (row) =>
          row.userId === where.userId &&
          (!where.provider || row.provider === where.provider) &&
          (!where.id || row.id === where.id),
      )
      .map((row) => ({
        ...row,
        userPreferences: preferences.filter((preference) => preference.credentialId === row.id),
      }));
  const preferences = options.pinCodexToB
    ? [
        {
          id: "preference-a",
          userId: actor.userId,
          spaceId: actor.spaceId,
          credentialId: "codex-a",
          credential: records.find((record) => record.id === "codex-a")!,
          modelId: "gpt-6-luna",
          thinkingLevel: null,
          isDefault: true,
          updatedAt: new Date(0),
        },
        {
          id: "preference-b",
          userId: actor.userId,
          spaceId: actor.spaceId,
          credentialId: "codex-b",
          credential: records.find((record) => record.id === "codex-b")!,
          modelId: codexAdded,
          thinkingLevel: null,
          isDefault: false,
          updatedAt: new Date(0),
        },
      ]
    : [];
  const secretRows = records.map((row) => ({
    id: row.secretId,
    userId: row.userId,
    spaceId: null,
    ciphertext: `encrypted-${row.id}`,
  }));
  const findManySecrets = vi.fn(async ({ where }) =>
    secretRows.filter(
      (row) =>
        row.userId === where.userId && where.spaceId === null && where.id.in.includes(row.id),
    ),
  );
  const findFirstSecret = vi.fn(
    async ({ where }) =>
      secretRows.find(
        (row) => row.id === where.id && row.userId === where.userId && where.spaceId === null,
      ) ?? null,
  );
  const load = vi.fn(async (_ciphertext: string, id: string) =>
    id === "secret-api"
      ? "fake-api-key"
      : JSON.stringify({
          type: "oauth",
          access: "fake-access",
          refresh: "fake-refresh",
          expires: Date.now() + 3600_000,
          accountId: id,
        }),
  );
  const knownApiIds = listPiCatalog()
    .filter((row) => row.provider === "openai")
    .map((row) => row.id);
  const probe = vi.fn(async () => [...knownApiIds, apiAdded]);
  const providerCatalog = new ProviderCatalogCache({ enabled: true, probe });
  const codexRead = vi.fn(
    async (_user: string, account: { accountId: string }): Promise<CodexCatalogModel[]> => [
      { slug: "gpt-6-luna", reasoningEfforts: [], supportsImages: false, supportsFastTier: false },
      ...(account.accountId === "secret-a"
        ? [
            {
              slug: codexAdded,
              reasoningEfforts: ["low", "high"],
              supportsImages: true,
              supportsFastTier: false,
            },
          ]
        : []),
    ],
  );
  const createMany = vi.fn(async () => ({ count: 1 }));
  const prisma = {
    spaceSettingOverride: { findUnique: vi.fn(async () => null) },
    spaceModelRoleChoice: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    userModelCredential: {
      findMany: vi.fn(async ({ where }) => owned(where)),
      findFirst: vi.fn(async ({ where }) => owned(where)[0] ?? null),
    },
    userModelPreference: {
      findMany: vi.fn(async () => preferences),
      findFirst: vi.fn(async () => preferences[0] ?? null),
    },
    secret: { findMany: findManySecrets, findFirst: findFirstSecret },
    bot: { findMany: vi.fn(async () => []) },
    routine: { findMany: vi.fn(async () => []) },
    userModelRoleChoice: {
      findMany: vi.fn(async () => []),
      createMany,
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    deploymentSettings: { findFirst: vi.fn(async () => null) },
    $queryRaw: vi.fn(async () => [{ locked: 1 }]),
  };
  const deps = {
    prisma: { ...prisma, $transaction: vi.fn(async (work) => work(prisma)) },
    secrets: { load },
    providerCatalog,
    codexCatalog: { read: codexRead },
    env: { userModelCredentialsEnabled: true, agentRuntime: "pi", sandboxProvider: "fake" },
  } as unknown as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  const call = async (path: string, input: unknown) => {
    const result = (
      await handler.handle(
        new Request(`http://127.0.0.1/rpc/models/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: input }),
        }),
        { prefix: "/rpc", context: { actor } },
      )
    ).response;
    if (!result) throw new Error("RPC route did not match");
    return result;
  };
  return { call, codexRead, probe, load, createMany, prisma, findFirstSecret, findManySecrets };
}

describe("account-discovered model API", () => {
  it("lists runnable API-key and Codex additions together, with the account's capabilities", async () => {
    const f = fixture();
    const response = await f.call("list", null);
    expect(response.status).toBe(200);
    const { json } = await response.json();
    expect(json).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "openai", id: apiAdded, live: true, images: false }),
        expect.objectContaining({
          provider: "openai-codex",
          id: codexAdded,
          live: true,
          images: true,
          thinkingLevels: ["low", "high"],
        }),
      ]),
    );
    expect(
      f.codexRead.mock.calls.every(([, account]) => account.accountId !== "secret-foreign"),
    ).toBe(true);
    expect(f.probe).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(json)).not.toContain("fake-api-key");
    expect(JSON.stringify(json)).not.toContain("encrypted-");
    expect(f.findManySecrets).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: actor.userId, spaceId: null }),
      }),
    );
  });

  it("saves a live-only backup on the exact owning Codex connection", async () => {
    const f = fixture();
    const response = await f.call("setBackups", [
      { provider: "openai-codex", modelId: codexAdded, credentialId: "codex-a" },
    ]);
    expect(response.status).toBe(200);
    expect(f.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: actor.userId,
          role: "main",
          thinkingLevel: null,
          provider: "openai-codex",
          modelId: codexAdded,
          credentialId: "codex-a",
          creditOfferingId: null,
          position: 1,
        },
      ],
    });
    expect(f.findFirstSecret).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "secret-a", userId: actor.userId, spaceId: null } }),
    );
  });

  it.each(["codex-b", "foreign", "missing"])(
    "rejects a backup whose pinned connection %s does not own the model",
    async (credentialId) => {
      const f = fixture();
      const response = await f.call("setBackups", [
        { provider: "openai-codex", modelId: codexAdded, credentialId },
      ]);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(f.createMany).not.toHaveBeenCalled();
      expect(f.load.mock.calls.every(([, id]) => id !== "secret-foreign")).toBe(true);
    },
  );

  it("validates an API-key addition through the same pinned provider cache used for listing", async () => {
    const f = fixture();
    expect((await f.call("list", null)).status).toBe(200);
    const response = await f.call("setBackups", [
      { provider: "openai", modelId: apiAdded, credentialId: "api" },
    ]);
    expect(response.status).toBe(200);
    expect(f.probe).toHaveBeenCalledTimes(1);
    expect(f.createMany).toHaveBeenCalled();
  });
});

it("does not inherit another account's newly discovered model over an explicit per-model preference", async () => {
  const f = fixture({ pinCodexToB: true });
  const response = await f.call("list", null);
  expect(response.status).toBe(200);
  const { json } = await response.json();
  expect(
    json.some(
      (entry: { provider: string; id: string }) =>
        entry.provider === "openai-codex" && entry.id === codexAdded,
    ),
  ).toBe(false);
  expect(f.codexRead.mock.calls.map(([, account]) => account.accountId)).toEqual(
    expect.arrayContaining(["secret-a", "secret-b"]),
  );
});
