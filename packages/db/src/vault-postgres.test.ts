import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "./database/client.js";
import { settingsTarget, setVaultOverride } from "./spaces/space-settings.js";

// Opt-in acceptance against a disposable local database. This suite rebuilds only the
// Vault tables to exercise the real additive data migration, never an application DB.
const databaseUrl = process.env.TASKILO_VAULT_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_vault_")
  )
    throw new Error("Vault acceptance requires a disposable local taskilo_vault_* database");
}
describe.skipIf(!databaseUrl)("shared Vault PostgreSQL acceptance", () => {
  const db = databaseUrl
    ? createDb(databaseUrl, { applicationName: "taskilo-vault-acceptance" })
    : null;
  const prefix = `vault-test-${randomUUID()}`;
  const u = `${prefix}-single`,
    multi = `${prefix}-multi`,
    left = `${prefix}-left`;
  const organizationId = `${prefix}-org`,
    s1 = `${prefix}-space-1`,
    s2 = `${prefix}-space-2`;
  const bot1 = `${prefix}-bot-1`,
    bot2 = `${prefix}-bot-2`;
  const scope = { userId: u, spaceId: s1 };
  const now = new Date();
  beforeAll(async () => {
    const prisma = db!.prisma;
    // Refuse to rebuild if another run or user has populated the target tables.
    if ((await prisma.vaultCredential.count()) || (await prisma.spaceSettingOverride.count()))
      throw new Error("Vault acceptance requires empty Vault tables");
    await prisma.user.createMany({
      data: [u, multi, left].map((id) => ({ id, name: "Acceptance", email: `${id}@example.test` })),
    });
    await prisma.organization.create({
      data: { id: organizationId, name: "Acceptance", slug: organizationId, createdAt: now },
    });
    await prisma.member.createMany({
      data: [u, multi, left].map((userId) => ({
        id: `${userId}-member`,
        userId,
        organizationId,
        role: "owner",
        createdAt: now,
      })),
    });
    await prisma.space.createMany({
      data: [s1, s2].map((id) => ({ id, organizationId, name: "Acceptance" })),
    });
    await prisma.spaceMember.createMany({
      data: [
        [u, s1],
        [multi, s1],
        [multi, s2],
      ].map(([userId, spaceId]) => ({
        id: `${userId}-${spaceId}`,
        userId: userId!,
        spaceId: spaceId!,
        organizationId,
        createdAt: now,
      })),
    });
    await prisma.bot.createMany({
      data: [bot1, bot2].map((id) => ({
        id,
        userId: u,
        spaceId: s1,
        name: "Acceptance",
        color: "blue",
      })),
    });
    const oldRows = [
      {
        id: `${prefix}-newest`,
        userId: u,
        spaceId: s1,
        botId: bot1,
        name: "api-key",
        updatedAt: now,
      },
      {
        id: `${prefix}-older`,
        userId: u,
        spaceId: s1,
        botId: bot2,
        name: "api_key",
        updatedAt: new Date(now.getTime() - 1_000),
      },
      {
        id: `${prefix}-multi`,
        userId: multi,
        spaceId: s1,
        botId: bot1,
        name: "api-key",
        updatedAt: now,
      },
      {
        id: `${prefix}-left`,
        userId: left,
        spaceId: s1,
        botId: bot1,
        name: "api-key",
        updatedAt: now,
      },
    ];
    await prisma.botSecret.createMany({
      data: oldRows.map((row) => ({
        ...row,
        origin: "",
        auth: { type: "command" },
        ciphertext: `fixture:${row.id}`,
      })),
    });
    await db!.pool.query('DROP TABLE "vault_credentials"; DROP TABLE "space_setting_overrides";');
    const migration = await readFile(
      new URL(
        "../prisma/migrations/20261112201500_taskilo_shared_vault/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await db!.pool.query(migration);
  });
  afterAll(async () => {
    if (!db) return;
    try {
      await db.prisma.organization.deleteMany({ where: { id: organizationId } });
      await db.prisma.user.deleteMany({ where: { id: { in: [u, multi, left] } } });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  it("retains encryption ids, disambiguates command exports and preserves rollback rows", async () => {
    const prisma = db!.prisma;
    const rows = await prisma.vaultCredential.findMany({
      where: { userId: u },
      orderBy: { name: "asc" },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: `${prefix}-newest`,
          name: "api-key",
          spaceId: null,
          ciphertext: `fixture:${prefix}-newest`,
        }),
        expect.objectContaining({
          id: `${prefix}-older`,
          name: "api_key-2",
          spaceId: null,
          ciphertext: `fixture:${prefix}-older`,
        }),
      ]),
    );
    expect(await prisma.botSecret.count({ where: { id: { startsWith: prefix } } })).toBe(4);
    expect(await prisma.vaultCredential.count({ where: { userId: left } })).toBe(0);
    expect(await settingsTarget(prisma, scope, "credentials")).toBe("account");
    expect(await settingsTarget(prisma, { userId: multi, spaceId: s1 }, "credentials")).toBe(
      "space",
    );
    expect(await settingsTarget(prisma, { userId: multi, spaceId: s2 }, "credentials")).toBe(
      "account",
    );
  });
  it("creates an empty Space vault and only clears its credentials when changing scope", async () => {
    const prisma = db!.prisma;
    expect(await setVaultOverride(prisma, scope, true)).toBe("space");
    expect(await prisma.vaultCredential.count({ where: scope })).toBe(0);
    await prisma.vaultCredential.create({
      data: {
        ...scope,
        id: `${prefix}-space-secret`,
        name: "test",
        origin: "",
        auth: { type: "command" },
        ciphertext: "fixture:space",
      },
    });
    await setVaultOverride(prisma, scope, true);
    expect(await prisma.vaultCredential.count({ where: scope })).toBe(1);
    expect(await setVaultOverride(prisma, scope, false)).toBe("account");
    expect(await prisma.vaultCredential.count({ where: scope })).toBe(0);
    expect(await prisma.vaultCredential.count({ where: { userId: u, spaceId: null } })).toBe(2);
    expect(await prisma.vaultCredential.count({ where: { userId: multi, spaceId: s1 } })).toBe(1);
  });
  it("keeps concurrent override changes consistent and rejects former members", async () => {
    const prisma = db!.prisma;
    await Promise.all([
      setVaultOverride(prisma, scope, true),
      setVaultOverride(prisma, scope, true),
    ]);
    expect(await settingsTarget(prisma, scope, "credentials")).toBe("space");
    await expect(setVaultOverride(prisma, { userId: left, spaceId: s1 }, true)).rejects.toThrow(
      "Space membership not found",
    );
    expect(await prisma.spaceSettingOverride.count({ where: { userId: left } })).toBe(0);
    await setVaultOverride(prisma, scope, false);
  });
  it("enforces unique account names on PostgreSQL 14 without constraining other owners", async () => {
    const prisma = db!.prisma;
    await expect(
      prisma.vaultCredential.create({
        data: {
          id: `${prefix}-duplicate`,
          userId: u,
          name: "api-key",
          origin: "",
          auth: { type: "command" },
          ciphertext: "fixture:duplicate",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await prisma.vaultCredential.create({
      data: {
        id: `${prefix}-other-owner`,
        userId: multi,
        name: "api-key",
        origin: "",
        auth: { type: "command" },
        ciphertext: "fixture:other",
      },
    });
    expect(
      await prisma.vaultCredential.count({
        where: { userId: multi, spaceId: null, name: "api-key" },
      }),
    ).toBe(1);
  });
});
