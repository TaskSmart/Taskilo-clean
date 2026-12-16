import type { McpServer } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { mcpEditorConfig, mcpEditorDraft } from "./mcp-editor";

const server: McpServer = {
  spaceId: "space",
  oauthStatus: "none",
  revision: 1,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  id: "server",
  slug: "docs",
  name: "Docs",
  description: "",
  enabled: true,
  transport: "streamable_http",
  endpoint: "https://mcp.example.test/mcp",
  command: null,
  hasArgs: false,
  fileKeys: [],
  oauthClientId: null,
  health: { status: "unknown", message: null, toolCount: null, checkedAt: null },
  verbatimResults: false,
  headerKeys: ["Authorization"],
  envKeys: [],
  hasSecret: true,
};
describe("native masked MCP editing", () => {
  it("keeps client settings masked and updates them independently from static credentials", () => {
    const configured = { ...server, oauthClientId: "registered-client" };
    const draft = mcpEditorDraft(configured);
    expect(draft.clientId).toBe("registered-client");
    expect(draft.clientSecret).toBe("");
    expect(mcpEditorConfig(draft, configured)).not.toHaveProperty("oauthClient");
    expect(mcpEditorConfig({ ...draft, oauthClientUpdate: "replace" }, configured)).toMatchObject({
      credentialUpdate: "keep",
      oauthClient: { clientId: "registered-client" },
    });
    expect(mcpEditorConfig({ ...draft, oauthClientUpdate: "remove" }, configured)).toHaveProperty(
      "oauthClient",
      null,
    );
    expect(
      mcpEditorConfig(
        {
          ...draft,
          oauthClientUpdate: "replace",
          clientSecret: "fixture-client-secret",
          scope: "read",
          authorizationParams: "prompt=consent",
        },
        configured,
      ),
    ).toHaveProperty("oauthClient", {
      clientId: "registered-client",
      clientSecret: "fixture-client-secret",
      scope: "read",
      authorizationParams: "prompt=consent",
    });
  });
  it("requires an issuer for stdio clients and sanitizes validation errors", () => {
    const draft = {
      ...mcpEditorDraft(server),
      oauthClientUpdate: "replace" as const,
      clientId: "",
      clientSecret: "fixture-client-secret",
    };
    expect(() => mcpEditorConfig(draft, server)).toThrow(/^Invalid server configuration\.$/);
    expect(() =>
      mcpEditorConfig(
        { ...draft, transport: "stdio", command: "node", clientId: "client" },
        server,
      ),
    ).toThrow("Invalid server configuration.");
    expect(
      mcpEditorConfig(
        {
          ...draft,
          transport: "stdio",
          command: "node",
          clientId: "client",
          authorizationServer: "https://auth.example.test",
        },
        server,
      ),
    ).toHaveProperty("oauthClient", {
      clientId: "client",
      clientSecret: "fixture-client-secret",
      authorizationServer: "https://auth.example.test",
    });
  });

  it("preserves masked launch arguments and file metadata without fabricating stored values", () => {
    const local = {
      ...server,
      transport: "stdio" as const,
      command: "node",
      hasArgs: true,
      fileKeys: ["AUTH_FILE"],
    };
    const draft = mcpEditorDraft(local);
    expect(draft.args).toBe("");
    expect(draft.files).toEqual([["AUTH_FILE", ""]]);
    const kept = mcpEditorConfig(draft, local);
    expect(kept).not.toHaveProperty("args");
    expect(kept).not.toHaveProperty("files");
    const replaced = mcpEditorConfig(
      {
        ...draft,
        args: "[]",
        credentialUpdate: "replace",
        headers: [],
        files: [["AUTH_FILE", '{"token":"synthetic-native-token"}']],
      },
      local,
    );
    expect(replaced).toMatchObject({
      files: { AUTH_FILE: '{"token":"synthetic-native-token"}' },
    });
    expect(() =>
      mcpEditorConfig(
        { ...draft, credentialUpdate: "replace", files: [["../escape", "private"]] },
        local,
      ),
    ).toThrow(/^Invalid server configuration\.$/);
  });
  it("keeps metadata edits independent of unseen credentials", () => {
    const draft = mcpEditorDraft(server);
    expect(draft.secret).toBe("");
    expect(draft.headers).toEqual([["Authorization", ""]]);
    expect(mcpEditorConfig({ ...draft, name: "Renamed" }, server)).toMatchObject({
      name: "Renamed",
      slug: "docs",
      credentialUpdate: "keep",
      headers: {},
    });
  });
  it("requires every replacement value and never echoes invalid credential content", () => {
    const draft = { ...mcpEditorDraft(server), credentialUpdate: "replace" as const };
    expect(() => mcpEditorConfig(draft, server)).toThrow("Invalid server configuration.");
    expect(() =>
      mcpEditorConfig(
        { ...draft, headers: [["bad header fixture-private", "fixture-private"]] },
        server,
      ),
    ).toThrow(/^Invalid server configuration\.$/);
    expect(
      mcpEditorConfig({ ...draft, headers: [["Authorization", "Bearer fixture-new"]] }, server),
    ).toMatchObject({
      credentialUpdate: "replace",
      headers: { Authorization: "Bearer fixture-new" },
    });
  });
  it("supports explicit clearing and refuses duplicate header names", () => {
    expect(
      mcpEditorConfig({ ...mcpEditorDraft(server), credentialUpdate: "clear" }, server),
    ).toMatchObject({ credentialUpdate: "clear", headers: {} });
    expect(() =>
      mcpEditorConfig(
        {
          ...mcpEditorDraft(server),
          credentialUpdate: "replace",
          headers: [
            ["X-Key", "one"],
            ["x-key", "two"],
          ],
        },
        server,
      ),
    ).toThrow("Invalid server configuration.");
  });
  it("keeps argument boundaries and validates environment names for local servers", () => {
    const draft = {
      ...mcpEditorDraft(),
      name: "Local",
      transport: "stdio" as const,
      command: "node",
      args: '["server.js", "a path with spaces"]',
      env: [["API_KEY", "fixture"]] as [string, string][],
    };
    expect(mcpEditorConfig(draft)).toMatchObject({
      args: ["server.js", "a path with spaces"],
      env: { API_KEY: "fixture" },
    });
    expect(() => mcpEditorConfig({ ...draft, args: "not JSON" })).toThrow(
      "Invalid server configuration.",
    );
  });
});
