import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogAccess,
  installAuditEventStore,
  listAuditEvents,
  recordAuditEvent,
} from "./account/audit-events.js";
import {
  installSecurityEventStore,
  pruneSecurityEvents,
  recordSecurityEvent,
  withSecurityRequest,
} from "./account/security-events.js";
import { createDb } from "./database/client.js";
import { asSystem } from "./database/row-security.js";

const databaseUrl = process.env.TASKILO_SECURITY_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_vault_")
  )
    throw new Error("Security acceptance requires a disposable local taskilo_vault_* database");
}
describe.skipIf(!databaseUrl)("security and audit PostgreSQL acceptance", () => {
  const db = databaseUrl
    ? createDb(databaseUrl, { applicationName: "taskilo-security-acceptance" })
    : null;
  const prefix = `security-${randomUUID()}`;
  const userId = `${prefix}-user`,
    organizationId = `${prefix}-org`,
    otherOrg = `${prefix}-other-org`,
    spaceId = `${prefix}-space`,
    foreignSpace = `${prefix}-foreign-space`;
  beforeAll(async () => {
    const p = asSystem(db!.prisma, "security audit acceptance fixture");
    await p.user.create({
      data: { id: userId, email: `${prefix}@example.test`, name: "Acceptance" },
    });
    await p.organization.createMany({
      data: [organizationId, otherOrg].map((id) => ({
        id,
        slug: id,
        name: "Acceptance",
        createdAt: new Date(),
      })),
    });
    await p.space.createMany({
      data: [
        { id: spaceId, organizationId, name: "Acceptance" },
        { id: foreignSpace, organizationId: otherOrg, name: "Other" },
      ],
    });
    await p.member.create({
      data: {
        id: `${prefix}-member`,
        userId,
        organizationId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    installAuditEventStore(p);
    installSecurityEventStore(p);
  });
  afterAll(async () => {
    installAuditEventStore(undefined);
    installSecurityEventStore(undefined);
    if (!db) return;
    try {
      await db.prisma.auditEvent.deleteMany({
        where: { organizationId: { in: [organizationId, otherOrg] } },
      });
      await db.prisma.securityEvent.deleteMany({ where: { userId } });
      await db.prisma.organization.deleteMany({
        where: { id: { in: [organizationId, otherOrg] } },
      });
      await db.prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  it("persists redacted security events and copies the organization attribution", async () => {
    await withSecurityRequest({ ip: "203.0.113.1", userAgent: "Acceptance" }, () =>
      recordSecurityEvent({
        type: "credential.revealed",
        userId,
        spaceId,
        metadata: {
          kind: "vault",
          password: "never-store-this",
          message: "private-message",
          nested: undefined,
        },
      }),
    );
    const p = asSystem(db!.prisma, "security audit acceptance fixture");
    const events = await p.securityEvent.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    expect(events).toEqual([
      expect.objectContaining({
        type: "credential.revealed",
        ip: "203.0.113.1",
        metadata: { kind: "vault" },
      }),
    ]);
    const audit = await listAuditEvents(p, organizationId, { limit: 10 });
    expect(audit.events).toEqual([
      expect.objectContaining({
        action: "credential.revealed",
        spaceId,
        actorId: userId,
        metadata: { kind: "vault" },
      }),
    ]);
    expect(JSON.stringify([events, audit])).not.toContain("never-store-this");
    expect(JSON.stringify([events, audit])).not.toContain("private-message");
  });
  it("confines foreign organizations, member reads and cursor pagination", async () => {
    const p = asSystem(db!.prisma, "security audit acceptance fixture");
    expect(await auditLogAccess(p, { userId, spaceId })).toEqual({ organizationId, actorId: null });
    expect(await auditLogAccess(p, { userId, spaceId: foreignSpace })).toBeNull();
    await p.member.update({ where: { id: `${prefix}-member` }, data: { role: "member" } });
    expect(await auditLogAccess(p, { userId, spaceId })).toEqual({
      organizationId,
      actorId: userId,
    });
    await p.member.update({ where: { id: `${prefix}-member` }, data: { role: "admin" } });
    expect(await auditLogAccess(p, { userId, spaceId })).toEqual({ organizationId, actorId: null });
    await recordAuditEvent({
      action: "space.changed",
      actor: { type: "user", id: userId },
      organizationId: otherOrg,
    });
    const foreign = await listAuditEvents(p, otherOrg, { limit: 1 });
    expect(
      await listAuditEvents(p, organizationId, { cursor: foreign.events[0]!.id, limit: 1 }),
    ).toEqual({ events: [], nextCursor: null });
    const first = await listAuditEvents(p, organizationId, { limit: 1 });
    const next = await listAuditEvents(p, organizationId, {
      cursor: first.events[0]!.id,
      limit: 1,
    });
    expect(next.events).toEqual([]);
  });
  it("refuses updates to either event table and preserves records after a Space is deleted", async () => {
    const p = asSystem(db!.prisma, "security audit acceptance fixture");
    const security = await p.securityEvent.findFirstOrThrow({ where: { userId } });
    const audit = await p.auditEvent.findFirstOrThrow({ where: { organizationId } });
    await expect(
      p.securityEvent.update({ where: { id: security.id }, data: { type: "auth.sign_in" } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      p.auditEvent.update({ where: { id: audit.id }, data: { action: "rewritten" } }),
    ).rejects.toThrow(/append-only/);
    await p.space.delete({ where: { id: spaceId } });
    expect(await p.auditEvent.findUnique({ where: { id: audit.id } })).toMatchObject({
      spaceId,
      spaceName: "Acceptance",
    });
  });
  it("allows retention deletion without rewriting history", async () => {
    const p = asSystem(db!.prisma, "security audit acceptance fixture");
    // Dates precede all current events, so this acceptance only prunes its own old fixture.
    const old = await p.securityEvent.create({
      data: { type: "auth.sign_in", userId, createdAt: new Date("2000-01-01T00:00:00Z") },
    });
    expect(await pruneSecurityEvents(p, 30, new Date("2000-03-01T00:00:00Z"))).toBe(1);
    expect(await p.securityEvent.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await p.securityEvent.count({ where: { userId } })).toBe(1);
  });
});
