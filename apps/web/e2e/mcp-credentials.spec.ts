import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { McpServer } from "@rakazo/contracts";
import { mcpEditorConfig, mcpEditorDraft } from "@rakazo/core/mcp-editor";
import { createDb } from "@rakazo/db";
import { completeOnboarding, rpc, signup } from "./helpers/helpers";

const url = process.env.TASKILO_AGENT_IMPORT_TEST_DATABASE_URL;
if (url && !new URL(url).pathname.startsWith("/taskilo_agent_import_"))
  throw new Error("MCP acceptance requires a disposable database");
test.skip(
  !url || process.env.TASKILO_AGENT_IMPORT_ACCEPTANCE !== "1",
  "Requires disposable MCP setup",
);

test("native masked editing preserves metadata and isolates remote destinations", async ({
  page,
}) => {
  await signup(page, `mcp-fixture-${randomUUID()}@example.test`, "password12", "MCP fixture");
  await completeOnboarding(page);
  const draft = {
    ...mcpEditorDraft(),
    name: "Remote fixture",
    endpoint: "https://example.com/mcp",
    secret: "fixture-old-secret",
    headers: [["Authorization", "Bearer fixture-old-header"]] as [string, string][],
  };
  const first = await rpc<McpServer>(page, "mcp/servers/create", mcpEditorConfig(draft));
  expect(first).toMatchObject({ hasSecret: true, headerKeys: ["Authorization"] });
  expect(JSON.stringify(first)).not.toContain("fixture-old-secret");
  const db = createDb(url!);
  try {
    const stored = await db.prisma.mcpServer.findUniqueOrThrow({ where: { id: first.id } });
    const originalSecret = await db.prisma.secret.findUniqueOrThrow({
      where: { id: stored.secretId! },
    });
    expect(originalSecret.ciphertext).not.toContain("fixture-old-secret");
    const renamed = await rpc<McpServer>(page, "mcp/servers/update", {
      id: first.id,
      config: mcpEditorConfig({ ...mcpEditorDraft(first), name: "Renamed fixture" }, first),
    });
    expect(renamed).toMatchObject({
      name: "Renamed fixture",
      hasSecret: true,
      headerKeys: ["Authorization"],
    });
    expect(
      (await db.prisma.mcpServer.findUniqueOrThrow({ where: { id: first.id } })).secretId,
    ).toBe(originalSecret.id);
    const moved = await rpc<McpServer>(page, "mcp/servers/update", {
      id: first.id,
      config: mcpEditorConfig(
        { ...mcpEditorDraft(renamed), endpoint: "https://example.org/mcp" },
        renamed,
      ),
    });
    expect(moved).toMatchObject({ hasSecret: false, headerKeys: [] });
    expect(
      (await db.prisma.mcpServer.findUniqueOrThrow({ where: { id: first.id } })).secretId,
    ).toBeNull();
    expect(await db.prisma.secret.findUnique({ where: { id: originalSecret.id } })).toBeNull();
    const replaced = await rpc<McpServer>(page, "mcp/servers/update", {
      id: first.id,
      config: mcpEditorConfig(
        {
          ...mcpEditorDraft(moved),
          credentialUpdate: "replace",
          headers: [["X-Key", "fixture-new-key"]],
        },
        moved,
      ),
    });
    expect(replaced).toMatchObject({ hasSecret: true, headerKeys: ["X-Key"] });
    const cleared = await rpc<McpServer>(page, "mcp/servers/update", {
      id: first.id,
      config: mcpEditorConfig({ ...mcpEditorDraft(replaced), credentialUpdate: "clear" }, replaced),
    });
    expect(cleared).toMatchObject({ hasSecret: false, headerKeys: [] });
  } finally {
    await db.prisma.$disconnect();
    await db.pool.end();
  }
});

test("changing a local invocation cannot retain its credentials", async ({ page }) => {
  await signup(page, `mcp-local-${randomUUID()}@example.test`, "password12", "Local MCP fixture");
  await completeOnboarding(page);
  const local = {
    ...mcpEditorDraft(),
    name: "Local fixture",
    transport: "stdio" as const,
    command: "node",
    args: '["fixture-server-a.js"]',
    env: [["API_KEY", "fixture-local-key"]] as [string, string][],
  };
  const first = await rpc<McpServer>(page, "mcp/servers/create", mcpEditorConfig(local));
  expect(first).toMatchObject({ hasSecret: true, envKeys: ["API_KEY"] });
  const moved = await rpc<McpServer>(page, "mcp/servers/update", {
    id: first.id,
    config: mcpEditorConfig({ ...mcpEditorDraft(first), args: '["fixture-server-b.js"]' }, first),
  });
  expect(moved).toMatchObject({ hasSecret: false, envKeys: [] });
  await rpc(page, "mcp/servers/remove", { id: first.id });
});
