// @vitest-environment jsdom
import type { CapabilityInstall, PluginPreview } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  catalog: vi.fn(),
  preview: vi.fn(),
  install: vi.fn(),
  parts: vi.fn(),
  servers: vi.fn(),
  assignments: vi.fn(),
  approve: vi.fn(),
  skills: vi.fn(),
  skill: vi.fn(),
  oauth: vi.fn(),
  session: { data: { user: { id: "user-a" }, session: { id: "session-a" } }, isPending: false },
}));
vi.mock("../../lib/auth/auth", () => ({ authClient: { useSession: () => mocks.session } }));
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  rpc: {
    marketplace: { catalog: mocks.catalog },
    capabilities: {
      list: mocks.list,
      pluginPreview: mocks.preview,
      install: mocks.install,
      pluginParts: mocks.parts,
    },
    mcp: {
      servers: { list: mocks.servers },
      assignments: { list: mocks.assignments, approve: mocks.approve },
    },
    agentSkills: { list: mocks.skills, get: mocks.skill },
  },
  createSpaceRpc: () => ({
    marketplace: { catalog: mocks.catalog },
    capabilities: {
      list: mocks.list,
      pluginPreview: mocks.preview,
      install: mocks.install,
      pluginParts: mocks.parts,
    },
    mcp: {
      servers: { list: mocks.servers },
      assignments: { list: mocks.assignments, approve: mocks.approve },
    },
    agentSkills: { list: mocks.skills, get: mocks.skill },
  }),
  rpcForSpace: () => ({
    marketplace: { catalog: mocks.catalog },
    capabilities: {
      list: mocks.list,
      pluginPreview: mocks.preview,
      install: mocks.install,
      pluginParts: mocks.parts,
    },
    mcp: {
      servers: { list: mocks.servers },
      assignments: { list: mocks.assignments, approve: mocks.approve },
    },
    agentSkills: { list: mocks.skills, get: mocks.skill },
  }),
}));
vi.mock("../../lib/integrations/mcp-connect", () => ({ connectMcpOauth: mocks.oauth }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  OptionSelect: ({
    options,
    value,
    onValueChange,
    ...props
  }: {
    options: { value: string; label: ReactNode }[];
    value: string;
    onValueChange: (value: string) => void;
    id?: string;
  }) => (
    <select {...props} value={value} onChange={(event) => onValueChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),

  Button: ({
    variant: _v,
    size: _s,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  NativeSelect: (props: ComponentProps<"select">) => <select {...props} />,
  Spinner: () => <span>Loading…</span>,
}));

import { selectSpace } from "../../lib/query/rpc";
import { PluginMarketplacePanel } from "./PluginMarketplacePanel";

const source = "https://github.com/example/fixture";
const sha = "a".repeat(40);
const preview: PluginPreview = {
  format: "agent-plugins",
  name: "Fixture plugin",
  version: "1",
  description: "Offline fixture",
  author: null,
  homepage: null,
  repository: source,
  license: null,
  keywords: [],
  resolvedSha: sha,
  digest: `sha256:${"b".repeat(64)}`,
  pinnedSource: `${source}@${sha}`,
  installedSource: source,
  skills: [{ name: "fixture-guide", description: "Instructions", files: ["guide.md"] }],
  mcpServers: [
    {
      name: "Fixture MCP",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test",
      staticHeaderKeys: [],
    },
  ],
  skipped: [{ kind: "mcp_stdio", name: "local", reason: "Local execution is unsupported" }],
};
const entry = {
  id: "fixture",
  name: "fixture",
  displayName: preview.name,
  description: preview.description,
  keywords: [],
  category: null,
  logo: null,
  homepage: null,
  domains: [],
  registry: "fixture",
  source,
  installedSource: source,
  hasConnector: true,
  skillCount: 1,
};
function installed(parts = ["connector", "skills"]): CapabilityInstall {
  return {
    id: "install-a",
    kind: "plugin",
    name: preview.name,
    source,
    version: "1",
    digest: preview.digest,
    secretConfigured: false,
    config: { ...preview, parts },
    createdAt: "2026-01-01T00:00:00Z",
  };
}
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of Object.values(mocks)) if (typeof mock === "function") mock.mockReset();
  mocks.session = {
    data: { user: { id: "user-a" }, session: { id: "session-a" } },
    isPending: false,
  };
  mocks.list.mockResolvedValue([]);
  mocks.catalog.mockResolvedValue({
    entries: [entry],
    unavailableRegistries: [],
    skippedEntries: 0,
  });
  mocks.preview.mockResolvedValue(preview);
  mocks.install.mockResolvedValue(installed(["skills"]));
  mocks.parts.mockResolvedValue(undefined);
  mocks.servers.mockResolvedValue([]);
  mocks.assignments.mockResolvedValue([]);
  mocks.skills.mockResolvedValue([{ id: "skill-a", name: "fixture-guide", source: "plugin" }]);
  mocks.skill.mockResolvedValue({ content: "<script>literal instructions</script>" });
  selectSpace("space-a");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render(
  activeBotId = "bot-a",
  props: Partial<ComponentProps<typeof PluginMarketplacePanel>> = {},
) {
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={new QueryClient()}>
          <PluginMarketplacePanel activeBotId={activeBotId} {...props} />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
}
function button(label: string) {
  const node = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) =>
      el.textContent?.trim() === label ||
      (label === preview.name && el.textContent?.startsWith(label)),
  );
  if (!node) throw new Error(`Missing ${label}: ${container.textContent}`);
  return node;
}
async function click(label: string) {
  await act(async () => button(label).click());
}

