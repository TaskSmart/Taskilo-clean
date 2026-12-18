import type {
  CapabilityInstall,
  McpServer,
  PluginMarketplaceEntry,
  PluginPreview,
} from "@rakazo/contracts";
import { pluginSkillCount, skillPacks } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";

import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  owner: "server-a/session-a/space-a/1",
  rpc: vi.fn(),
  capture: vi.fn(),
  openUrl: vi.fn(),
  bot: vi.fn(),
}));

vi.mock("../api/api", () => ({ rpc: state.rpc, captureApiRequestContext: state.capture }));

vi.mock("../api-request-owner", () => ({ mobileRequestOwner: () => state.owner }));

vi.mock("../inbox/last-bot", () => ({ loadLastBotId: state.bot }));

vi.mock("../i18n/i18n", () => ({ t: (text: string) => text }));

vi.mock("react-native", () => ({ Linking: { openURL: state.openUrl } }));

import {
  gitImportParams,
  hasPluginConnector,
  managedPluginParams,
  PluginMarketplaceController,
  pluginSourceHref,
  sourceHref,
} from "./plugin-marketplace";

const source = "https://github.com/example/fixture";

const preview: PluginPreview = {
  format: "agent-plugins",
  name: "Fixture",
  version: "1",
  description: "Fixture",
  author: null,
  homepage: null,
  repository: source,
  license: null,
  keywords: [],
  resolvedSha: "a".repeat(40),
  pinnedSource: `${source}@${"a".repeat(40)}`,
  installedSource: source,
  digest: `sha256:${"b".repeat(64)}`,
  skills: [{ name: "guide", description: "Instructions", files: ["guide.md"] }],
  mcpServers: [
    {
      name: "Fixture tools",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test",
      staticHeaderKeys: [],
    },
  ],
  skipped: [],
};

const selection = { source, installedSource: source, name: "Fixture" };

const context = {
  apiBase: "https://api.example.test",
  headers: { authorization: "Bearer fixture-token", "x-rakazo-space-id": "space-a" },
  sessionGeneration: 1,
  endpointGeneration: 1,
};

const server = {
  id: "server-a",
  installId: "install-a",
  name: "Fixture tools",
  oauthStatus: "none",
} as McpServer;

let installs: CapabilityInstall[];

function install(parts = ["connector", "skills"]): CapabilityInstall {
  return {
    id: "install-a",
    kind: "plugin",
    name: "Fixture",
    source,
    version: "1",
    digest: preview.digest,
    secretConfigured: false,
    config: { ...preview, parts },
    createdAt: "2026-01-01T00:00:00Z",
  };
}

async function flush() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

let controller: PluginMarketplaceController;

beforeEach(() => {
  state.owner = "server-a/session-a/space-a/1";
  installs = [];
  state.capture.mockReset().mockResolvedValue(context);
  state.bot.mockReset().mockResolvedValue("bot-a");
  state.openUrl.mockReset().mockResolvedValue(undefined);
  state.rpc.mockReset().mockImplementation(
    async (
      procedure: string,
      input: {
        parts?: string[];
        pluginParts?: string[];
      },
    ) => {
      switch (procedure) {
        case "capabilities/list":
          return installs;
        case "marketplace/catalog":
          return { entries: [], unavailableRegistries: [] };
        case "mcp/servers/list":
          return [server];
        case "mcp/assignments/list":
          return [];
        case "capabilities/pluginPreview":
          return preview;
        case "capabilities/install":
          installs = [install(input.pluginParts)];
          return installs[0];
        case "capabilities/pluginParts":
          installs = input.parts?.length ? [install(input.parts)] : [];
          return { install: installs[0] ?? null };
        case "agentSkills/list":
          return [{ id: "skill-a", source: "plugin", name: "guide" }];
        case "agentSkills/get":
          return { content: "# Literal <script>text</script>" };
        case "integrationSetup/get":
          return { webUrl: "https://web.example.test" };
        case "mcp/oauth/begin":
          return {
            status: "authorization_required",
            authorizationUrl: "https://auth.example.test/authorize",
          };
        case "mcp/assignments/approve":
          return undefined;
        default:
          throw new Error(`Unexpected ${procedure}`);
      }
    },
  );
  controller = new PluginMarketplaceController();
});

const calls = (procedure: string) => state.rpc.mock.calls.filter(([name]) => name === procedure);

