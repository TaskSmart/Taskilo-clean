import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TASKILO_SETTINGS_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (
    !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
    !parsed.pathname.startsWith("/taskilo_settings_")
  )
    throw new Error("Requires a disposable local taskilo_settings_* database");
}
describe.skipIf(!url)("populated account settings migration (PostgreSQL)", () => {
  const schema = `settings_${randomUUID().replaceAll("-", "")}`;
  const pool = url ? new Pool({ connectionString: url, max: 1 }) : null;
  let client: PoolClient;
  beforeAll(async () => {
    client = await pool!.connect();
    await client.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE "user" (id TEXT PRIMARY KEY);
      CREATE TABLE space_members (id TEXT PRIMARY KEY, "userId" TEXT, "spaceId" TEXT, "createdAt" TIMESTAMP NOT NULL, UNIQUE ("spaceId", "userId"));
      CREATE TABLE user_model_credentials (id TEXT PRIMARY KEY, "userId" TEXT, provider TEXT, UNIQUE (id, "userId"));
      CREATE TABLE user_voice_credentials (id TEXT PRIMARY KEY, "userId" TEXT, UNIQUE (id, "userId"));
      CREATE TABLE space_model_preferences (id TEXT PRIMARY KEY, "spaceId" TEXT, "userId" TEXT, "credentialId" TEXT, "modelId" TEXT, "thinkingLevel" TEXT, "isDefault" BOOLEAN, "createdAt" TIMESTAMP, "updatedAt" TIMESTAMP);
      CREATE TABLE space_backup_models ("spaceId" TEXT, "userId" TEXT, provider TEXT, "modelId" TEXT, "credentialId" TEXT, position INTEGER);
      CREATE TABLE space_voice_preferences ("spaceId" TEXT, "userId" TEXT, "credentialId" TEXT, "voiceId" TEXT, "speechModel" TEXT, "isDefault" BOOLEAN, "createdAt" TIMESTAMP, "updatedAt" TIMESTAMP);
      CREATE TABLE action_approval_rules (id TEXT, "spaceId" TEXT, "createdByUserId" TEXT, effect TEXT, "matchKind" TEXT, "matchValue" TEXT, "createdAt" TIMESTAMP);
      CREATE TABLE action_auto_review_preferences ("spaceId" TEXT, "userId" TEXT, enabled BOOLEAN, "createdAt" TIMESTAMP, "updatedAt" TIMESTAMP);
      CREATE TABLE space_setting_overrides ("spaceId" TEXT, "userId" TEXT, setting TEXT, "createdAt" TIMESTAMP DEFAULT now(), PRIMARY KEY ("spaceId", "userId", setting));
      INSERT INTO "user" VALUES ('owner'), ('other');
      INSERT INTO space_members VALUES ('a', 'owner', 'space-a', '2020-01-01'), ('b', 'owner', 'space-b', '2020-01-02'), ('c', 'owner', 'space-c', '2020-01-03'), ('d', 'owner', 'space-d', '2020-01-04'), ('other', 'other', 'space-other', '2020-01-01');
      INSERT INTO user_model_credentials VALUES ('connection-a', 'owner', 'fixture'), ('connection-b', 'owner', 'fixture'), ('foreign', 'other', 'fixture');
      INSERT INTO user_voice_credentials VALUES ('voice-connection', 'owner');
      INSERT INTO space_model_preferences SELECT 'pref-' || "spaceId", "spaceId", "userId", CASE WHEN "spaceId" = 'space-c' THEN 'connection-b' ELSE 'connection-a' END, 'shared-model', 'high', true, '2020-01-01', '2020-01-01' FROM space_members WHERE "userId" = 'owner';
      INSERT INTO space_backup_models SELECT "spaceId", "userId", 'fixture', 'shared-model', 'connection-b', 0 FROM space_members WHERE "userId" = 'owner' AND "spaceId" <> 'space-c';
      INSERT INTO space_backup_models VALUES ('space-c', 'owner', 'fixture', 'other-model', 'connection-a', 0);
      INSERT INTO space_backup_models VALUES ('space-a', 'owner', 'fixture', 'shared-model', 'connection-a', 1);
      INSERT INTO space_voice_preferences SELECT "spaceId", "userId", 'voice-connection', CASE WHEN "spaceId" = 'space-d' THEN 'voice' ELSE 'voice|variant' END, CASE WHEN "spaceId" = 'space-d' THEN 'variant|speech' ELSE 'speech' END, true, '2020-01-01', '2020-01-01' FROM space_members WHERE "userId" = 'owner';
      INSERT INTO action_approval_rules SELECT 'rule-' || "spaceId", "spaceId", "userId", 'allow', 'tool', 'fixture_tool', '2020-01-01' FROM space_members WHERE "userId" = 'owner';
      INSERT INTO action_auto_review_preferences SELECT "spaceId", "userId", "spaceId" = 'space-c', '2020-01-01', '2020-01-01' FROM space_members WHERE "userId" = 'owner';
      INSERT INTO space_setting_overrides VALUES ('space-a', 'owner', 'credentials', '2020-01-01');
    `);
    await client.query(
      await readFile(
        new URL(
          "../prisma/migrations/20261113120000_model_roles_and_account_settings/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
  });
  afterAll(async () => {
    if (!pool) return;
    if (client) {
      await client.query("ROLLBACK");
      await client.query(`SET search_path TO public; DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      client.release();
    }
    await pool.end();
  });
  it("preserves exact primary and backup connection pins for the same model", async () => {
    const { rows } = await client.query(
      'SELECT position, "credentialId" FROM space_model_role_choices WHERE "spaceId" = $1 ORDER BY position',
      ["space-a"],
    );
    expect(rows).toEqual([
      { position: 0, credentialId: "connection-a" },
      { position: 1, credentialId: "connection-b" },
    ]);
    const { rows: account } = await client.query(
      'SELECT position, "credentialId" FROM user_model_role_choices WHERE "userId" = $1 ORDER BY position',
      ["owner"],
    );
    expect(account).toEqual(rows);
  });
  it("retains differing Space settings and existing Vault overrides, including delimiter-containing voice settings", async () => {
    const { rows } = await client.query(
      'SELECT "spaceId", setting FROM space_setting_overrides WHERE "userId" = $1 ORDER BY "spaceId", setting',
      ["owner"],
    );
    expect(rows).toEqual([
      { spaceId: "space-a", setting: "credentials" },
      { spaceId: "space-c", setting: "confirmations" },
      { spaceId: "space-c", setting: "models" },
      { spaceId: "space-d", setting: "voice" },
    ]);
    const { rows: voice } = await client.query(
      'SELECT "voiceId", "speechModel" FROM user_voice_preferences WHERE "userId" = $1',
      ["owner"],
    );
    expect(voice).toEqual([{ voiceId: "voice|variant", speechModel: "speech" }]);
    expect(
      (
        await client.query('SELECT * FROM user_action_approval_rules WHERE "userId" = $1', [
          "other",
        ])
      ).rows,
    ).toEqual([]);
  });
  it("rejects another owner's connection at the database boundary", async () => {
    await expect(
      client.query(
        `INSERT INTO user_model_role_choices ("userId", role, position, provider, "modelId", "credentialId") VALUES ('owner', 'computer', 0, 'fixture', 'model', 'foreign')`,
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });
  it("enforces nullable and pinned uniqueness on PostgreSQL 14 without preventing distinct connections", async () => {
    await client.query(
      `INSERT INTO user_model_role_choices ("userId", role, position, provider, "modelId") VALUES ('owner', 'approval', 0, 'fixture', 'model')`,
    );
    await expect(
      client.query(
        `INSERT INTO user_model_role_choices ("userId", role, position, provider, "modelId") VALUES ('owner', 'approval', 1, 'fixture', 'model')`,
      ),
    ).rejects.toMatchObject({ code: "23505" });
    await client.query(
      `INSERT INTO user_model_role_choices ("userId", role, position, provider, "modelId", "credentialId") VALUES ('owner', 'approval', 1, 'fixture', 'model', 'connection-a'), ('owner', 'approval', 2, 'fixture', 'model', 'connection-b')`,
    );
  });
});
