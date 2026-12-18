import { createRouterClient } from "@orpc/server";
import { asSystem, createDb } from "@rakazo/db";
import { expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { accessSummary, dashboardHistory, dashboardPresence } from "./dashboard-history.js";

const postgres = it.skipIf(!process.env.VERIFY_DATABASE || !process.env.DATABASE_URL);
postgres(
  "lists sign-ins by exact time without passing through session credentials, private metadata or IP addresses",
  async () => {
    const db = createDb(process.env.DATABASE_URL!);
    const prisma = asSystem(db.prisma);
    const id = crypto.randomUUID();
    const now = new Date("2098-05-26T12:00:00Z");
    const email = `${id}@example.test`;
    try {
      await prisma.user.create({ data: { id, email, name: "Example" } });
      await prisma.securityEvent.createMany({
        data: Array.from({ length: 26 }, (_, i) => ({
          id: id + i,
          userId: id,
          createdAt: now,
          type: "auth.sign_in",
          ip: "192.0.2.33",
          metadata: { via: "/sign-in/email", secret: "should-never-appear" },
          userAgent: "iPhone private-agent",
        })),
      });
      await prisma.session.createMany({
        data: [-1, 1].map((n) => ({
          id: id + n,
          userId: id,
          token: `private-token-${id}${n}`,
          createdAt: now,
          expiresAt: new Date(now.getTime() + n * 600000),
          lastRequestAt: now,
          ipAddress: "2001:db8:abcd::1234",
        })),
      });
      const input = { query: email, view: "logins" as const };
      const other = await dashboardHistory(prisma, { ...input, userId: "another-user" }, now);
      expect(other.rows).toHaveLength(0);
      const first = await dashboardHistory(prisma, { ...input, userId: id }, now);
      expect(first.rows).toHaveLength(25);
      expect(first.rows[0]).toMatchObject({
        event: "auth.sign_in",
        device: "ios",
        network: "192.0.2.0/24",
        method: "password",
        at: now.toISOString(),
      });
      expect(JSON.stringify(first.rows)).not.toContain(id);
      expect(JSON.stringify(first.rows)).not.toContain("private-agent");
      expect(JSON.stringify(first.rows)).not.toContain("should-never-appear");
      const second = await dashboardHistory(prisma, { ...input, cursor: first.nextCursor! }, now);
      expect(second.rows).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      const sessions = await dashboardHistory(prisma, { ...input, view: "sessions" }, now);
      expect(sessions.rows).toHaveLength(1);
      expect(sessions.rows[0]?.network).toBe("2001:db8:abcd::/48");
      expect(JSON.stringify(sessions)).not.toContain("private-token");
      expect((await accessSummary(prisma, now)).recentAccounts).toBeGreaterThan(0);
    } finally {
      await prisma.securityEvent.deleteMany({ where: { userId: id } });
      await prisma.user.deleteMany({ where: { id } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
);

postgres("filters the full sign-in history by platform before selecting a page", async () => {
  const db = createDb(process.env.DATABASE_URL!);
  const prisma = asSystem(db.prisma);
  const userId = crypto.randomUUID();
  const now = new Date("2098-05-26T12:00:00Z");
  try {
    await prisma.user.create({
      data: { id: userId, email: `${userId}@example.test`, name: "Example" },
    });
    const agents = [
      null,
      "Mozilla/5.0 Electron/34",
      ...Array<string>(25).fill("Mozilla/5.0 (Android)"),
    ];
    await prisma.securityEvent.createMany({
      data: agents.map((userAgent, index) => ({
        id: crypto.randomUUID(),
        userId,
        userAgent,
        type: "auth.sign_in",
        createdAt: new Date(now.getTime() - (agents.length - index) * 1000),
      })),
    });
    const input = { view: "logins" as const, userId };
    const desktop = await dashboardHistory(prisma, { ...input, platform: "desktop" }, now);
    expect(desktop.rows.map((row) => row.device)).toEqual(["desktop"]);
    const unknown = await dashboardHistory(prisma, { ...input, platform: "unknown" }, now);
    expect(unknown.rows.map((row) => row.device)).toEqual([null]);
    expect((await dashboardHistory(prisma, { ...input, platform: "web" }, now)).rows).toEqual([]);
  } finally {
    await prisma.securityEvent.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await db.prisma.$disconnect();
    await db.pool.end();
  }
});

postgres("enforces reader roles and revocation on the private RPC surface", async () => {
  const db = createDb(process.env.DATABASE_URL!);
  const prisma = asSystem(db.prisma);
  const owner = crypto.randomUUID();
  const reader = crypto.randomUUID();
  const email = `${reader}@example.test`;
  const adminDashboardEmail = `${owner}@example.test`;
  try {
    await prisma.user.createMany({
      data: [owner, reader].map((id) => ({
        id,
        email: `${id}@example.test`,
        emailVerified: true,
        name: "Example",
      })),
    });
    const router = createRouter({ prisma, env: { adminDashboardEmail } } as unknown as RouterDeps);
    const client = (userId: string, isDeploymentOwner = false, adminDashboardAllowed = true) =>
      createRouterClient(router, {
        context: {
          actor: { userId, spaceId: "example", email: `${userId}@example.test`, isDeploymentOwner },
          adminDashboardAllowed,
        },
      }).adminDashboard;
    const admin = client(owner, true);
    const scoped = client(reader);
    const denied = { code: "FORBIDDEN" };
    await expect(client(owner).history({ view: "logins" })).rejects.toMatchObject(denied);
    await expect(client(owner, true, false).history({ view: "security" })).rejects.toMatchObject(
      denied,
    );
    await expect(admin.history({ view: "audit" })).resolves.toHaveProperty("rows");
    await expect(admin.adoption()).resolves.toHaveProperty("days");
    await expect(admin.spend()).resolves.toHaveProperty("unpriced");
    await expect(admin.revenue()).resolves.toMatchObject({ unavailable: true });
    await admin.addAdministrator({ email, role: "support" });
    await expect(scoped.spend()).rejects.toMatchObject(denied);
    await expect(scoped.profile({ userId: reader })).rejects.toMatchObject(denied);
    await expect(scoped.accountAction({ userId: owner, action: "suspend" })).rejects.toMatchObject(
      denied,
    );
    expect((await scoped.accounts({ query: email })).accounts).toMatchObject([
      { name: "E•••", email: `${email[0]}•••@example.test` },
    ]);
    for (const view of ["organizations", "spaces", "bots"] as const)
      await expect(scoped.inventory({ view })).resolves.toHaveProperty("rows");
    await expect(
      scoped.updateSignupPolicy({ signupsEnabled: false, signupAllowlist: [] }),
    ).rejects.toMatchObject(denied);
    await expect(scoped.overview()).rejects.toMatchObject(denied);
    await expect(scoped.history({ view: "sessions" })).rejects.toMatchObject(denied);
    await admin.addAdministrator({ email, role: "finance" });
    await expect(scoped.accounts({})).rejects.toMatchObject(denied);
    await expect(scoped.finance()).resolves.toHaveProperty("purchases");
    await admin.addAdministrator({ email, role: "operations" });
    await expect(scoped.finance()).rejects.toMatchObject(denied);
    await expect(scoped.operations()).resolves.toHaveProperty("databaseBytes");
    await admin.addAdministrator({ email, role: "admin" });
    await expect(scoped.signupPolicy()).resolves.toHaveProperty("signupsEnabled");
    await expect(scoped.accessSummary()).rejects.toMatchObject(denied);
    await admin.removeAdministrator({ userId: reader });
    await expect(scoped.operations()).rejects.toMatchObject(denied);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [reader, owner] } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  }
});

postgres(
  "scopes a session revocation to its account and protects the deployment owner",
  async () => {
    const db = createDb(process.env.DATABASE_URL!);
    const prisma = asSystem(db.prisma);
    const owner = crypto.randomUUID(),
      userId = crypto.randomUUID(),
      other = crypto.randomUUID();
    const ids = [owner, userId, other];
    try {
      await prisma.user.createMany({
        data: ids.map((id) => ({
          id,
          email: `${id}@example.test`,
          emailVerified: true,
          name: "Example",
        })),
      });
      const router = createRouter({
        prisma,
        env: { adminDashboardEmail: `${owner}@example.test` },
      } as unknown as RouterDeps);
      const admin = createRouterClient(router, {
        context: {
          actor: {
            userId: owner,
            spaceId: "example",
            email: `${owner}@example.test`,
            isDeploymentOwner: true,
          },
          adminDashboardAllowed: true,
        },
      }).adminDashboard;
      await expect(admin.accountAction({ userId, action: "resetPassword" })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      const token = crypto.randomUUID();
      await prisma.session.create({
        data: { userId, id: crypto.randomUUID(), token, expiresAt: new Date(Date.now() + 600000) },
      });
      const profile = await admin.profile({ userId });
      const sessionRef = profile.sessions.rows[0]!.sessionRef!;
      expect(JSON.stringify(profile)).not.toContain(token);
      await expect(admin.accountAction({ userId: owner, action: "suspend" })).rejects.toMatchObject(
        { code: "FORBIDDEN" },
      );
      await expect(
        admin.accountAction({ userId: other, action: "revoke", sessionRef }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await admin.accountAction({ userId, action: "revoke", sessionRef });
      expect(await prisma.session.count({ where: { userId } })).toBe(0);
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
);

postgres(
  "distinguishes foreground activity, unfamiliar clients and successful access after five failures",
  async () => {
    const db = createDb(process.env.DATABASE_URL!);
    const prisma = asSystem(db.prisma);
    const userId = crypto.randomUUID();
    const now = new Date("2097-04-05T12:00:00Z");
    try {
      await prisma.user.create({
        data: { id: userId, email: `${userId}@example.test`, name: "Example" },
      });
      await prisma.session.create({
        data: {
          id: crypto.randomUUID(),
          token: crypto.randomUUID(),
          userId,
          expiresAt: new Date(now.getTime() + 600000),
        },
      });
      const ip = "192.0.2.24";
      await prisma.securityEvent.createMany({
        data: Array.from({ length: 7 }, (_, i) => ({
          userId,
          type: i === 0 || i === 6 ? "auth.sign_in" : "auth.sign_in.failed",
          ip,
          userAgent: i === 0 ? "client1" : "client2",
          createdAt: new Date(now.getTime() - 7000 + i * 1000),
        })),
      });
      const first = await accessSummary(prisma, now);
      expect(first).toMatchObject({ failedSources: 1, newClients: 1, unusual: 1 });
      expect(await dashboardPresence(prisma, now)).toEqual([]);
      await prisma.$executeRaw`UPDATE "session" SET "foregroundAt"=${now} WHERE "userId"=${userId}`;
      expect((await dashboardPresence(prisma, now))[0]?.accounts).toBe(1);
      expect(await dashboardPresence(prisma, new Date(now.getTime() + 76000))).toEqual([]);
    } finally {
      await prisma.securityEvent.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
);
