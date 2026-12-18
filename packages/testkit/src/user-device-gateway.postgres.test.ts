import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import {
  createUserDeviceToken,
  hashUserDeviceToken,
  USER_DEVICE_FORWARD_PATH,
  USER_DEVICE_MAX_MESSAGE_BYTES,
  UserDeviceHub,
  UserDevices,
  userDeviceForwardSecret,
} from "@rakazo/adapters";
import { startUserDeviceClient } from "@rakazo/adapters/user-device-client";
import { userDeviceGatewayRoutes } from "@rakazo/api/user-device-gateway";
import { asSystem, createDb } from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

const url = process.env.TASKILO_DEVICES_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_devices_"))
)
  throw new Error("Gateway tests require a disposable local taskilo_devices_ database");
const request = { method: "environment", spaceId: "space", botId: "bot", runId: "run" } as const;
const secret = userDeviceForwardSecret("synthetic gateway key");
async function collect(values: AsyncIterable<unknown>) {
  const result = [];
  for await (const value of values) result.push(value);
  return result;
}
describe.skipIf(!url)("paired computer gateway under restricted PostgreSQL", () => {
  let db: ReturnType<typeof createDb>, p: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [],
    cleanups: Array<() => void | Promise<void>> = [];
  beforeAll(() => {
    db = createDb(url!, { encryptContent: false });
    p = asSystem(db.prisma, "gateway fixture");
  });
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    if (!db) return;
    await p.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });
  async function fixture() {
    const userId = randomUUID(),
      sessionId = randomUUID();
    users.push(userId);
    await p.user.create({
      data: { id: userId, name: "Fixture owner", email: `${userId}@example.test` },
    });
    await p.session.create({
      data: { id: sessionId, userId, token: randomUUID(), expiresAt: new Date("2030-01-01") },
    });
    const token = createUserDeviceToken();
    const device = await p.userDevice.create({
      data: {
        userId,
        sessionId,
        name: "Fixture computer",
        platform: "darwin",
        tokenHash: hashUserDeviceToken(token),
      },
    });
    return { userId, pair: { deviceId: device.id, token } };
  }
  async function host(pingIntervalMs?: number) {
    let hub!: UserDeviceHub;
    const app = userDeviceGatewayRoutes({
      get hub() {
        return hub;
      },
      forwardSecret: secret,
    });
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }) as Server;
    if (!server.listening) await once(server, "listening");
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    hub = new UserDeviceHub({ prisma: db.prisma, address: origin, pingIntervalMs });
    const gateway = new UserDevices({ prisma: db.prisma, hub, forwardSecret: secret });
    server.on("upgrade", hub.handleUpgrade);
    cleanups.push(async () => {
      await hub.close();
      server.closeAllConnections();
      const closed = once(server, "close");
      server.close();
      await closed;
    });
    return { app, origin, gateway };
  }
  async function client(
    f: Awaited<ReturnType<typeof fixture>>,
    origin: string,
    onRevoked = vi.fn(),
  ) {
    const root = await mkdtemp(join(tmpdir(), "gateway-fixture-"));
    const value = startUserDeviceClient({
      serverUrl: origin,
      token: f.pair.token,
      root,
      authorize: async () => true,
      onRevoked,
    });
    cleanups.push(async () => {
      value.close();
      await rm(root, { recursive: true, force: true });
    });
    return value;
  }
  async function connected(gateway: UserDevices, userId: string) {
    await vi.waitFor(async () => expect(await gateway.connected(userId)).not.toBeNull());
  }
  async function rejectedSocket(
    origin: string,
    token: string,
    suffix = "",
    headers: Record<string, string> = {},
  ) {
    const ws = new WebSocket(`${origin.replace("http", "ws")}/api/devices/connect${suffix}`, {
      headers: { authorization: `Bearer ${token}`, ...headers },
    });
    ws.on("error", () => undefined);
    try {
      const [, response] = await once(ws, "unexpected-response");
      response.resume();
      return response.statusCode;
    } finally {
      ws.terminate();
    }
  }
  it("authenticates only the exact native socket endpoint and rejects browser/cookie upgrades", async () => {
    const f = await fixture(),
      h = await host();
    expect(await rejectedSocket(h.origin, "f".repeat(64))).toBe(401);
    expect(await rejectedSocket(h.origin, f.pair.token, "?query=1")).toBe(404);
    expect(await rejectedSocket(h.origin, f.pair.token, "", { origin: h.origin })).toBe(403);
    expect(await rejectedSocket(h.origin, f.pair.token, "", { cookie: "session=synthetic" })).toBe(
      403,
    );
    expect(await h.gateway.connected(f.userId)).toBeNull();
  });
  it("forwards across actual HTTP with a purpose-specific bearer and keeps device ownership", async () => {
    const f = await fixture(),
      other = await fixture(),
      h = await host();
    await client(f, h.origin);
    await connected(h.gateway, f.userId);
    const forwardFetch = vi.fn(fetch),
      worker = new UserDevices({ prisma: db.prisma, forwardSecret: secret, fetch: forwardFetch }),
      signal = new AbortController().signal;
    expect(await collect(worker.request(f.userId, request, signal, f.pair.deviceId))).toEqual([
      expect.objectContaining({
        platform: process.platform,
        home: expect.any(String),
        shell: expect.any(String),
      }),
    ]);
    expect(forwardFetch).toHaveBeenCalledTimes(1);
    expect(String(forwardFetch.mock.calls[0]![0])).toBe(h.origin + USER_DEVICE_FORWARD_PATH);
    expect(forwardFetch.mock.calls[0]![1]).toMatchObject({
      redirect: "error",
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(
      JSON.stringify(
        await p.userDeviceConnection.findMany({ where: { deviceId: f.pair.deviceId } }),
      ),
    ).not.toContain(f.pair.token);
    await expect(
      collect(worker.request(other.userId, request, signal, f.pair.deviceId)),
    ).rejects.toThrow();
    const wrong = new UserDevices({ prisma: db.prisma, forwardSecret: "f".repeat(64) });
    await expect(
      collect(wrong.request(f.userId, request, signal, f.pair.deviceId)),
    ).rejects.toThrow();
  });
  it("bounds and strictly validates the internal endpoint before dispatch and scopes its middleware", async () => {
    const f = await fixture(),
      h = await host();
    const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
    h.app.get("/unrelated", (c) => c.text("ok"));
    expect((await h.app.request("/unrelated")).status).toBe(200);
    expect(
      (await h.app.request(USER_DEVICE_FORWARD_PATH, { method: "POST", body: "{}" })).status,
    ).toBe(401);
    expect(
      (
        await h.app.request(USER_DEVICE_FORWARD_PATH, {
          method: "POST",
          headers: { ...headers, origin: h.origin },
          body: "{}",
        })
      ).status,
    ).toBe(401);
    expect(
      (await h.app.request(USER_DEVICE_FORWARD_PATH, { method: "POST", headers, body: "{" }))
        .status,
    ).toBe(400);
    expect(
      (
        await h.app.request(USER_DEVICE_FORWARD_PATH, {
          method: "POST",
          headers,
          body: JSON.stringify({
            deviceId: f.pair.deviceId,
            userId: f.userId,
            connectionId: "connection",
            request,
            extra: true,
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await h.app.request(USER_DEVICE_FORWARD_PATH, {
          method: "POST",
          headers: { ...headers, "content-length": String(USER_DEVICE_MAX_MESSAGE_BYTES + 1) },
          body: "{}",
        })
      ).status,
    ).toBe(413);
  });
  it("never dispatches a forwarded request captured before a reconnect", async () => {
    const f = await fixture(),
      first = await host(),
      second = await host();
    const oldClient = await client(f, first.origin);
    await connected(first.gateway, f.userId);
    const old = await p.userDeviceConnection.findUniqueOrThrow({
      where: { deviceId: f.pair.deviceId },
    });
    oldClient.close();
    await client(f, second.origin);
    await vi.waitFor(async () =>
      expect(
        (await p.userDeviceConnection.findUniqueOrThrow({ where: { deviceId: f.pair.deviceId } }))
          .connectionId,
      ).not.toBe(old.connectionId),
    );
    const response = await fetch(first.origin + USER_DEVICE_FORWARD_PATH, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({
        userId: f.userId,
        deviceId: f.pair.deviceId,
        connectionId: old.connectionId,
        request,
      }),
    });
    expect(response.status).toBe(409);
    expect(await second.gateway.connected(f.userId)).not.toBeNull();
  });
  it("stops its native client when a revocation is discovered by the holding process", async () => {
    const f = await fixture(),
      h = await host(50),
      onRevoked = vi.fn();
    await client(f, h.origin, onRevoked);
    await connected(h.gateway, f.userId);
    await p.userDevice.update({
      where: { id: f.pair.deviceId },
      data: { revokedAt: new Date(), revokedBy: "owner" },
    });
    await vi.waitFor(() => expect(onRevoked).toHaveBeenCalledOnce());
    expect(await h.gateway.connected(f.userId)).toBeNull();
  });
});
