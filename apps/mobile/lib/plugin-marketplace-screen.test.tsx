// @vitest-environment jsdom
import type { CapabilityInstall, PluginPreview } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act, StrictMode, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  capture: vi.fn(),
  alert: vi.fn(),
  navigate: vi.fn(),
  owner: "owner-a",
  focused: true,
  params: {} as Record<string, string>,
  back: vi.fn(),
  listeners: new Set<() => void>(),
  installs: [] as CapabilityInstall[],
}));
vi.mock("./api/api", () => ({ rpc: state.rpc, captureApiRequestContext: state.capture }));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => state.owner,
  subscribeMobileRequestOwner: (listener: () => void) => {
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  },
}));
vi.mock("./inbox/last-bot", () => ({ loadLastBotId: async () => "bot-a" }));
vi.mock("./i18n/i18n", () => ({
  t: (text: string) => text,
  useI18n: () => ({ t: (text: string) => text }),
}));
vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({ destructive: "red" }) }));
vi.mock("./platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: (factory: () => unknown) => factory(),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.navigate, back: state.back }),
  useLocalSearchParams: () => state.params,
  useFocusEffect: (callback: () => () => void) =>
    useEffect(() => (state.focused ? callback() : undefined), [callback, state.focused]),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (value: unknown) => value },
  Linking: { openURL: vi.fn() },
  Alert: { alert: state.alert },
  ScrollView: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) => (
    <span role={accessibilityRole === "alert" ? "alert" : undefined}>{children}</span>
  ),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (value: string) => void;
    accessibilityLabel: string;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
  ActivityIndicator: () => <span>Loading…</span>,
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../components/ui/menu-picker", () => ({ MenuPicker: () => null }));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ label, children }: { label?: string; children: ReactNode }) => (
    <section>
      {label ? <h2>{label}</h2> : null}
      {children}
    </section>
  ),
  SettingsRow: ({
    title,
    detail,
    value,
    onPress,
    disabled,
  }: {
    title: string;
    detail?: string;
    value?: string;
    onPress?: () => void;
    disabled?: boolean;
  }) =>
    onPress ? (
      <button type="button" disabled={disabled} onClick={onPress}>
        {title}
        {value}
      </button>
    ) : (
      <div>
        {title}
        {detail}
      </div>
    ),
}));

import PluginMarketplaceRoute from "../app/(settings)/(integrations)/plugin-marketplace";

const source = "https://github.com/example/fixture";
const preview: PluginPreview = {
  format: "agent-plugins",
  name: "Fixture plugin",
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
      name: "Tools",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test",
      staticHeaderKeys: [],
    },
  ],
  skipped: [],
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
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.owner = "owner-a";
  state.focused = true;
  state.params = {};
  state.back.mockReset();
  state.installs = [];
  state.alert.mockReset();
  state.navigate.mockReset();
  state.capture.mockReset().mockResolvedValue({
    apiBase: "https://api.example.test",
    headers: { "x-rakazo-space-id": "space-a" },
  });
  state.rpc
    .mockReset()
    .mockImplementation(
      async (procedure: string, input: { parts?: string[]; pluginParts?: string[] }) => {
        switch (procedure) {
          case "capabilities/list":
            return state.installs;
          case "marketplace/catalog":
            return {
              entries: [
                {
                  id: "fixture",
                  name: "fixture",
                  displayName: preview.name,
                  description: "Fixture",
                  keywords: [],
                  domains: [],
                  category: null,
                  registry: "fixture",
                  source,
                  installedSource: source,
                  hasConnector: true,
                  skillCount: 1,
                },
              ],
              unavailableRegistries: [],
            };
          case "mcp/servers/list":
            return [];
          case "mcp/assignments/list":
            return [];
          case "capabilities/pluginPreview":
            return preview;
          case "capabilities/install":
            state.installs = [installed(input.pluginParts)];
            return state.installs[0];
          case "capabilities/pluginParts":
            state.installs = input.parts?.length ? [installed(input.parts)] : [];
            return { install: state.installs[0] ?? null };
          case "agentSkills/list":
            return [{ id: "skill-a", name: "guide", source: "plugin" }];
          case "agentSkills/get":
            return { content: "<script>literal instructions</script>" };
          default:
            throw new Error(`Unexpected ${procedure}`);
        }
      },
    );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () =>
    root.render(
      <StrictMode>
        <PluginMarketplaceRoute />
      </StrictMode>,
    ),
  );
}
function button(label: string) {
  const el = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) =>
      node.textContent === label || (label === preview.name && node.textContent?.startsWith(label)),
  );
  if (!el) throw new Error(`Missing ${label}: ${container.textContent}`);
  return el;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
