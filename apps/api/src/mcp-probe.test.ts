import type { OAuthMaterial } from "@rakazo/adapters";
import { deferred } from "@rakazo/core/test-async";
import { currentDbContext } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginMcpServerProbe } from "./mcp-probe.js";

const actor = { spaceId: "space", userId: "owner" };
function fixture(transport = "streamable_http", material?: OAuthMaterial) {
  const row = {
    ...actor,
    id: "server",
    enabled: true,
    revision: 3,
    transport,
    secretId: material ? "secret" : null,
    healthStatus: "unknown",
    healthMessage: null,
    healthToolCount: null,
    healthCheckedAt: null,
  };
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const findFirst = vi.fn(async () => row);
  const probe = vi.fn(async () => {
    expect(currentDbContext()).toEqual({ kind: "tenant", ...actor });
    return { status: "ok" as const, toolCount: 1 };
  });
  const load = vi.fn(async () => JSON.stringify(material));
  const deps = {
    prisma: {
      mcpServer: { updateMany, findFirst },
      secret: {
        findFirst: vi.fn(async () =>
          material ? { id: "secret", ciphertext: "encrypted-ref" } : null,
        ),
      },
    },
    secrets: { load },
    mcp: { probe },
  };
  const oauth = {
    status: "none" as const,
    credential: Boolean(material),
    clientId: null as string | null,
    hasBearerToken: Boolean(material?.secret),
  };
  return { row, deps, probe, load, oauth, updateMany, findFirst };
}
afterEach(() => vi.restoreAllMocks());

describe("automatic MCP probes", () => {
  it.each(["disabled", "unavailable", "foreign"])(
    "skips %s servers without credential access",
    async (scenario) => {
      const f = fixture();
      if (scenario === "disabled") f.row.enabled = false;
      const deps = scenario === "unavailable" ? { ...f.deps, mcp: undefined } : f.deps;
      const owner = scenario === "foreign" ? { ...actor, userId: "stranger" } : actor;
      expect(await beginMcpServerProbe(deps as never, f.row as never, owner, f.oauth)).toBe(f.row);
      expect(f.load).not.toHaveBeenCalled();
      expect(f.probe).not.toHaveBeenCalled();
      expect(f.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(["stdio", "streamable_http"])(
    "starts %s checks in the saved owner's tenant context",
    async (transport) => {
      const f = fixture(transport);
      const result = await beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth);
      expect(result.healthStatus).toBe(transport === "stdio" ? "installing" : "unknown");
      await vi.waitFor(() => expect(f.probe).toHaveBeenCalledWith(f.row, actor));
      expect(f.findFirst).toHaveBeenCalledWith({
        where: { id: f.row.id, ...actor, revision: 3, enabled: true },
      });
      if (transport === "stdio")
        expect(f.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: f.row.id, revision: 3 },
            data: expect.objectContaining({ healthStatus: "installing" }),
          }),
        );
    },
  );

  it.each([
    { env: { AUTH: "{{oauth.access_token}}" } },
    { files: { CONFIG: '{"token":"{{oauth.refresh_token}}"}' } },
    { oauthClient: { client_id: "configured-client" } },
  ])("waits for user authorization without launching a server: %j", async (material) => {
    const f = fixture("stdio", material);
    f.oauth.clientId = material.oauthClient?.client_id ?? null;
    const result = await beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth);
    expect(result.healthStatus).toBe("unknown");
    expect(result.healthMessage).toBe("Connect this server's account to check it.");
    expect(f.probe).not.toHaveBeenCalled();
  });

  it("allows a configured client with independent static authentication", async () => {
    const f = fixture("streamable_http", {
      oauthClient: { client_id: "client" },
      headers: { Authorization: "synthetic-static" },
    });
    f.oauth.clientId = "client";
    await beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth);
    await vi.waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  });

  it("does not let a pending check block the save", async () => {
    const f = fixture();
    let release!: () => void;
    const pendingDeferred = deferred<void>();
    release = pendingDeferred.resolve;
    const pending = pendingDeferred.promise;
    f.probe.mockImplementationOnce(async () => {
      await pending;
      return { status: "ok", toolCount: 1 };
    });
    try {
      expect(await beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth)).toBe(
        f.row,
      );
      await vi.waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
    } finally {
      release();
    }
  });

  it("skips a revision removed before the detached check begins", async () => {
    const f = fixture("stdio");
    f.findFirst.mockResolvedValueOnce(null as never);
    await beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth);
    await vi.waitFor(() => expect(f.findFirst).toHaveBeenCalledOnce());
    expect(f.probe).not.toHaveBeenCalled();
  });

  it.each(["credential read", "probe"])(
    "contains %s failures and records a generic result",
    async (failure) => {
      const f = fixture("stdio", {});
      const error = new Error("synthetic-provider-private-secret");
      if (failure === "credential read") f.load.mockRejectedValueOnce(error);
      else f.probe.mockRejectedValueOnce(error);
      const logged = vi.spyOn(getLogger(), "error").mockImplementation(() => {});
      await expect(
        beginMcpServerProbe(f.deps as never, f.row as never, actor, f.oauth),
      ).resolves.toBeTruthy();
      await vi.waitFor(() =>
        expect(f.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              healthStatus: "error",
              healthMessage: "Could not check this MCP server",
            }),
          }),
        ),
      );
      expect(JSON.stringify(logged.mock.calls)).not.toContain(error.message);
      expect(JSON.stringify(f.updateMany.mock.calls)).not.toContain(error.message);
    },
  );
});
