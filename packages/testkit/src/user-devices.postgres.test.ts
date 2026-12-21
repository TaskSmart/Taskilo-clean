import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  hashUserDeviceToken,
  UserDeviceHub,
  UserDeviceRegistry,
  UserDevices,
  userDeviceBearer,
} from "@rakazo/adapters";
import { userDeviceRoutes } from "@rakazo/api/user-devices";
import { USER_DEVICE_ACCOUNT_HEADER, USER_DEVICE_OWNER_SESSION_HEADER } from "@rakazo/contracts";
import {
  asSystem,
  createDb,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PluginMarketplaceFixture } from "./plugin-marketplace-fixture.js";

const url = process.env.TASKILO_DEVICES_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_devices_"))
)
  throw new Error("Device tests require a disposable local taskilo_devices_ database");
describe.skipIf(!url)("native computer registry under restricted PostgreSQL", () => {
  let db: ReturnType<typeof createDb>, p: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [];
  const now = new Date();
  const hubs: UserDeviceHub[] = [];
  beforeAll(() => {
    db = createDb(url!, { encryptContent: false });
    p = asSystem(db.prisma, "native device fixture");
  });
  afterAll(async () => {
    await Promise.all(hubs.map((hub) => hub.close()));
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
      data: { id: userId, name: "Synthetic device owner", email: `${userId}@example.test` },
    });
    await p.session.create({
      data: {
        id: sessionId,
        userId,
        token: randomUUID(),
        expiresAt: new Date(now.getTime() + 3600_000),
      },
    });
    const registry = new UserDeviceRegistry(db.prisma, () => now);
    const session = { userId, sessionId };
    return {
      registry,
      session,
      pair: () => registry.pair(session, { name: "Fixture computer", platform: "darwin" }),
    };
  }
  it("runs with forced row security and a restricted runtime login", async () => {
    const status = await describeRowSecurity(db.prisma);
    expect(status).toMatchObject({ enforced: true });
    const { pair, session } = await fixture();
    await pair();
    const records = await runAsTenant({ userId: session.userId, spaceId: "unrelated-space" }, () =>
      db.prisma.userDevice.findMany(),
    );
    expect(records).toEqual([]);
    const connections = await runAsTenant(
      { userId: session.userId, spaceId: "unrelated-space" },
      () => db.prisma.userDeviceConnection.findMany(),
    );
    expect(connections).toEqual([]);
  });
  it("stores only token hashes, scopes summaries to owners and authenticates exact bearers", async () => {
    const a = await fixture(),
      b = await fixture();
    const device = await a.pair();
    expect(device.token).toMatch(/^[a-f0-9]{64}$/);
    expect(device.userId).toBe(a.session.userId);
    const row = await p.userDevice.findUniqueOrThrow({ where: { id: device.deviceId } });
    expect(row.tokenHash).toBe(hashUserDeviceToken(device.token));
    expect(JSON.stringify(row)).not.toContain(device.token);
    expect(await a.registry.authenticate(`Bearer ${device.token}`)).toMatchObject({
      id: device.deviceId,
      ...a.session,
    });
    for (const header of [
      device.token,
      `bearer ${device.token}`,
      `Bearer ${device.token} `,
      `Bearer ${device.token.toUpperCase()}`,
      `Bearer ${"f".repeat(64)}`,
    ])
      expect(await a.registry.authenticate(header)).toBeNull();
    expect(userDeviceBearer(undefined)).toBeNull();
    expect(await a.registry.list(a.session)).toEqual([
      { id: device.deviceId, name: "Fixture computer", connected: false },
    ]);
    expect(await a.registry.list(b.session)).toEqual([]);
  });
  it("serializes concurrent pair requests at the ten-device limit", async () => {
    const f = await fixture();
    await Promise.all(Array.from({ length: 9 }, f.pair));
    const results = await Promise.allSettled(Array.from({ length: 4 }, f.pair));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results)
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({ code: "device_limit", status: 409 });
    expect(await p.userDevice.count({ where: { userId: f.session.userId, revokedAt: null } })).toBe(
      10,
    );
  });
  it("refuses pairing for expired, missing or another account's session", async () => {
    const a = await fixture(),
      b = await fixture();
    await expect(
      a.registry.pair(
        { ...a.session, sessionId: b.session.sessionId },
        { name: "PC", platform: "linux" },
      ),
    ).rejects.toMatchObject({ status: 401 });
    await p.session.update({ where: { id: a.session.sessionId }, data: { expiresAt: now } });
    await expect(a.pair()).rejects.toMatchObject({ status: 401 });
    await p.session.delete({ where: { id: b.session.sessionId } });
    await expect(b.pair()).rejects.toMatchObject({ status: 401 });
    expect(
      await p.userDevice.count({ where: { userId: { in: [a.session.userId, b.session.userId] } } }),
    ).toBe(0);
  });
  it("reclaims slots from expired sessions and reports only fresh connections", async () => {
    const f = await fixture(),
      device = await f.pair();
    await p.userDeviceConnection.create({
      data: {
        deviceId: device.deviceId,
        connectionId: randomUUID(),
        address: "http://127.0.0.1:1",
        heartbeatAt: now,
      },
    });
    expect((await f.registry.list(f.session))[0]?.connected).toBe(true);
    await p.userDeviceConnection.update({
      where: { deviceId: device.deviceId },
      data: { heartbeatAt: new Date(now.getTime() - 75_000) },
    });
    expect((await f.registry.list(f.session))[0]?.connected).toBe(false);
    await p.session.update({ where: { id: f.session.sessionId }, data: { expiresAt: now } });
    const replacement = randomUUID();
    await p.session.create({
      data: {
        id: replacement,
        userId: f.session.userId,
        token: randomUUID(),
        expiresAt: new Date(now.getTime() + 3600_000),
      },
    });
    await f.registry.pair(
      { ...f.session, sessionId: replacement },
      { name: "Replacement", platform: "linux" },
    );
    expect(await p.userDevice.findUnique({ where: { id: device.deviceId } })).toMatchObject({
      revokedBy: "session",
    });
    expect(await p.userDeviceConnection.count({ where: { deviceId: device.deviceId } })).toBe(0);
  });
  it("revokes only owned devices, drops durable connections and notifies once", async () => {
    const a = await fixture(),
      b = await fixture(),
      device = await a.pair();
    const listener = vi.fn();
    a.registry.onRevoked(listener);
    await p.userDeviceConnection.create({
      data: {
        deviceId: device.deviceId,
        connectionId: randomUUID(),
        address: "http://127.0.0.1:1",
      },
    });
    expect(await a.registry.revoke(b.session.userId, device.deviceId, "owner")).toBe(false);
    const authenticated = await a.registry.authenticate(`Bearer ${device.token}`);
    expect(authenticated).not.toBeNull();
    expect(await a.registry.revoke(a.session.userId, device.deviceId, "owner")).toBe(true);
    expect(await a.registry.revoke(a.session.userId, device.deviceId, "owner")).toBe(false);
    expect(listener).toHaveBeenCalledExactlyOnceWith(device.deviceId, "owner");
    expect(await a.registry.authenticate(`Bearer ${device.token}`)).toBeNull();
    expect(await a.registry.isAuthorized(authenticated!)).toBe(false);
    expect(await p.userDeviceConnection.count({ where: { deviceId: device.deviceId } })).toBe(0);
  });
  it("sign-out ends only its bound devices and never revives revoked credentials", async () => {
    const f = await fixture(),
      first = await f.pair(),
      secondId = randomUUID();
    await p.session.create({
      data: {
        id: secondId,
        userId: f.session.userId,
        token: randomUUID(),
        expiresAt: new Date(now.getTime() + 3600_000),
      },
    });
    const second = await f.registry.pair(
      { ...f.session, sessionId: secondId },
      { name: "Second", platform: "win32" },
    );
    await f.registry.endSession(f.session);
    expect(await f.registry.authenticate(`Bearer ${first.token}`)).toBeNull();
    expect(await f.registry.authenticate(`Bearer ${second.token}`)).not.toBeNull();
    await f.registry.endSession(f.session, secondId);
    expect(await f.registry.authenticate(`Bearer ${first.token}`)).toBeNull();
  });
  it("password session replacement preserves a live pairing and existing descriptors", async () => {
    const f = await fixture(),
      device = await f.pair();
    const authenticated = await f.registry.authenticate(`Bearer ${device.token}`),
      next = randomUUID();
    await p.session.create({
      data: {
        id: next,
        userId: f.session.userId,
        token: randomUUID(),
        expiresAt: new Date(now.getTime() + 3600_000),
      },
    });
    await p.session.delete({ where: { id: f.session.sessionId } });
    await f.registry.endSession(f.session, next);
    expect(await f.registry.authenticate(`Bearer ${device.token}`)).toMatchObject({
      sessionId: next,
    });
    expect(await f.registry.isAuthorized(authenticated!)).toBe(true);
    await f.registry.endSession({ ...f.session, sessionId: next });
    expect(await f.registry.isAuthorized(authenticated!)).toBe(false);
  });
  it("cannot replace a session with another owner's sign-in", async () => {
    const a = await fixture(),
      b = await fixture(),
      device = await a.pair();
    await a.registry.endSession(a.session, b.session.sessionId);
    expect(await a.registry.authenticate(`Bearer ${device.token}`)).toBeNull();
  });
  it("detects expiry and deletion even when the auth callback was missed", async () => {
    const f = await fixture(),
      device = await f.pair();
    const authenticated = await f.registry.authenticate(`Bearer ${device.token}`);
    await p.session.delete({ where: { id: f.session.sessionId } });
    expect(await f.registry.isAuthorized(authenticated!)).toBe(false);
    expect(await f.registry.authenticate(`Bearer ${device.token}`)).toBeNull();
    expect(await p.userDevice.findUnique({ where: { id: device.deviceId } })).toMatchObject({
      revokedBy: "session",
    });
  });
  it("account revocation stops all sign-ins and isolates throwing listeners", async () => {
    const f = await fixture(),
      device = await f.pair(),
      listener = vi.fn();
    f.registry.onRevoked(() => {
      throw new Error("socket already closed");
    });
    const unsubscribe = f.registry.onRevoked(listener);
    await f.registry.revokeUser(f.session.userId);
    expect(listener).toHaveBeenCalledExactlyOnceWith(device.deviceId, "account");
    expect(await f.registry.authenticate(`Bearer ${device.token}`)).toBeNull();
    unsubscribe();
  });
  it("pairing racing sign-out cannot leave an authorized credential", async () => {
    const f = await fixture();
    const result = await Promise.allSettled([
      f.pair(),
      p.session
        .delete({ where: { id: f.session.sessionId } })
        .then(() => f.registry.endSession(f.session)),
    ]);
    if (result[0]!.status === "fulfilled")
      expect(await f.registry.authenticate(`Bearer ${result[0]!.value.token}`)).toBeNull();
    expect(await p.userDevice.count({ where: { userId: f.session.userId, revokedAt: null } })).toBe(
      0,
    );
  });
  function routes(f: Awaited<ReturnType<typeof fixture>>, extra: object = {}) {
    const hub = new UserDeviceHub({ prisma: db.prisma, address: "http://127.0.0.1:3100" });
    hubs.push(hub);
    const forwardSecret = randomUUID();
    return userDeviceRoutes({
      prisma: db.prisma,
      hub,
      forwardSecret,
      pairingSecret: randomUUID(),
      devices: new UserDevices({ prisma: db.prisma, hub, forwardSecret }),
      trustedOrigin: (origin) => origin === "https://app.example.test",
      session: async (request) =>
        request.headers.get("x-test-session") === "none" ? null : f.session,
      ...extra,
    });
  }
  const input = { name: "API fixture", platform: "linux" };
  const post = (body: unknown, headers: Record<string, string> = {}) => ({
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  it("serves bounded, no-store pair/list/remove routes with owner isolation", async () => {
    const a = await fixture(),
      b = await fixture(),
      app = routes(a);
    const response = await app.request("https://app.example.test/api/devices/pair", post(input));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const device = await response.json();
    const list = await app.request("https://app.example.test/api/devices");
    expect(await list.json()).toEqual({
      devices: [{ id: device.deviceId, name: input.name, connected: false }],
    });
    expect(
      (
        await routes(b).request(`https://app.example.test/api/devices/${device.deviceId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`https://app.example.test/api/devices/${device.deviceId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
  });
  it("rejects stale browser account/session assertions before listing or mutating", async () => {
    const a = await fixture(),
      b = await fixture();
    const own = await a.pair(),
      other = await b.pair();
    const base = "https://app.example.test/api/devices";
    const old = {
      [USER_DEVICE_ACCOUNT_HEADER]: a.session.userId,
      [USER_DEVICE_OWNER_SESSION_HEADER]: a.session.sessionId,
    };
    expect((await routes(a).request(base, { headers: old })).status).toBe(200);
    const changed = routes(b);
    for (const request of [
      { path: base, init: { headers: old } },
      { path: `${base}/${other.deviceId}`, init: { method: "DELETE", headers: old } },
      { path: `${base}/pair`, init: post(input, old) },
      {
        path: `${base}/self/session`,
        init: { method: "POST", headers: { ...old, authorization: `Bearer ${other.token}` } },
      },
    ])
      expect((await changed.request(request.path, request.init)).status).toBe(403);
    expect(await b.registry.authenticate(`Bearer ${other.token}`)).not.toBeNull();
    expect(await a.registry.authenticate(`Bearer ${own.token}`)).not.toBeNull();
    expect(await b.registry.list(b.session)).toHaveLength(1);
    const incomplete: Record<string, string>[] = [
      { [USER_DEVICE_ACCOUNT_HEADER]: b.session.userId },
      { [USER_DEVICE_OWNER_SESSION_HEADER]: b.session.sessionId },
      {
        [USER_DEVICE_ACCOUNT_HEADER]: b.session.userId,
        [USER_DEVICE_OWNER_SESSION_HEADER]: "old_session",
      },
    ];
    for (const headers of incomplete)
      expect((await changed.request(base, { headers })).status).toBe(403);
  });
  it("rejects cross-site, unauthenticated, malformed, oversized and cleartext pairing", async () => {
    const f = await fixture(),
      app = routes(f),
      target = "https://app.example.test/api/devices/pair";
    expect(
      (await app.request(target, post(input, { origin: "https://evil.example.test" }))).status,
    ).toBe(403);
    expect(
      (await app.request(target, post(input, { "sec-fetch-site": "cross-site" }))).status,
    ).toBe(403);
    expect((await app.request(target, post(input, { "x-test-session": "none" }))).status).toBe(401);
    expect((await app.request(target, post(input, { "content-type": "text/plain" }))).status).toBe(
      400,
    );
    expect((await app.request(target, post({ ...input, name: "x".repeat(5000) }))).status).toBe(
      413,
    );
    expect((await app.request(target, { ...post(input), body: "{" })).status).toBe(400);
    expect((await app.request(target, post({ ...input, name: "" }))).status).toBe(400);
    expect(
      (await routes(f, { publicOrigin: "http://remote.example.test" }).request(target, post(input)))
        .status,
    ).toBe(403);
    expect(await p.userDevice.count({ where: { userId: f.session.userId } })).toBe(0);
  });
  it("permits configured web origins and leaves unrelated routes outside its guard", async () => {
    const f = await fixture(),
      app = routes(f, { trustedOrigin: (origin: string) => origin === "https://web.example.test" });
    app.get("/public", (c) => c.text("public"));
    expect(
      (
        await app.request(
          "https://app.example.test/api/devices/pair",
          post(input, { origin: "https://web.example.test" }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await app.request("http://remote.example.test/public", {
          headers: { origin: "https://evil.example.test" },
        })
      ).status,
    ).toBe(200);
  });
  it("requires a matching live account and sign-in when tying an existing credential", async () => {
    const a = await fixture(),
      b = await fixture(),
      device = await a.pair();
    const target = "https://app.example.test/api/devices/self/session",
      request = { method: "POST", headers: { authorization: `Bearer ${device.token}` } };
    expect((await routes(a).request(target, request)).status).toBe(204);
    expect((await routes(b).request(target, request)).status).toBe(403);
    const next = randomUUID();
    await p.session.create({
      data: {
        id: next,
        userId: a.session.userId,
        token: randomUUID(),
        expiresAt: new Date(now.getTime() + 3600_000),
      },
    });
    expect(
      (
        await routes(a, { session: async () => ({ ...a.session, sessionId: next }) }).request(
          target,
          request,
        )
      ).status,
    ).toBe(409);
  });
  it("self removal uses the device bearer rather than the current browser account", async () => {
    const a = await fixture(),
      b = await fixture(),
      device = await a.pair();
    const response = await routes(b).request("https://app.example.test/api/devices/self", {
      method: "DELETE",
      headers: { authorization: `Bearer ${device.token}` },
    });
    expect(response.status).toBe(204);
    expect(await a.registry.authenticate(`Bearer ${device.token}`)).toBeNull();
    expect(
      (await routes(b).request("https://app.example.test/api/devices/self", { method: "DELETE" }))
        .status,
    ).toBe(401);
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  it("wires authenticated pairing, password replacement and sign-out through the actual API", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "taskilo-device-api-"));
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const fixture = new PluginMarketplaceFixture(async () => {
      throw new Error("Live network disabled");
    });
    const { createApp } = await import("@rakazo/api/app");
    let handles: Awaited<ReturnType<typeof createApp>> | undefined, userId: string | undefined;
    const headers = { origin: "http://127.0.0.1:5173", "content-type": "application/json" };
    try {
      handles = await createApp({
        databaseUrl: url,
        dataDir,
        sandboxProvider: "fake",
        agentRuntime: "scripted",
        wakeupDriver: "memory",
        defaultProvider: "scripted",
        defaultModel: "scripted",
        apiUrl: "http://127.0.0.1:3100",
        authUrl: "http://127.0.0.1:5173",
        webOrigin: "http://127.0.0.1:5173",
        pluginRepoFetcher: fixture.repo,
        pluginMarketplaceRead: fixture.index,
      });
      const signup = await handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: `device-api-${randomUUID()}@example.test`,
          name: "Device API fixture",
          password: "password12",
        }),
      });
      expect(signup.status).toBe(200);
      const cookieFrom = (response: Response) =>
        `better-auth.session_token=${response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1]}`;
      let cookie = cookieFrom(signup);
      const meResponse = await handles.app.request("/rpc/me", {
        method: "POST",
        headers: { ...headers, cookie },
        body: JSON.stringify({ json: {} }),
      });
      expect(meResponse.status).toBe(200);
      const me = (await meResponse.json()).json;
      userId = me.userId;
      users.push(userId!);
      await p.user.update({ where: { id: userId }, data: { emailVerified: true } });
      const paired = await handles.app.request("/api/devices/pair", {
        method: "POST",
        headers: { ...headers, cookie },
        body: JSON.stringify(input),
      });
      expect(paired.status).toBe(201);
      const device = await paired.json();
      const before = await p.userDevice.findUniqueOrThrow({ where: { id: device.deviceId } });
      const changed = await handles.app.request("/api/auth/change-password", {
        method: "POST",
        headers: { ...headers, cookie },
        body: JSON.stringify({
          currentPassword: "password12",
          newPassword: "changed-password12",
          revokeOtherSessions: true,
        }),
      });
      expect(changed.status).toBe(200);
      cookie = cookieFrom(changed);
      const after = await p.userDevice.findUniqueOrThrow({ where: { id: device.deviceId } });
      expect(after.sessionId).not.toBe(before.sessionId);
      expect(after.revokedAt).toBeNull();
      const verifier = new UserDeviceRegistry(handles.prisma, () => new Date());
      expect(await verifier.authenticate(`Bearer ${device.token}`)).not.toBeNull();
      const signedOut = await handles.app.request("/api/auth/sign-out", {
        method: "POST",
        headers: { ...headers, cookie },
        body: "{}",
      });
      expect(signedOut.status).toBe(200);
      expect(await verifier.authenticate(`Bearer ${device.token}`)).toBeNull();
      expect(
        await p.userDevice.findUniqueOrThrow({ where: { id: device.deviceId } }),
      ).toMatchObject({ revokedAt: expect.any(Date), revokedBy: "session" });
      expect((await handles.app.request("/api/devices", { headers: { cookie } })).status).toBe(401);
    } finally {
      if (userId) {
        const memberships = await p.spaceMember.findMany({
          where: { userId },
          select: { space: { select: { organizationId: true } } },
        });
        await p.organization.deleteMany({
          where: { id: { in: memberships.map((member) => member.space.organizationId) } },
        });
      }
      await handles?.stop();
      vi.unstubAllEnvs();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
