// @vitest-environment jsdom
import type { LocalAgentClient, LocalAgentRunView } from "@rakazo/chat-ui/local-agent";
import { publishLocalAgentEvent } from "@rakazo/chat-ui/local-agent";
import type { LocalAgentPresence } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalAgentPanel } from "./LocalAgentPanel";

vi.mock("../lib/local-agent-client", () => ({ localAgentClient: {} }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((out, part, index) => out + (index ? String(values[index - 1]) : "") + part, ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  OptionSelect: ({
    options,
    onValueChange,
    size: _size,
    ...props
  }: Omit<ComponentProps<"select">, "size"> & {
    size?: string;
    options: { value: string; label: string; disabled?: boolean }[];
    onValueChange: (value: string) => void;
  }) => (
    <select {...props} onChange={(event) => onValueChange(event.currentTarget.value)}>
      {options.map((item) => (
        <option key={item.value} value={item.value} disabled={item.disabled}>
          {item.label}
        </option>
      ))}
    </select>
  ),
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
}));

const host: LocalAgentPresence = {
  hostId: "host-1",
  name: "Test computer",
  os: "linux",
  appVersion: "1",
  protocolVersion: 1,
  state: "online",
  lastSeenAt: "2026-10-19T12:00:00Z",
  revokedAt: null,
  runtimes: [
    {
      runtimeId: "codex",
      availability: "ready",
      version: "1.0",
      authentication: "authenticated",
      checkedAt: "2026-10-19T12:00:00Z",
      capabilities: {
        resume: true,
        cancellation: true,
        approvals: true,
        modelDiscovery: false,
        plans: true,
        fileChanges: true,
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
  runtimeId: "codex",
  folderGrantId: folder.id,
  state: "running",
  cancellationRequested: false,
  output: "Partial output",
  approvals: [],
};
let client: LocalAgentClient;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = {
    hosts: vi.fn(async () => [host]),
    folders: vi.fn(async () => [folder]),
    runs: vi.fn(async () => []),
    start: vi.fn(async () => run),
    cancel: vi.fn(async () => undefined),
    approve: vi.fn(async () => undefined),
    revokeFolder: vi.fn(async () => undefined),
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.rakazoDesktop;
  vi.unstubAllGlobals();
});
async function open() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <LocalAgentPanel client={client} botId="bot-1" conversationId="thread-1" />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    const details = container.querySelector("details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle", { bubbles: true }));
  });
}
function button(name: string) {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function select(index: number, value: string) {
  await act(async () => {
    const input = container.querySelectorAll("select")[index]!;
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function prompt(text = "Inspect this project") {
  await act(async () => {
    const input = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("pairs through desktop when no computers exist, with no browser setup commands", async () => {
  vi.mocked(client.hosts).mockResolvedValue([]);
  await open();
  expect(container.textContent).toContain("Open Taskilo desktop and sign in to pair a computer");
  expect(button("Run on selected computer").disabled).toBe(true);
  expect(client.start).not.toHaveBeenCalled();
});

it("uses the scoped desktop bridge to pair and approve a native folder", async () => {
  const pair = vi.fn(async () => ({
    status: "online" as const,
    deviceId: host.hostId,
    message: null,
  }));
  const selectFolder = vi.fn(async () => ({
    id: folder.id,
    hostId: host.hostId,
    displayName: folder.displayName,
  }));
  window.rakazoDesktop = {
    platform: "darwin",
    localAgent: {
      state: async () => ({ status: "online", deviceId: host.hostId, message: null }),
      pair,
      refresh: async () => ({ status: "online", deviceId: host.hostId, message: null }),
      selectFolder,
    },
  } as unknown as typeof window.rakazoDesktop;
  vi.mocked(client.hosts).mockResolvedValueOnce([]).mockResolvedValue([host]);
  vi.mocked(client.folders).mockResolvedValue([]);
  await open();
  await act(async () => button("Pair this computer").click());
  expect(pair).toHaveBeenCalledWith(null);
  await select(0, host.hostId);
  await act(async () => button("Choose folder on this computer").click());
  expect(selectFolder).toHaveBeenCalledWith({ botId: "bot-1", spaceId: null });
});

it("requires explicit folder selection and sends only the paired computer and grant IDs", async () => {
  await open();
  await select(0, host.hostId);
  await prompt();
  expect(container.textContent).toContain("Ready");
  expect(button("Run on selected computer").disabled).toBe(true);
  await select(2, folder.id);
  expect(container.textContent).toContain("Read and write");
  expect(button("Run on selected computer").disabled).toBe(false);
  await act(async () => button("Run on selected computer").click());
  expect(client.start).toHaveBeenCalledWith({
    botId: "bot-1",
    conversationId: "thread-1",
    hostId: host.hostId,
    runtimeId: "codex",
    folderGrantId: folder.id,
    prompt: "Inspect this project",
  });
});

it("blocks offline and stale hosts, restores readiness after an explicit refresh, and never replays", async () => {
  vi.mocked(client.hosts).mockResolvedValue([{ ...host, state: "offline" }]);
  await open();
  await select(0, host.hostId);
  await select(2, folder.id);
  await prompt();
  expect(container.textContent).toContain("reconnect it to run local tasks");
  expect(button("Run on selected computer").disabled).toBe(true);
  vi.mocked(client.hosts).mockResolvedValue([host]);
  await act(async () => button("Check again").click());
  expect(button("Run on selected computer").disabled).toBe(false);
  vi.mocked(client.hosts).mockRejectedValueOnce(new Error("Network unavailable"));
  await act(async () => button("Check again").click());
  expect(button("Run on selected computer").disabled).toBe(true);
  expect(client.start).not.toHaveBeenCalled();
});

it("routes missing authentication and CLI repair back to the selected desktop", async () => {
  vi.mocked(client.hosts).mockResolvedValue([
    { ...host, runtimes: [{ ...host.runtimes[0]!, authentication: "unauthenticated" }] },
  ]);
  await open();
  await select(0, host.hostId);
  await select(2, folder.id);
  await prompt();
  expect(container.textContent).toContain("Sign in required");
  expect(container.textContent).toContain("using Taskilo desktop");
  expect(container.querySelector("a")?.href).toBe("https://developers.openai.com/codex/cli/");
  expect(button("Run on selected computer").disabled).toBe(true);
});

it("uses one-time approval decisions and treats cancellation as a request until confirmed", async () => {
  const approval = {
    id: "approval-1",
    summary: "Write a file",
    expiresAt: "2099-01-01T00:00:00Z",
    decision: null,
  };
  vi.mocked(client.runs).mockResolvedValue([
    { ...run, state: "awaiting_approval", approvals: [approval] },
  ]);
  await open();
  await act(async () => button("Deny").click());
  expect(client.approve).toHaveBeenCalledWith({
    runId: run.id,
    approvalId: approval.id,
    decision: "deny",
  });
  vi.mocked(client.runs).mockResolvedValue([{ ...run, cancellationRequested: true }]);
  await act(async () => button("Stop local agent").click());
  expect(client.cancel).toHaveBeenCalledWith({ runId: run.id });
  expect(container.textContent).toContain("Stop requested");
  expect(container.textContent).toContain("Partial output");
  expect(button("Stop local agent").disabled).toBe(true);
});

it("never offers stale approvals and preserves interrupted output with a duplication warning", async () => {
  vi.mocked(client.runs).mockResolvedValue([
    {
      ...run,
      state: "interrupted",
      approvals: [
        {
          id: "approval-1",
          summary: "Write a file",
          expiresAt: "2000-01-01T00:00:00Z",
          decision: null,
        },
      ],
    },
  ]);
  await open();
  expect(container.textContent).toContain("No action was approved");
  expect(container.textContent).toContain("changes may already have been made");
  expect(container.textContent).toContain("Partial output");
  expect(container.querySelectorAll("button")).not.toContainEqual(
    expect.objectContaining({ textContent: "Allow once" }),
  );
  expect(client.approve).not.toHaveBeenCalled();
});

it("confirms grant revocation and invalidates the selected folder", async () => {
  await open();
  await select(0, host.hostId);
  await select(2, folder.id);
  await act(async () => button("Revoke folder access").click());
  expect(client.revokeFolder).not.toHaveBeenCalled();
  vi.mocked(client.folders).mockResolvedValue([]);
  await act(async () => button("Revoke access").click());
  expect(client.revokeFolder).toHaveBeenCalledWith({
    hostId: host.hostId,
    folderGrantId: folder.id,
  });
  expect(button("Run on selected computer").disabled).toBe(true);
});

it("preserves the prompt after a lost response and never automatically retries", async () => {
  await open();
  await select(0, host.hostId);
  await select(2, folder.id);
  await prompt();
  vi.mocked(client.start).mockRejectedValue(new Error("Response lost"));
  await act(async () => button("Run on selected computer").click());
  expect(container.textContent).toContain("Request status is unknown");
  expect(container.querySelector("textarea")?.value).toBe("Inspect this project");
  expect(button("Run on selected computer").disabled).toBe(true);
  await act(async () => button("Check again").click());
  expect(client.start).toHaveBeenCalledTimes(1);
});

it("requires acknowledgement before switching the native-session scope", async () => {
  vi.mocked(client.runs).mockResolvedValue([{ ...run, state: "completed" }]);
  vi.mocked(client.hosts).mockResolvedValue([
    host,
    { ...host, hostId: "host-2", name: "Other desktop" },
  ]);
  await open();
  await select(0, "host-2");
  expect(container.querySelector("select")?.value).toBe(host.hostId);
  expect(container.textContent).toContain("starts a new agent session");
  await act(async () => button("Start a fresh session").click());
  expect(container.querySelector("select")?.value).toBe("host-2");
  expect(container.querySelectorAll("select")[2]?.value).toBe("");
  expect(client.start).not.toHaveBeenCalled();
});

it("renders normalized live approvals once and ignores events from other conversations", async () => {
  vi.mocked(client.runs).mockResolvedValue([run]);
  await open();
  const event = {
    threadId: "other-thread",
    payload: {
      localAgent: {
        type: "approval.requested",
        runId: run.id,
        hostId: run.hostId,
        runtimeId: run.runtimeId,
        sequence: 1,
        timestamp: "2026-10-19T12:00:00Z",
        payload: {
          approvalId: "live-approval",
          action: "destructive_file",
          summary: "Delete fixture file",
          expiresAt: "2099-01-01T00:00:00Z",
        },
      },
    },
  };
  await act(async () => publishLocalAgentEvent(event));
  expect(container.textContent).not.toContain("Delete fixture file");
  await act(async () => {
    publishLocalAgentEvent({ ...event, threadId: "thread-1" });
    publishLocalAgentEvent({ ...event, threadId: "thread-1" });
  });
  expect(container.textContent?.match(/Delete fixture file/g)).toHaveLength(1);
  await act(async () => button("Allow once").click());
  expect(client.approve).toHaveBeenCalledWith({
    runId: run.id,
    approvalId: "live-approval",
    decision: "allow",
  });
  expect(container.textContent).toContain("Allowed once");
});