it("captures one context for the focused screen and disables cross-Space recovery", async () => {
  await controller.load();
  await controller.open(selection);
  expect(state.capture).toHaveBeenCalledOnce();
  for (const [, , options] of state.rpc.mock.calls)
    expect(options).toEqual({
      requestContext: context,
      signal: expect.any(AbortSignal),
      skipSpaceAuthRecovery: true,
    });
  expect(controller.getSnapshot()).toMatchObject({
    loading: false,
    pending: false,
    botId: "bot-a",
  });
});

it("confirms the immutable preview and selected part without reading instruction bodies", async () => {
  await controller.load();
  await controller.open(selection);
  await controller.setParts(["skills"]);
  expect(calls("capabilities/install")[0]![1]).toEqual({
    kind: "plugin",
    name: "Fixture",
    source: preview.pinnedSource,
    pluginDigest: preview.digest,
    pluginParts: ["skills"],
    config: {},
  });
  expect(calls("agentSkills/get")).toHaveLength(0);
  expect(controller.parts).toEqual(["skills"]);
});

it("refuses to install a preview without an immutable confirmation source", async () => {
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "capabilities/pluginPreview"
      ? Promise.resolve({ ...preview, pinnedSource: undefined })
      : base(procedure, input, options),
  );
  await controller.load();
  await controller.open(selection);
  await controller.setParts(["skills"]);
  expect(calls("capabilities/install")).toHaveLength(0);
});

it("serializes repeated install presses before any request resolves", async () => {
  const late = deferred<CapabilityInstall>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "capabilities/install" ? late.promise : base(procedure, input, options),
  );
  await controller.load();
  await controller.open(selection);
  const first = controller.setParts(["skills"]);
  const second = controller.setParts(["connector"]);
  await Promise.resolve();
  expect(calls("capabilities/install")).toHaveLength(1);
  installs = [install(["skills"])];
  late.resolve(installs[0]!);
  await Promise.all([first, second]);
  expect(controller.parts).toEqual(["skills"]);
});

it("preserves the other part and removes the final part atomically through the API", async () => {
  installs = [install()];
  await controller.load();
  await controller.open(selection);
  expect(calls("capabilities/pluginPreview")).toHaveLength(0);
  await controller.setParts(["skills"]);
  expect(controller.parts).toEqual(["skills"]);
  await controller.setParts([]);
  expect(controller.getSnapshot()).toMatchObject({ selection: null, installs: [] });
});

it("requires a successful reload after a committed install refresh fails", async () => {
  await controller.load();
  await controller.open(selection);
  const base = state.rpc.getMockImplementation()!;
  let fail = true;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "capabilities/list" && fail
      ? Promise.reject(new Error("offline"))
      : base(procedure, input, options),
  );
  await controller.setParts(["skills"]);
  expect(controller.getSnapshot().reload).toBe(true);
  await controller.setParts(["connector"]);
  expect(calls("capabilities/install")).toHaveLength(1);
  fail = false;
  await controller.load();
  expect(controller.getSnapshot().reload).toBe(false);
  expect(controller.parts).toEqual(["skills"]);
});

it("keeps Reload available after a failed catalog and ignores an older list after retry", async () => {
  const late = deferred<CapabilityInstall[]>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "capabilities/list"
      ? late.promise
      : procedure === "marketplace/catalog"
        ? Promise.reject(new Error("offline"))
        : base(procedure, input, options),
  );
  await controller.load();
  expect(controller.getSnapshot().reload).toBe(true);
  state.rpc.mockImplementation(base);
  installs = [install()];
  await controller.load();
  late.resolve([]);
  await flush();
  expect(controller.getSnapshot().installs).toHaveLength(1);
  expect(controller.getSnapshot().reload).toBe(false);
});

it("discards superseded previews even when transport ignores its abort", async () => {
  await controller.load();
  const late = deferred<PluginPreview>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementationOnce(() => late.promise);
  const first = controller.open(selection);
  await Promise.resolve();
  const oldOptions = calls("capabilities/pluginPreview")[0]![2];
  state.rpc.mockImplementation(base);
  await controller.open({ ...selection, source: `${source}#other`, name: "Other" });
  late.resolve({ ...preview, description: "STALE" });
  await first;
  expect(oldOptions.signal.aborted).toBe(true);
  expect(controller.detail?.description).not.toBe("STALE");
});