it("previews references and confirms an immutable skill-only install through native controls", async () => {
  await render();
  await click(preview.name);
  expect(container.textContent).toContain("guide.md");
  await click("Add skills");
  expect(button("Remove skills").disabled).toBe(false);
  expect(button("Connect tools").disabled).toBe(false);
  expect(state.rpc.mock.calls.find(([name]) => name === "capabilities/install")![1]).toMatchObject({
    source: preview.pinnedSource,
    pluginDigest: preview.digest,
    pluginParts: ["skills"],
  });
  expect(state.rpc.mock.calls.some(([name]) => name === "mcp/assignments/approve")).toBe(false);
});
it("waits for the destructive native alert action before removing a part", async () => {
  state.installs = [installed()];
  await render();
  await click(preview.name);
  await click("Remove tools");
  expect(state.rpc.mock.calls.some(([name]) => name === "capabilities/pluginParts")).toBe(false);
  const [, , actions] = state.alert.mock.calls[0]!;
  expect(actions).toEqual([
    expect.objectContaining({ text: "Cancel", style: "cancel" }),
    expect.objectContaining({ text: "Remove", style: "destructive" }),
  ]);
  await act(async () => actions[1].onPress());
  expect(button("Remove skills").disabled).toBe(false);
  expect(button("Connect tools").disabled).toBe(false);
});
it("renders skill instructions literally and clears them on account change", async () => {
  state.installs = [installed()];
  await render();
  await click(preview.name);
  await click("View skill");
  expect(container.textContent).toContain("<script>literal instructions</script>");
  expect(container.querySelector("script")).toBeNull();
  state.installs = [];
  await act(async () => {
    state.owner = "owner-b";
    for (const listener of state.listeners) listener();
  });
  expect(container.textContent).not.toContain("literal instructions");
  expect(button(preview.name)).toBeDefined();
});
it("aborts the focused controller on blur and restores the selected plugin on return", async () => {
  state.installs = [installed()];
  await render();
  await click(preview.name);
  const requests = state.rpc.mock.calls;
  const signal = requests.find(([name]) => name === "capabilities/list")![2].signal as AbortSignal;
  state.focused = false;
  await render();
  expect(signal.aborted).toBe(true);
  state.focused = true;
  await render();
  expect(button("Remove plugin")).toBeDefined();
});

it("opens a managed app directly in skills-only mode and preserves its connector", async () => {
  state.params = { source, installedSource: source, name: preview.name, skillsOnly: "1" };
  state.installs = [installed()];
  await render();
  expect(container.textContent).toContain("guide");
  expect(container.textContent).not.toContain("Connect tools");
  expect(container.textContent).not.toContain("Remove tools");
  expect(container.textContent).not.toContain("Remove plugin");
  await click("Remove skills");
  await act(async () => state.alert.mock.calls.at(-1)![2][1].onPress());
  expect(
    state.rpc.mock.calls.find(([procedure]) => procedure === "capabilities/pluginParts")![1],
  ).toEqual({ id: "install-a", parts: ["connector"] });
  expect(button("Add skills").disabled).toBe(false);
  await click("Back");
  expect(state.back).toHaveBeenCalledOnce();
});
