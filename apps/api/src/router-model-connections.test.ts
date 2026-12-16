import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const actor: Actor = {
  userId: "user-a",
  spaceId: "space-a",
  email: "a@example.test",
  isDeploymentOwner: true,
};
const provider = "openai-compatible";
function fixture() {
  const records = [
    { id: "connection-a", userId: actor.userId, provider, label: "Work", secretId: "secret-a" },
    { id: "connection-b", userId: actor.userId, provider, label: "Home", secretId: "secret-b" },
    {
      id: "connection-foreign",
      userId: "someone-else",
      provider,
      label: "Other",
      secretId: "secret-foreign",
    },
  ].map((row) => ({
    ...row,
    supportsImages: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  }));
  const preferences = records.slice(0, 2).map((credential, index) => ({
    id: `preference-${index}`,
    credentialId: credential.id,
    credential,
    userId: actor.userId,
    spaceId: actor.spaceId,
    modelId: "shared-model",
    thinkingLevel: null,
    isDefault: index === 0,
    updatedAt: new Date(0),
  }));
  const matches = (
    row: { id: string; userId: string; provider: string },
    where: { id?: string; userId?: string; provider?: string | { in: string[] } },
  ) =>
    (!where.id || row.id === where.id) &&
    (!where.userId || row.userId === where.userId) &&
    (!where.provider ||
      (typeof where.provider === "string"
        ? row.provider === where.provider
        : where.provider.in.includes(row.provider)));
  const load = vi.fn(async (_ciphertext: string, id: string) =>
    JSON.stringify({
      kind: "openai_compatible",
      baseUrl: id === "secret-b" ? "http://127.0.0.1:8002/v1" : "http://127.0.0.1:8001/v1",
      apiKey: id === "secret-b" ? "fake-home-key" : "fake-work-key",
      enabledModelIds: ["shared-model"],
      headers: { "x-account": id === "secret-b" ? "fake-home-header" : "fake-work-header" },
    }),
  );
  const put = vi.fn(async (_value: string) => ({
    id: "new-secret",
    ciphertext: "encrypted-placeholder",
  }));
  const create = vi.fn(async ({ data }: { data: Partial<(typeof records)[number]> }) => {
    const row = { ...records[0]!, ...data, id: "connection-new" };
    records.push(row);
    return row;
  });
  const update = vi.fn(
    async ({ where, data }: { where: { id: string }; data: Partial<(typeof records)[number]> }) => {
      const row = records.find((row) => row.id === where.id)!;
      Object.assign(row, data);
      return row;
    },
  );
  const prisma = {
    $queryRaw: vi.fn(async () => [{ locked: 1 }]),
    spaceSettingOverride: { findUnique: vi.fn(async () => null) },
    userModelRoleChoice: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    spaceModelRoleChoice: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    userModelCredential: {
      findFirst: vi.fn(async ({ where }) => records.find((row) => matches(row, where)) ?? null),
      findMany: vi.fn(async ({ where }) => records.filter((row) => matches(row, where))),
      create,
      update,
      updateMany: vi.fn(async ({ where, data }) => {
        const rows = records.filter((row) => matches(row, where));
        rows.forEach((row) => {
          Object.assign(row, data);
        });
        return { count: rows.length };
      }),
      count: vi.fn(async () => 0),
    },
    userModelPreference: {
      findFirst: vi.fn(
        async ({ where }) =>
          preferences.find(
            (row) =>
              (!where.credentialId || where.credentialId === row.credentialId) &&
              row.userId === where.userId &&
              (!where.spaceId || row.spaceId === where.spaceId),
          ) ?? null,
      ),
      findMany: vi.fn(async ({ where }) =>
        preferences.filter(
          (row) =>
            (!where.credentialId || where.credentialId === row.credentialId) &&
            row.userId === where.userId &&
            (!where.spaceId || row.spaceId === where.spaceId),
        ),
      ),
      upsert: vi.fn(async ({ where, create, update }) => {
        const old = preferences.find(
          (row) => row.credentialId === where.userId_credentialId.credentialId,
        );
        if (old) return Object.assign(old, update);
        const row = {
          ...preferences[0]!,
          ...create,
          credential: records.find((row) => row.id === create.credentialId)!,
        };
        preferences.push(row);
        return row;
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    secret: {
      findFirst: vi.fn(async ({ where }) =>
        where.userId === actor.userId
          ? { id: where.id, ciphertext: "encrypted-placeholder" }
          : null,
      ),
      create: vi.fn(async ({ data }) => data),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    bot: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    routine: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    spaceBackupModel: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    userVoiceCredential: { count: vi.fn(async () => 0) },
  };
  const deps = {
    prisma: { ...prisma, $transaction: vi.fn(async (work) => work(prisma)) },
    secrets: { load, put },
    env: {
      mcpAllowPrivateEndpoint: true,
      userModelCredentialsEnabled: true,
      agentRuntime: "pi",
      sandboxProvider: "fake",
    },
  } as unknown as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  const call = async (path: string, input: unknown) =>
    (
      await handler.handle(
        new Request(`http://127.0.0.1/rpc/models/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: input }),
        }),
        { prefix: "/rpc", context: { actor } },
      )
    ).response ??
    (() => {
      throw new Error("Unmatched RPC route");
    })();
  return { call, records, preferences, load, put, create, update, prisma };
}
const connection = {
  provider,
  modelId: "shared-model",
  enabledModelIds: ["shared-model"],
  baseUrl: "http://127.0.0.1:8002/v1",
};
describe("named model connections", () => {
  it("creates another connection without borrowing an existing key or headers", async () => {
    const f = fixture();
    const response = await f.call("connect", {
      ...connection,
      credentialId: null,
      makeDefault: false,
    });
    expect(response.status).toBe(200);
    expect(f.create).toHaveBeenCalledOnce();
    expect(f.update).not.toHaveBeenCalled();
    const secret = JSON.parse(f.put.mock.calls[0]![0]);
    expect(secret.apiKey).toBeUndefined();
    expect(secret.headers).toBeUndefined();
    expect(f.preferences[0]!.modelId).toBe("shared-model");
    expect(f.preferences.at(-1)!.credentialId).toBe("connection-new");
  });
  it("replaces only the requested connection and reuses only its own endpoint credentials", async () => {
    const f = fixture();
    const response = await f.call("connect", { ...connection, credentialId: "connection-b" });
    expect(response.status).toBe(200);
    expect(f.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "connection-b" } }),
    );
    const secret = JSON.parse(f.put.mock.calls[0]![0]);
    expect(secret.apiKey).toBe("fake-home-key");
    expect(secret.headers).toEqual({ "x-account": "fake-home-header" });
    expect(f.records[0]!.secretId).toBe("secret-a");
    expect(f.records[1]!.label).toBe("Home");
  });
  it.each(["connection-foreign", "missing"])(
    "refuses another user's or missing connection before reading any secret: %s",
    async (credentialId) => {
      const f = fixture();
      const response = await f.call("connect", { ...connection, credentialId });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(f.load).not.toHaveBeenCalled();
      expect(f.put).not.toHaveBeenCalled();
    },
  );
  it("renames only the account-owned connection", async () => {
    const f = fixture();
    expect(
      (await f.call("rename", { credentialId: "connection-b", label: "  Local  " })).status,
    ).toBe(200);
    expect(f.records[1]!.label).toBe("Local");
    expect(f.records[0]!.label).toBe("Work");
    expect(
      (await f.call("rename", { credentialId: "connection-foreign", label: "Changed" })).status,
    ).toBe(404);
    expect(f.records[2]!.label).toBe("Other");
  });
  it("rejects an empty name", async () => {
    const f = fixture();
    expect((await f.call("rename", { credentialId: "connection-b", label: " " })).status).toBe(400);
    expect(f.records[1]!.label).toBe("Home");
  });
});