it("confirms immutable preview data, serializes clicks, and captures the Space", async () => {
  const pending = deferred<CapabilityInstall>();
  mocks.install.mockReturnValue(pending.promise);
  await render();
  await click(preview.name);
  expect(container.textContent).toContain("guide.md");
  expect(container.textContent).toContain("Local execution is unsupported");
  expect(mocks.skills).not.toHaveBeenCalled();
  await act(async () => {
    button("Add skills").click();
    button("Add skills").click();
  });
  expect(mocks.install).toHaveBeenCalledTimes(1);
  expect(mocks.install).toHaveBeenCalledWith(
    {
      kind: "plugin",
      name: preview.name,
      source: preview.pinnedSource,
      pluginDigest: preview.digest,
      pluginParts: ["skills"],
      config: {},
    },
    expect.objectContaining({ context: { spaceId: "space-a" }, signal: expect.any(AbortSignal) }),
  );
  mocks.list.mockResolvedValue([installed(["skills"])]);
  await act(async () => pending.resolve(installed(["skills"])));
  expect(button("Remove skills")).toBeDefined();
});
it("removes a part only after confirmation and preserves the other part", async () => {
  mocks.list.mockResolvedValue([installed()]);
  await render();
  await click(preview.name);
  await click("Remove tools");
  expect(mocks.parts).not.toHaveBeenCalled();
  await click("Cancel");
  expect(mocks.parts).not.toHaveBeenCalled();
  await click("Remove tools");
  mocks.list.mockResolvedValue([installed(["skills"])]);
  await click("Confirm removal");
  expect(mocks.parts).toHaveBeenCalledWith(
    { id: "install-a", parts: ["skills"] },
    expect.anything(),
  );
  expect(button("Connect tools")).toBeDefined();
  expect(button("Remove skills")).toBeDefined();
});
it("requires Reload after a committed install's refresh fails and never reinstalls", async () => {
  await render();
  await click(preview.name);
  mocks.list.mockRejectedValueOnce(new Error("offline"));
  await click("Add skills");
  expect(mocks.install).toHaveBeenCalledTimes(1);
  expect(button("Connect tools").disabled).toBe(true);
  expect(button("Add skills").disabled).toBe(true);
  mocks.list.mockResolvedValue([installed(["skills"])]);
  await click("Reload");
  expect(mocks.install).toHaveBeenCalledTimes(1);
  expect(button("Remove skills").disabled).toBe(false);
});
it("reads installed skill instructions as literal text with the captured Space", async () => {
  mocks.list.mockResolvedValue([installed()]);
  await render();
  await click(preview.name);
  await click("View skill");
  expect(container.querySelector("pre")?.textContent).toBe("<script>literal instructions</script>");
  expect(container.querySelector("script")).toBeNull();
  expect(mocks.skill).toHaveBeenCalledWith(
    { skillId: "skill-a" },
    expect.objectContaining({ context: { spaceId: "space-a" } }),
  );
});
it("discards a preview after selecting away and back, even when transport ignores abort", async () => {
  const late = deferred<PluginPreview>();
  mocks.preview.mockReturnValue(late.promise);
  await render();
  await click(preview.name);
  const options = mocks.preview.mock.calls[0]![1];
  await act(async () => {
    selectSpace("space-b");
    selectSpace("space-a");
  });
  expect(options.signal.aborted).toBe(true);
  await act(async () => late.resolve({ ...preview, description: "STALE PREVIEW" }));
  expect(container.textContent).not.toContain("STALE PREVIEW");
  expect(mocks.install).not.toHaveBeenCalled();
});
it("does not refresh the new account after an old account's install completes", async () => {
  const late = deferred<CapabilityInstall>();
  mocks.install.mockReturnValue(late.promise);
  await render();
  await click(preview.name);
  await click("Add skills");
  const options = mocks.install.mock.calls[0]![1];
  mocks.session = {
    data: { user: { id: "user-b" }, session: { id: "session-b" } },
    isPending: false,
  };
  await render();
  const count = mocks.list.mock.calls.length;
  await act(async () => late.resolve(installed()));
  expect(options.signal.aborted).toBe(true);
  expect(mocks.list).toHaveBeenCalledTimes(count);
  expect(container.textContent).not.toContain("Remove plugin");
});
it("ignores the abandoned StrictMode initial load", async () => {
  const late = deferred<CapabilityInstall[]>();
  mocks.list.mockReturnValueOnce(late.promise);
  await render();
  await act(async () => late.resolve([{ ...installed(), name: "STALE INSTALL" }]));
  expect(container.textContent).not.toContain("STALE INSTALL");
});
it("shows an empty state for an unmatched search", async () => {
  await render();
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search plugins"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "nothingmatches",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).toContain("No plugins found");
});

