import { RPCHandler } from "@orpc/server/fetch";
import type * as Adapters from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const { probe } = vi.hoisted(() => ({ probe: vi.fn() }));
vi.mock("@rakazo/adapters", async (original) => ({
  ...(await original<typeof Adapters>()),
  probeOpenAiCompatibleModels: probe,
}));
const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@example.test",
  isDeploymentOwner: true,
};
const baseUrl = "http://127.0.0.1:8000/v1";
const savedHeaders = { "x-subscription": "fake-saved-secret" };
function setup() {
  const credential = {
    id: "cred",
    userId: actor.userId,
    provider: "openai-compatible",
    secretId: "secret-1",
  };
  const findCredential = vi.fn().mockResolvedValue(credential);
  const findSecret = vi
    .fn()
    .mockResolvedValue([{ id: "secret-1", ciphertext: "encrypted-fixture" }]);
  const load = vi.fn().mockResolvedValue(
    JSON.stringify({
      kind: "openai_compatible",
      baseUrl,
      apiKey: "fake-key",
      headers: savedHeaders,
    }),
  );
  const deps = {
    prisma: {
      userModelCredential: {
        findFirst: findCredential,
        findMany: vi.fn().mockResolvedValue([credential]),
      },
      userModelPreference: { findFirst: vi.fn().mockResolvedValue(null) },
      secret: { findMany: findSecret },
    },
    secrets: { load },
    env: { userModelCredentialsEnabled: true, mcpAllowPrivateEndpoint: true },
  } as unknown as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  async function call(input: unknown) {
    const result = (
      await handler.handle(
        new Request("http://127.0.0.1/rpc/models/probeOpenAiCompatible", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: input }),
        }),
        { prefix: "/rpc", context: { actor } },
      )
    ).response;
    if (!result) throw new Error("RPC route did not match");
    return result;
  }
  return { call, findCredential, findSecret, load };
}
beforeEach(() => {
  vi.clearAllMocks();
  probe.mockResolvedValue(["fixture"]);
});
describe("saved probe headers", () => {
  it("loads only the actor's personal secret and never returns values", async () => {
    const { call, findCredential, findSecret } = setup();
    const response = await call({ baseUrl });
    expect(response.status).toBe(200);
    expect(findCredential).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: actor.userId, provider: "openai-compatible" } }),
    );
    expect(findSecret).toHaveBeenCalledWith({
      where: { id: { in: ["secret-1"] }, userId: actor.userId, spaceId: null },
      select: { id: true, ciphertext: true },
    });
    expect(probe).toHaveBeenCalledWith(
      { baseUrl, apiKey: "fake-key", headers: savedHeaders },
      undefined,
      undefined,
      { allowPrivate: true, catalogProbe: false },
    );
    expect(await response.text()).not.toContain("fake-saved-secret");
  });
  it("does not forward saved authentication to a different endpoint", async () => {
    const { call } = setup();
    const changed = "http://127.0.0.1:8001/v1";
    expect((await call({ baseUrl: changed })).status).toBe(200);
    expect(probe).toHaveBeenCalledWith(
      { baseUrl: changed, apiKey: undefined, headers: undefined },
      undefined,
      undefined,
      { allowPrivate: true, catalogProbe: false },
    );
  });
  it("preserves explicit clearing and accepts replacement headers", async () => {
    const { call } = setup();
    expect((await call({ baseUrl, headers: {} })).status).toBe(200);
    expect(probe).toHaveBeenLastCalledWith(
      { baseUrl, apiKey: "fake-key", headers: {} },
      undefined,
      undefined,
      { allowPrivate: true, catalogProbe: false },
    );
    expect(
      (await call({ baseUrl, headers: { "x-route": "test" }, apiKey: "fake-new-key" })).status,
    ).toBe(200);
    expect(probe).toHaveBeenLastCalledWith(
      { baseUrl, apiKey: "fake-new-key", headers: { "x-route": "test" } },
      undefined,
      undefined,
      { allowPrivate: true, catalogProbe: false },
    );
  });
  it("can probe with explicit credentials when saved ciphertext is unreadable", async () => {
    const { call, load } = setup();
    load.mockRejectedValue(new Error("fixture unreadable"));
    expect((await call({ baseUrl, apiKey: "fake-replacement" })).status).toBe(200);
    expect(probe).toHaveBeenLastCalledWith(
      { baseUrl, apiKey: "fake-replacement", headers: undefined },
      undefined,
      undefined,
      { allowPrivate: true, catalogProbe: false },
    );
  });
  it("rejects reserved header names before loading secrets or probing", async () => {
    const { call, findSecret } = setup();
    const response = await call({ baseUrl, headers: { Authorization: "fake-forbidden-secret" } });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("fake-forbidden-secret");
    expect(findSecret).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });
});