it.each([
  "server-b/session-a/space-a/1",
  "server-a/session-b/space-a/1",
  "server-a/session-a/space-a/3",
])("blocks old responses and new calls after ownership changes to %s", async (owner) => {
  await controller.load();
  const late = deferred<PluginPreview>();
  state.rpc.mockReturnValueOnce(late.promise);
  const request = controller.open(selection);
  await Promise.resolve();
  state.owner = owner;
  late.resolve(preview);
  await request;
  expect(controller.getSnapshot().preview).toBeNull();
  const count = state.rpc.mock.calls.length;
  await controller.setParts(["skills"]);
  await controller.signIn(server);
  expect(state.rpc).toHaveBeenCalledTimes(count);
  expect(state.openUrl).not.toHaveBeenCalled();
});

it("does not send a request if its context finishes after a Space switch", async () => {
  const late = deferred<typeof context>();
  state.capture.mockReturnValue(late.promise);
  const request = controller.load();
  await Promise.resolve();
  state.owner = "space-changed";
  late.resolve(context);
  await request;
  expect(state.rpc).not.toHaveBeenCalled();
});

it("can retry a failed context capture", async () => {
  state.capture.mockRejectedValueOnce(new Error("storage unavailable"));
  await controller.load();
  expect(controller.getSnapshot().reload).toBe(true);
  await controller.load();
  expect(state.capture.mock.calls.length).toBeGreaterThan(1);
  expect(controller.getSnapshot().reload).toBe(false);
});

it("aborts disposal immediately and never refreshes after its late install", async () => {
  await controller.load();
  await controller.open(selection);
  const late = deferred<CapabilityInstall>();
  state.rpc.mockReturnValueOnce(late.promise);
  const request = controller.setParts(["skills"]);
  await Promise.resolve();
  const options = calls("capabilities/install")[0]![2];
  const count = state.rpc.mock.calls.length;
  controller.dispose();
  late.resolve(install());
  await request;
  expect(options.signal.aborted).toBe(true);
  expect(state.rpc).toHaveBeenCalledTimes(count);
});

it("reads only installed plugin skills and discards an abandoned instruction result", async () => {
  installs = [install()];
  await controller.load();
  await controller.open(selection);
  await controller.readSkill("guide");
  expect(controller.getSnapshot().recipe?.content).toBe("# Literal <script>text</script>");
  await controller.readSkill("guide");
  const late = deferred<{
    content: string;
  }>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "agentSkills/get" ? late.promise : base(procedure, input, options),
  );
  const request = controller.readSkill("guide");
  await flush();
  expect(calls("agentSkills/get")).toHaveLength(2);
  controller.close();
  late.resolve({ content: "STALE" });
  await request;
  expect(controller.getSnapshot().recipe).toBeNull();
});

it("does not begin authorization when setup finishes after its scope changed", async () => {
  await controller.load();
  const late = deferred<{
    webUrl: string;
  }>();
  state.rpc.mockReturnValueOnce(late.promise);
  const request = controller.signIn(server);
  await Promise.resolve();
  state.owner = "new-owner";
  late.resolve({ webUrl: "https://web.example.test" });
  await request;
  expect(calls("mcp/oauth/begin")).toHaveLength(0);
  expect(state.openUrl).not.toHaveBeenCalled();
});

it("does not open a browser for an authorization response belonging to an old scope", async () => {
  await controller.load();
  const late = deferred<{
    status: string;
    authorizationUrl: string;
  }>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "mcp/oauth/begin" ? late.promise : base(procedure, input, options),
  );
  const request = controller.signIn(server);
  await flush();
  expect(calls("mcp/oauth/begin")).toHaveLength(1);
  state.owner = "new-owner";
  late.resolve({ status: "authorization_required", authorizationUrl: "https://auth.example.test" });
  await request;
  expect(state.openUrl).not.toHaveBeenCalled();
});

it("uses the captured web callback and leaves authentication-free tools connected", async () => {
  await controller.load();
  await controller.signIn(server);
  expect(calls("mcp/oauth/begin")[0]![1]).toEqual({
    serverId: "server-a",
    redirectUri: "https://web.example.test/mcp/oauth/callback",
  });
  expect(state.openUrl).toHaveBeenCalledWith("https://auth.example.test/authorize");
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "mcp/oauth/begin"
      ? Promise.resolve({ status: "authorization_not_requested" })
      : base(procedure, input, options),
  );
  await controller.signIn(server);
  expect(controller.getSnapshot().connected).toContain("server-a");
});

