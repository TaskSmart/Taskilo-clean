import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type * as Database from "@rakazo/db";
import { Prisma, readAccountExport } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountAccountExportRoute } from "./account/account-export.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Database>()),
  readAccountExport: vi.fn(),
}));

const actor: Actor = {
  userId: "exporter",
  spaceId: "joined-space",
  email: "exporter@example.test",
  isDeploymentOwner: false,
};
beforeEach(() => vi.clearAllMocks());

function route() {
  const app = new Hono();
  const consumeAccountExportToken = vi.fn(async () => actor.userId);
  const prisma = {} as Database.PrismaClient;
  const get = vi.fn();
  const exportHome = vi.fn();
  mountAccountExportRoute(app, {
    prisma,
    auth: { consumeAccountExportToken },
    artifacts: { get },
    home: { exportHome },
  });
  return { app, prisma, consumeAccountExportToken, get, exportHome };
}

describe("account export download", () => {
  it("downloads the confirmed token owner's archive with private download headers", async () => {
    vi.mocked(readAccountExport).mockResolvedValue({
      userId: actor.userId,
      user: { name: "Exporter", email: actor.email, timezone: null },
      spaces: [],
    });
    const f = route();
    const response = await f.app.request("/api/account/export?token=one-use-token");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="taskilo-export-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await response.arrayBuffer()).slice(0, 2)).toEqual(
      new Uint8Array([0x50, 0x4b]),
    );
    expect(readAccountExport).toHaveBeenCalledWith(f.prisma, actor.userId);
    expect(f.consumeAccountExportToken).toHaveBeenCalledWith("one-use-token");
    expect(f.get).not.toHaveBeenCalled();
    expect(f.exportHome).not.toHaveBeenCalled();
  });

  it("expires a consumed link if its account was deleted before the download", async () => {
    vi.mocked(readAccountExport).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("gone", { code: "P2025", clientVersion: "test" }),
    );
    const f = route();
    const response = await f.app.request("/api/account/export?token=deleted-account");
    expect(response.status).toBe(410);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Export link expired");
  });
});

describe("export.accountToken authorization", () => {
  function client(confirmed: boolean, context: { actor: Actor | null; sessionId?: string }) {
    const hasRecentIdentityConfirmation = vi.fn(async () => confirmed);
    const issueAccountExportToken = vi.fn(async () => "new-single-use-token");
    const deps = {
      prisma: {},
      auth: { hasRecentIdentityConfirmation, issueAccountExportToken },
      env: {},
      dataDir: "/tmp/taskilo-export-test",
    } as unknown as RouterDeps;
    return {
      client: createRouterClient(createRouter(deps), { context }),
      hasRecentIdentityConfirmation,
      issueAccountExportToken,
    };
  }

  it.each([
    [false, { actor, sessionId: "current-session" }],
    [true, { actor }],
    [true, { actor: null, sessionId: "current-session" }],
  ])("refuses unconfirmed, sessionless, and signed-out callers", async (confirmed, context) => {
    const f = client(confirmed, context);
    await expect(f.client.export.accountToken()).rejects.toThrow();
    expect(f.issueAccountExportToken).not.toHaveBeenCalled();
  });

  it("issues a link only for the caller whose current session was confirmed", async () => {
    const f = client(true, { actor, sessionId: "current-session" });
    await expect(f.client.export.accountToken()).resolves.toEqual({
      token: "new-single-use-token",
    });
    expect(f.hasRecentIdentityConfirmation).toHaveBeenCalledWith({
      sessionId: "current-session",
      userId: actor.userId,
    });
    expect(f.issueAccountExportToken).toHaveBeenCalledWith(actor.userId);
  });
});
