import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  EncryptedSecretStore,
  loadCommandVariables,
  shellCommandEnvironment,
} from "@rakazo/adapters";
import { createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteAgentSecret, listAgentSecrets, putAgentSecret } from "./bots/agent-secrets.js";

const databaseUrl = process.env.TASKILO_VAULT_VARIABLES_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_vault_")
  )
    throw new Error("Variable acceptance requires a disposable local taskilo_vault_* database");
}

describe.skipIf(!databaseUrl)("legacy variables migrate into the effective Vault", () => {
  const db = databaseUrl ? createDb(databaseUrl, { encryptContent: false }) : null;
  const secrets = new EncryptedSecretStore("synthetic-variable-migration-test-key");
  const prefix = `variables-${randomUUID()}`;
  const single = `${prefix}-single`,
    multi = `${prefix}-multi`;
  const custom = `${prefix}-custom`,
    left = `${prefix}-left`;
  const organizationId = `${prefix}-org`,
    s1 = `${prefix}-space-1`,
    s2 = `${prefix}-space-2`;
  const at = new Date("2026-01-01T00:00:00.000Z");
  const longName = "X".repeat(64);
  const actor = {
    userId: single,
    spaceId: s1,
    email: "owner@example.test",
    isDeploymentOwner: false,
  };
  const scope = { userId: single, spaceId: s1, botId: `${prefix}-bot` };
  const legacy = new Map<
    string,
    { id: string; secretId: string; ciphertext: string; value: string }
  >();
  const deps = () => ({ prisma: db!.prisma, secrets });
  let migration: string;

  async function seal(value: string, id: string, userId: string, spaceId: string) {
    return secrets.put(
      value,
      {
        operationId: id,
        traceId: id,
        userId,
        spaceId,
        signal: new AbortController().signal,
      },
      { recordId: id },
    );
  }
  async function oldVariable(
    name: string,
    userId: string,
    spaceId: string,
    secretOwner = userId,
    secretSpace = spaceId,
  ) {
    const id = `${prefix}-${name}-${userId === single ? "single" : userId === multi ? "multi" : userId === custom ? "custom" : "left"}`;
    const secretId = `${id}-secret`;
    const value = `synthetic-${name}-value`;
    const stored = await seal(value, secretId, secretOwner, secretSpace);
    await db!.prisma.secret.create({
      data: {
        id: secretId,
        userId: secretOwner,
        spaceId: secretSpace,
        kind: "agent-env",
        ciphertext: stored.ciphertext,
      },
    });
    await db!.prisma.agentSecret.create({
      data: {
        id,
        secretId,
        spaceId,
        createdByUserId: userId,
        name,
        createdAt: at,
        updatedAt: at,
      },
    });
    legacy.set(name, { id, secretId, ciphertext: stored.ciphertext, value });
  }
  beforeAll(async () => {
    const prisma = db!.prisma;
    await prisma.user.createMany({
      data: [single, multi, custom, left].map((id) => ({
        id,
        name: "Acceptance",
        email: `${id}@example.test`,
      })),
    });
    await prisma.organization.create({
      data: { id: organizationId, name: "Acceptance", slug: organizationId, createdAt: at },
    });
    await prisma.member.createMany({
      data: [single, multi, custom, left].map((userId) => ({
        id: `${userId}-member`,
        userId,
        organizationId,
        role: "owner",
        createdAt: at,
      })),
    });
    await prisma.space.createMany({
      data: [s1, s2].map((id) => ({ id, organizationId, name: "Acceptance" })),
    });
    await prisma.spaceMember.createMany({
      data: [
        [single, s1],
        [multi, s1],
        [multi, s2],
        [custom, s1],
      ].map(([userId, spaceId]) => ({
        id: `${userId}-${spaceId}`,
        userId: userId!,
        spaceId: spaceId!,
        organizationId,
        role: "owner",
        createdAt: at,
      })),
    });
    await prisma.spaceSettingOverride.create({
      data: { userId: custom, spaceId: s1, setting: "credentials" },
    });
    for (const name of ["api-token", "api_token-2", longName.toLowerCase()]) {
      const id = `${prefix}-existing-${name}`;
      const stored = await seal(`synthetic-existing-${name}`, id, single, s1);
      await prisma.vaultCredential.create({
        data: {
          id,
          userId: single,
          spaceId: null,
          name,
          origin: "",
          auth: { type: "command" },
          ciphertext: stored.ciphertext,
        },
      });
    }
    for (const name of ["API_TOKEN", longName, "_PRIVATE_TOKEN", "REMOVE_TOKEN"])
      await oldVariable(name, single, s1);
    await oldVariable("MULTI_ONE", multi, s1);
    await oldVariable("MULTI_TWO", multi, s2);
    await oldVariable("CUSTOM_TOKEN", custom, s1);
    await oldVariable("LEFT_TOKEN", left, s1);
    await oldVariable("WRONG_OWNER", single, s1, multi);
    await oldVariable("WRONG_SPACE", single, s1, single, s2);
    migration = await readFile(
      new URL(
        "../../../packages/db/prisma/migrations/20261114160000_vault_space_variables/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await db!.pool.query(migration);
  }, 30_000);
  afterAll(async () => {
    if (!db) return;
    try {
      await db.prisma.organization.deleteMany({ where: { id: organizationId } });
      await db.prisma.user.deleteMany({ where: { id: { in: [single, multi, custom, left] } } });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
      await secrets.close();
    }
  });

  it("keeps encrypted record IDs, ciphertext and dates while avoiding both kinds of name collision", async () => {
    for (const [name, vaultName] of [
      ["API_TOKEN", "api_token-3"],
      [longName, `${"x".repeat(62)}-2`],
      ["_PRIVATE_TOKEN", "_private_token"],
    ]) {
      const old = legacy.get(name!)!;
      const row = await db!.prisma.vaultCredential.findUniqueOrThrow({
        where: { id: old.secretId },
      });
      expect(row).toMatchObject({
        userId: single,
        spaceId: null,
        name: vaultName,
        ciphertext: old.ciphertext,
        auth: { type: "command" },
        createdAt: at,
        updatedAt: at,
      });
      expect(await secrets.load(row.ciphertext, row.id)).toBe(old.value);
      await expect(secrets.load(row.ciphertext, `${row.id}-different`)).rejects.toThrow();
    }
    expect(await db!.prisma.agentSecret.count({ where: { spaceId: { in: [s1, s2] } } })).toBe(10);
    expect(
      await db!.prisma.secret.count({ where: { userId: { in: [single, multi, custom, left] } } }),
    ).toBe(10);
  });

  it("keeps multi-Space and explicitly customized credentials in their own Spaces", async () => {
    for (const [name, userId, spaceId] of [
      ["MULTI_ONE", multi, s1],
      ["MULTI_TWO", multi, s2],
      ["CUSTOM_TOKEN", custom, s1],
    ]) {
      expect(
        await db!.prisma.vaultCredential.findUnique({ where: { id: legacy.get(name!)!.secretId } }),
      ).toMatchObject({ userId, spaceId });
      expect(
        await db!.prisma.spaceSettingOverride.findUnique({
          where: {
            spaceId_userId_setting: { spaceId: spaceId!, userId: userId!, setting: "credentials" },
          },
        }),
      ).not.toBeNull();
    }
    expect(
      (await loadCommandVariables(db!.prisma, secrets, { ...scope, userId: multi })).env,
    ).toEqual({ MULTI_ONE: legacy.get("MULTI_ONE")!.value });
    expect(
      (
        await loadCommandVariables(db!.prisma, secrets, {
          ...scope,
          userId: multi,
          spaceId: s2,
        })
      ).env,
    ).toEqual({ MULTI_TWO: legacy.get("MULTI_TWO")!.value });
  });

  it("does not copy departed members or mismatched owner/Space secret references", async () => {
    for (const name of ["LEFT_TOKEN", "WRONG_OWNER", "WRONG_SPACE"])
      expect(
        await db!.prisma.vaultCredential.findUnique({ where: { id: legacy.get(name)!.secretId } }),
      ).toBeNull();
    expect(await listAgentSecrets(deps(), actor)).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ name: "WRONG_OWNER" }),
        expect.objectContaining({ name: "WRONG_SPACE" }),
      ]),
    );
  });

  it("can safely reapply the additive migration before legacy cleanup", async () => {
    const before = await db!.prisma.vaultCredential.findMany({
      where: { userId: { in: [single, multi, custom, left] } },
      orderBy: { id: "asc" },
    });
    await db!.pool.query(migration);
    expect(
      await db!.prisma.vaultCredential.findMany({
        where: { userId: { in: [single, multi, custom, left] } },
        orderBy: { id: "asc" },
      }),
    ).toEqual(before);
  });

  it("updates migrated variables through the legacy API and reloads them for the next command", async () => {
    const saved = await putAgentSecret(deps(), actor, {
      name: "_PRIVATE_TOKEN",
      value: "synthetic-replacement-value",
    });
    expect(saved).toMatchObject({
      id: legacy.get("_PRIVATE_TOKEN")!.secretId,
      name: "_PRIVATE_TOKEN",
    });
    const registered: string[] = [];
    const result = await shellCommandEnvironment({
      ...deps(),
      secretStore: secrets,
      scope,
      registerRedactions: (values) => registered.push(...values),
    });
    expect(result.env._PRIVATE_TOKEN).toBe("synthetic-replacement-value");
    expect(result.env.API_TOKEN_3).toBe(legacy.get("API_TOKEN")!.value);
    expect(registered).toContain("synthetic-replacement-value");
    expect(registered).toContain(Buffer.from("synthetic-replacement-value").toString("base64"));
    expect(JSON.stringify(await listAgentSecrets(deps(), actor))).not.toContain(
      "synthetic-replacement-value",
    );
  });

  it("accepts old client IDs for deletion and never revives a variable from retained legacy rows", async () => {
    const old = legacy.get("REMOVE_TOKEN")!;
    await deleteAgentSecret(deps(), actor, old.id);
    expect(await db!.prisma.agentSecret.findUnique({ where: { id: old.id } })).not.toBeNull();
    expect(await db!.prisma.secret.findUnique({ where: { id: old.secretId } })).not.toBeNull();
    expect((await loadCommandVariables(db!.prisma, secrets, scope)).env).not.toHaveProperty(
      "REMOVE_TOKEN",
    );
    await expect(deleteAgentSecret(deps(), actor, old.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("rejects another member's migrated item and enforces current Space ownership", async () => {
    await expect(
      deleteAgentSecret(deps(), actor, legacy.get("MULTI_ONE")!.secretId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await db!.prisma.spaceMember.update({
      where: { spaceId_userId: { userId: single, spaceId: s1 } },
      data: { role: "member" },
    });
    await expect(
      putAgentSecret(deps(), actor, { name: "NEW_TOKEN", value: "synthetic-new-value" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listAgentSecrets(deps(), actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