it("grants tools only to the captured bot and serializes repeated approval presses", async () => {
  await controller.load();
  const late = deferred<void>();
  const base = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation((procedure, input, options) =>
    procedure === "mcp/assignments/approve" ? late.promise : base(procedure, input, options),
  );
  const first = controller.enable(server);
  const second = controller.enable(server);
  await Promise.resolve();
  expect(calls("mcp/assignments/approve")).toHaveLength(1);
  expect(calls("mcp/assignments/approve")[0]![1]).toEqual({ botId: "bot-a", serverId: "server-a" });
  late.resolve();
  await Promise.all([first, second]);
});

it("builds source links only for public GitHub commits", () => {
  expect(pluginSourceHref(`${source}@${"a".repeat(40)}#guides/review`, preview.resolvedSha)).toBe(
    `${source}/tree/${preview.resolvedSha}/guides/review`,
  );
  expect(pluginSourceHref("javascript:alert(1)", preview.resolvedSha)).toBeNull();
  expect(pluginSourceHref("https://user:password@github.com/a/b", preview.resolvedSha)).toBeNull();
  expect(pluginSourceHref(source, "main")).toBeNull();
});

const entry = (overrides: Partial<PluginMarketplaceEntry>): PluginMarketplaceEntry => ({
  id: "id",
  name: "name",
  displayName: "Name",
  description: "",
  keywords: [],
  category: null,
  logo: null,
  homepage: null,
  domains: [],
  registry: "Cursor",
  source: "https://github.com/acme/plugins",
  installedSource: "https://github.com/acme/plugins",
  hasConnector: true,
  skillCount: 0,
  ...overrides,
});

it("links a pinned subfolder to its tree and names a pasted URL after its last segment", () => {
  expect(sourceHref("https://github.com/acme/plugins#calcom", "abc")).toBe(
    "https://github.com/acme/plugins/tree/abc/calcom",
  );
  expect(sourceHref("https://github.com/acme/plugins", undefined)).toBe(
    "https://github.com/acme/plugins",
  );
  expect(sourceHref("example", undefined)).toBeNull();
  expect(sourceHref("javascript:alert(1)#x", "abc")).toBeNull();
  expect(gitImportParams(" https://github.com/acme/neon/ ")).toEqual({
    source: "https://github.com/acme/neon",
    installedSource: "https://github.com/acme/neon",
    name: "neon",
  });
});

const app = {
  connectorId: "managed",
  slug: "vercel",
  name: "Vercel",
  logo: "https://example.test/vercel.svg",
  connected: false,
  noAuth: false,
};

it("lists skill packs for Skills and opens a brand's plugin as its managed app", () => {
  const vercel = entry({ id: "vercel", name: "vercel", displayName: "Vercel", skillCount: 3 });
  const sentry = entry({ id: "sentry", displayName: "Sentry" });
  const pack = entry({ id: "pack", displayName: "Teaching", hasConnector: false, skillCount: 2 });
  expect(skillPacks([vercel, sentry, pack], "teach").map((row) => row.id)).toEqual(["pack"]);
  expect(managedPluginParams(vercel, app)).toMatchObject({
    name: "Vercel",
    logo: app.logo,
    managedConnectorId: "managed",
    managedSlug: "vercel",
  });
});

it("counts only the parts an install added", () => {
  const install = (parts?: string[]) =>
    ({
      id: "install",
      kind: "plugin",
      config: {
        ...(parts ? { parts } : {}),
        format: "grok",
        name: "calcom",
        version: null,
        description: "",
        author: null,
        homepage: null,
        repository: null,
        license: null,
        keywords: [],
        resolvedSha: "a".repeat(40),
        digest: `sha256:${"b".repeat(64)}`,
        skills: [{ name: "book", description: "" }],
        mcpServers: [],
        skipped: [],
      },
    }) as unknown as CapabilityInstall;
  expect(pluginSkillCount(install(["connector"]))).toBe(0);
  expect(hasPluginConnector(install(["connector"]))).toBe(true);
  expect(pluginSkillCount(install(["skills"]))).toBe(1);
  expect(hasPluginConnector(install(["skills"]))).toBe(false);
  expect(pluginSkillCount(install())).toBe(1);
  expect(hasPluginConnector(install())).toBe(true);
});
