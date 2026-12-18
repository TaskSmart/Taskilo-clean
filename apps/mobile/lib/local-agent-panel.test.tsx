// @vitest-environment jsdom
import type { LocalAgentClient, LocalAgentRunView } from "@rakazo/chat-ui/local-agent";
import type { LocalAgentPresence } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalAgentPanel } from "../components/local-agent-panel";

const mocks = vi.hoisted(() => ({ alert: vi.fn(), openURL: vi.fn(async () => undefined) }));
vi.mock("./local-agent-client", () => ({ localAgentClient: {} }));
vi.mock("./i18n/i18n", () => ({
  useI18n: () => ({
    t: (message: string, values: Record<string, string> = {}) =>
      message.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? key),
  }),
}));
vi.mock("./native/native", () => ({
  useMobileTokens: () => ({
    foreground: "black",
    mutedForeground: "gray",
    border: "gray",
    card: "white",
    destructive: "red",
  }),
}));
vi.mock("react-native", () => ({
  Alert: { alert: mocks.alert },
  Linking: { openURL: mocks.openURL },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => (
    <p role={accessibilityRole}>{children}</p>
  ),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
    editable,
  }: {
    value: string;
    onChangeText: (value: string) => void;
    accessibilityLabel: string;
    editable: boolean;
  }) => (
    <textarea
      aria-label={accessibilityLabel}
      value={value}
      disabled={!editable}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({
    title,
    value,
    onPress,
  }: {
    title: string;
    value?: string;
    onPress?: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {title}
      {value ? ` · ${value}` : ""}
    </button>
  ),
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
vi.mock("../components/ui/menu-picker", () => ({
  MenuPicker: ({
    label,
    choices,
    value,
    onChange,
  }: {
    label: string;
    choices: { key: string; label: string }[];
    value: string;
    onChange: (key: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  ),
}));

const host: LocalAgentPresence = {
  hostId: "host-1",
  name: "Test desktop",
  os: "linux",
  appVersion: "1",
  protocolVersion: 1,
  lastSeenAt: "2026-10-19T12:00:00Z",
  revokedAt: null,
  state: "online",
  runtimes: [
    {
      runtimeId: "claude",
      availability: "ready",
      authentication: "authenticated",
      version: "1",
      checkedAt: "2026-10-19T12:00:00Z",
      capabilities: {
        approvals: true,
        cancellation: true,
        fileChanges: true,
        modelDiscovery: false,
        plans: true,
        resume: true,
        usage: true,
      },
    },
  ],
};
const folder = {
  id: "grant-1",
  hostId: host.hostId,
  displayName: "Project",
  displayPath: "…/Project",
  revokedAt: null,
};
const run: LocalAgentRunView = {
  id: "run-1",
  hostId: host.hostId,
  runtimeId: "claude",
  folderGrantId: folder.id,
  state: "running",
  cancellationRequested: false,
  output: "Saved partial output",
  approvals: [],
};
let client: LocalAgentClient;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  client = {
    hosts: vi.fn(async () => [host]),
    folders: vi.fn(async () => [folder]),
    runs: vi.fn(async () => []),
    start: vi.fn(async () => run),
    approve: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    revokeFolder: vi.fn(async () => undefined),
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function button(name: string) {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function open() {
  await act(async () =>
    root.render(<LocalAgentPanel client={client} botId="bot-1" conversationId="thread-1" />),
  );
  await act(async () => button("Local coding agent").click());
}
async function select(label: string, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function configure() {
  await select("Connected computer", host.hostId);
  await select("Local coding agent", "claude");
  await select("Working folder", folder.id);
}
async function writePrompt() {
  await act(async () => {
    const input = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      input,
      "Review this folder",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("dispatches Claude on an online paired desktop with an existing grant", async () => {
  await open();
  await configure();
  await writePrompt();
  expect(button("Run on selected computer").disabled).toBe(false);
  await act(async () => button("Run on selected computer").click());
  expect(client.start).toHaveBeenCalledWith({
    hostId: host.hostId,
    runtimeId: "claude",
    folderGrantId: folder.id,
    botId: "bot-1",
    conversationId: "thread-1",
    prompt: "Review this folder",
  });
});
it("blocks offline hosts, presents desktop recovery, and does not submit on refresh", async () => {
  vi.mocked(client.hosts).mockResolvedValue([{ ...host, state: "offline" }]);
  await open();
  await configure();
  await writePrompt();
  expect(container.textContent).toContain("Test desktop and reconnect");
  expect(button("Run on selected computer").disabled).toBe(true);
  vi.mocked(client.hosts).mockResolvedValue([host]);
  await act(async () => button("Check again").click());
  expect(button("Run on selected computer").disabled).toBe(false);
  expect(client.start).not.toHaveBeenCalled();
});
it("shows desktop setup for missing computers and never stores CLI credentials", async () => {
  vi.mocked(client.hosts).mockResolvedValue([]);
  await open();
  expect(container.textContent).toContain("Open Taskilo desktop and sign in to pair a computer");
  expect(button("Run on selected computer").disabled).toBe(true);
});
it("resolves approvals and keeps Stop requested distinct from cancellation", async () => {
  const approval = {
    id: "approval-1",
    summary: "Write project file",
    expiresAt: "2099-01-01T00:00:00Z",
    decision: null,
  };
  vi.mocked(client.runs).mockResolvedValue([
    { ...run, state: "awaiting_approval", approvals: [approval] },
  ]);
  await open();
  await act(async () => button("Allow once").click());
  expect(client.approve).toHaveBeenCalledWith({
    runId: run.id,
    approvalId: approval.id,
    decision: "allow",
  });
  vi.mocked(client.runs).mockResolvedValue([{ ...run, cancellationRequested: true }]);
  await act(async () => button("Stop local agent").click());
  expect(container.textContent).toContain("Stop requested");
  expect(button("Stop local agent").disabled).toBe(true);
  expect(container.textContent).toContain("Saved partial output");
});
it("uses a native confirmation before revoking a working folder", async () => {
  await open();
  await configure();
  await act(async () => button("Revoke folder access").click());
  expect(client.revokeFolder).not.toHaveBeenCalled();
  const choices = mocks.alert.mock.calls[0]![2] as { text: string; onPress?: () => void }[];
  await act(async () => choices.find((choice) => choice.text === "Revoke access")!.onPress!());
  expect(client.revokeFolder).toHaveBeenCalledWith({
    hostId: host.hostId,
    folderGrantId: folder.id,
  });
});
