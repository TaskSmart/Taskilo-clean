import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const provider = "openai-compatible";
const baseUrl = "http://127.0.0.1:8000/v1";
const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@example.test",
  isDeploymentOwner: true,
};
type Pin = { userId: string; spaceId: string; modelId: string; name: string };
function fixture(
  options: {
    bots?: Pin[];
    routines?: Pin[];
    backups?: Pin[];
    alternate?: boolean;
    stored?: string[];
  } = {},
) {
  const credential = {
    id: "cred-1",
    secretId: "secret-1",
    userId: actor.userId,
    provider,
    label: "Fixture",
    supportsImages: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const alternate = { ...credential, id: "cred-2", secretId: "secret-2" };
  const preference = {
    id: "preference-1",
    credentialId: credential.id,
    credential,
    userId: actor.userId,
    spaceId: actor.spaceId,
    modelId: "alpha",
    thinkingLevel: null,
    isDefault: true,
    updatedAt: new Date(0),
  };
  const preferences = [preference];
  const plaintext = JSON.stringify({
    kind: "openai_compatible",
    baseUrl,
    headers: { "x-subscription": "fake-preserved-secret" },
    ...(options.stored === undefined ? {} : { enabledModelIds: options.stored }),
  });
  const load = vi.fn(async (_ciphertext: string, id: string) =>
    id === alternate.secretId
      ? JSON.stringify({ kind: "openai_compatible", baseUrl, enabledModelIds: ["gamma"] })
      : plaintext,
  );
  const put = vi.fn(async (_plaintext: string) => ({
    id: "secret-new",
    ciphertext: "encrypted-new",
  }));
  const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    ...credential,
    ...data,
  }));
  const upsert = vi.fn(async () => ({}));
  const filterPins = (pins: Pin[] = []) =>
    vi.fn(
      async ({
        where,
      }: {
        where: { userId: string; spaceId?: string; modelId: string | { notIn: string[] } };
      }) =>
        pins.filter(
          (pin) =>
            pin.userId === where.userId &&
            (!where.spaceId || pin.spaceId === where.spaceId) &&
            (typeof where.modelId === "string"
              ? pin.modelId === where.modelId
              : !where.modelId.notIn.includes(pin.modelId)),
        ),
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
      findMany: filterPins(options.backups),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    userModelCredential: {
      findFirst: vi.fn(async () => credential),
      findMany: vi.fn(async () => (options.alternate ? [alternate, credential] : [credential])),
      update,
      count: vi.fn(async () => 0),
    },
    userVoiceCredential: { count: vi.fn(async () => 0) },
    userModelPreference: {
      findMany: vi.fn(async ({ where }: { where: { spaceId?: string } }) =>
        preferences.filter((row) => !where.spaceId || row.spaceId === where.spaceId),
      ),
      findFirst: vi.fn(async ({ where }: { where: { modelId?: string } }) =>
        !where.modelId || where.modelId === preference.modelId ? preference : null,
      ),
      upsert,
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    secret: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        ciphertext: "encrypted-old",
      })),
      create: vi.fn(async ({ data }: { data: { id: string } }) => ({ id: data.id })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    bot: { findMany: filterPins(options.bots) },
    routine: { findMany: filterPins(options.routines) },
  };
  const deps = {
    prisma: {
      ...prisma,
      $transaction: vi.fn(async (fn: (tx: typeof prisma) => unknown) => fn(prisma)),
    },
    secrets: { load, put },
    env: {
      mcpAllowPrivateEndpoint: true,
      userModelCredentialsEnabled: true,
      agentRuntime: "pi",
      sandboxProvider: "fake",
    },
  } as unknown as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  async function call(path: string, input: unknown) {
    return (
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
      })()
    );
  }
  return { call, put, upsert, update, prisma };
}
const pin = (modelId: string, name = "Pinned bot"): Pin => ({
  userId: actor.userId,
  spaceId: actor.spaceId,
  modelId,
  name,
});
const input = { provider, baseUrl, modelId: "alpha", enabledModelIds: ["beta"] };

describe("compatible model list saves", () => {
  it.each(["bots", "routines", "backups"] as const)(
    "refuses to strand a model pinned by %s before writing a secret",
    async (kind) => {
      const { call, put } = fixture({ [kind]: [pin("gamma", "Pinned routine")] });
      const response = await call("connect", input);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain(
        kind === "backups" ? "backup models" : "Pinned routine",
      );
      expect(put).not.toHaveBeenCalled();
    },
  );
  it("preserves the account connection default and ignores other users' pins", async () => {
    const { call, put, prisma } = fixture({
      bots: [{ ...pin("gamma"), userId: "other-user" }],
    });
    const response = await call("connect", { ...input, enabledModelIds: [] });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.json.enabledModelIds).toEqual(["alpha"]);
    expect(JSON.stringify(body)).not.toContain("fake-preserved-secret");
    expect(JSON.parse(put.mock.calls[0]![0])).toMatchObject({
      enabledModelIds: ["alpha"],
      headers: { "x-subscription": "fake-preserved-secret" },
    });
    expect(prisma.bot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: actor.userId }) }),
    );
  });
  it("refuses to drop a pinned model in another space when it is not that space's default", async () => {
    const { call, put } = fixture({
      routines: [{ ...pin("gamma", "Other-space routine"), spaceId: "space-2" }],
    });
    const response = await call("connect", input);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Other-space routine");
    expect(put).not.toHaveBeenCalled();
  });
  it("allows a removed model when another connection explicitly serves it", async () => {
    const { call } = fixture({ bots: [pin("gamma")], alternate: true });
    const response = await call("connect", input);
    expect(response.status, await response.text()).toBe(200);
  });
  it("switches to an enabled non-default model without rewriting the connection secret", async () => {
    const { call, upsert, put, update } = fixture({ stored: ["alpha", "beta"] });
    const response = await call("setDefault", { provider, modelId: "beta" });
    expect(response.status, await response.text()).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ modelId: "beta" }),
      }),
    );
    expect(put).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("protects pins in another space when switching the account default", async () => {
    const { call, upsert } = fixture({
      stored: ["beta"],
      bots: [
        { ...pin("alpha", "Other space bot"), spaceId: "space-2" },
        { ...pin("alpha"), userId: "other-user" },
      ],
    });
    const response = await call("setDefault", { provider, modelId: "beta" });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Other space bot");
    expect(upsert).not.toHaveBeenCalled();
  });
  it("refuses an unlisted default without changing the preference", async () => {
    const { call, upsert } = fixture({ stored: ["alpha", "beta"] });
    const response = await call("setDefault", { provider, modelId: "gamma" });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Unknown model");
    expect(upsert).not.toHaveBeenCalled();
  });
  it("refuses a default switch that would strand a pin on the outgoing implicit default", async () => {
    const { call, upsert } = fixture({ stored: ["beta"], bots: [pin("alpha")] });
    const response = await call("setDefault", { provider, modelId: "beta" });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Pinned bot");
    expect(upsert).not.toHaveBeenCalled();
  });
});