it("filters the catalog by category without hiding installed plugins", async () => {
  mocks.list.mockResolvedValue([installed()]);
  await render();
  await act(async () => {
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Category"]')!;
    select.value = "finance";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(container.textContent).toContain("Installed plugins");
  expect(container.querySelectorAll("button")).toHaveLength(2);
});
it("aborts the old bot's scope before its late assignment load completes", async () => {
  const late = deferred<{ serverId: string }[]>();
  mocks.assignments.mockReturnValueOnce(late.promise);
  await render();
  const options = mocks.assignments.mock.calls[0]![1];
  await render("bot-b");
  await act(async () => late.resolve([{ serverId: "old-server" }]));
  expect(options.signal.aborted).toBe(true);
  expect(mocks.assignments).toHaveBeenLastCalledWith({ botId: "bot-b" }, expect.anything());
});
it("keeps Reload available when an initial list finishes after a failed catalog request", async () => {
  const late = deferred<CapabilityInstall[]>();
  mocks.list.mockReturnValue(late.promise);
  mocks.catalog.mockRejectedValue(new Error("Catalog offline"));
  await render();
  expect(button("Reload")).toBeDefined();
  await act(async () => late.resolve([]));
  expect(button("Reload")).toBeDefined();
});

it("does not let an older initial list overwrite a successful Reload", async () => {
  const late = deferred<CapabilityInstall[]>();
  mocks.list.mockReturnValue(late.promise);
  mocks.catalog.mockRejectedValue(new Error("Catalog offline"));
  await render();
  mocks.list.mockResolvedValue([installed()]);
  mocks.catalog.mockResolvedValue({
    entries: [entry],
    unavailableRegistries: [],
    skippedEntries: 0,
  });
  await click("Reload");
  expect(container.textContent).toContain("Installed plugins");
  await act(async () => late.resolve([]));
  expect(container.textContent).toContain("Installed plugins");
});

it("renders a bounded catalog page and reveals more entries on demand", async () => {
  mocks.catalog.mockResolvedValue({
    entries: Array.from({ length: 125 }, (_, index) => ({
      ...entry,
      id: `catalog-${index}`,
      name: `catalog-${index}`,
      displayName: `Catalog ${index}`,
    })),
    unavailableRegistries: [],
    skippedEntries: 0,
  });
  await render();
  const count = () =>
    [...container.querySelectorAll("button")].filter((node) =>
      node.textContent?.startsWith("Catalog "),
    ).length;
  const initial = count();
  expect(initial).toBeGreaterThan(0);
  expect(initial).toBeLessThan(125);
  await click("Show more");
  expect(count()).toBeGreaterThan(initial);
});

it("opens matching brand skills directly without offering connector changes", async () => {
  const onBack = vi.fn();
  await render("bot-a", {
    initialSelection: { source, installedSource: source, name: preview.name },
    skillsOnly: true,
    onBack,
  });
  expect(container.textContent).toContain("guide.md");
  expect(container.textContent).not.toContain("Connect tools");
  expect(container.textContent).not.toContain("Remove plugin");
  expect(mocks.catalog).not.toHaveBeenCalled();
  await click("Add skills");
  expect(mocks.install).toHaveBeenCalledWith(
    expect.objectContaining({ pluginParts: ["skills"], source: preview.pinnedSource }),
    expect.anything(),
  );
  await click("Back");
  expect(onBack).toHaveBeenCalledTimes(1);
});
