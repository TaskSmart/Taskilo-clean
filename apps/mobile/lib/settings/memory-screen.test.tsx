// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";

import type { ReactNode } from "react";

import { act, createElement } from "react";

import { createRoot } from "react-dom/client";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  space: 0,
  listeners: new Set<() => void>(),
  alerts: vi.fn(),
  focus: () => {},
  change: (_text: string) => {},
}));

vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: vi.fn() }));

import MemoryScreen from "../../app/(settings)/memory";

const note = {
  id: "note",
  path: "facts.md",
  scope: "user",
  botId: null,
  content: "before",
  revision: 3,
  updatedAt: "2026-11-13T00:00:00Z",
};

vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));

vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({ destructive: "#f00" }) }));

vi.mock("../native/native", () => ({
  native: {},
  useMobileTokens: () => ({ destructive: "#f00" }),
  useThemedStyles: (create: () => unknown) => create(),
}));

vi.mock("../api/api", () => ({
  currentApiEndpointGeneration: () => 1,
  currentSpaceSelectionGeneration: () => state.space,
  subscribeApiBase: () => () => {},
  subscribeSpaceSelection: (listener: () => void) => {
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  },
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => `space-${state.space}`,
  captureApiRequestContext: async (spaceId?: string) => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    endpointGeneration: 1,
    headers: { "x-rakazo-space-id": spaceId ?? `space-${state.space}` },
  }),
  rpc: state.rpc,
}));

vi.mock("../api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => undefined,
}));

vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useLocalSearchParams: () => ({}),
    useNavigation: () => ({ dispatch: vi.fn() }),
    usePreventRemove: vi.fn(),
    useFocusEffect: (callback: () => void) =>
      useEffect(() => {
        state.focus = callback;
        callback();
      }, [callback]),
  };
});

vi.mock("../i18n/i18n", () => ({ t: translate, useI18n: () => ({ t: translate }) }));

function translate(text: string) {
  return text;
}

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({ title, onPress }: { title: string; onPress?: () => void }) => (
    <button type="button" aria-label={title} onClick={onPress}>
      {title}
    </button>
  ),
}));

vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));

vi.mock("react-native", () => {
  const Surface = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    View: Surface,
    ScrollView: Surface,
    Text: Surface,
    ActivityIndicator: () => null,
    Alert: { alert: state.alerts },
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (text: string) => void;
    }) => {
      state.change = onChangeText;
      return createElement("textarea", { value, readOnly: true });
    },

    RefreshControl: ({ onRefresh }: { onRefresh: () => void }) => (
      <button type="button" aria-label="Refresh" onClick={onRefresh} />
    ),
    StyleSheet: { create: (styles: unknown) => styles },
  };
});

let container: HTMLDivElement;

let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.rpc.mockReset();
  state.space = 0;
  state.listeners.clear();
  state.rpc.mockImplementation(async (proc, input) =>
    proc === "me"
      ? { memoryEditingAvailable: true }
      : proc === "memory/update"
        ? { ...note, content: input.content, revision: 4 }
        : [note],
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

async function press(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );
  expect(button).toBeTruthy();
  await act(async () => button?.click());
}

it("edits and trims a note using the revision and captured Space", async () => {
  await render();
  await press("facts.md");
  act(() => state.change(""));
  await press("Save");
  expect(state.rpc).toHaveBeenCalledWith(
    "memory/update",
    { documentId: "note", content: "", expectedRevision: 3 },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.querySelector("textarea")?.value).toBe("");
});

it("keeps a conflicted edit until the user chooses the latest version", async () => {
  await render();
  await press("facts.md");
  act(() => state.change("my edit"));
  state.rpc.mockImplementation(async (proc) => {
    if (proc === "memory/update") throw Object.assign(new Error("conflict"), { status: 409 });
    return [{ ...note, content: "bot changed", revision: 4 }];
  });
  await press("Save");
  expect(container.querySelector("textarea")?.value).toBe("my edit");
  const buttons = state.alerts.mock.lastCall?.[2] as Array<{
    text: string;
    onPress?: () => void;
  }>;
  act(() => buttons.find((button) => button.text === "Use latest")?.onPress?.());
  expect(container.querySelector("textarea")?.value).toBe("bot changed");
});

it("clears the editor and ignores a late save after a Space switch", async () => {
  await render();
  await press("facts.md");
  act(() => state.change("old edit"));
  const finishGate = deferred<unknown>();
  state.rpc.mockImplementation(async (proc) => {
    return proc === "memory/update"
      ? finishGate.promise
      : proc === "me"
        ? { memoryEditingAvailable: true }
        : [];
  });
  await press("Save");
  await act(async () => {
    state.space += 2;
    for (const listener of state.listeners) listener();
  });
  expect(container.querySelector("textarea")).toBeNull();
  await act(async () => finishGate.resolve({ ...note, content: "old edit", revision: 4 }));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("Nothing remembered yet");
});

it("saves the current draft when explicitly overwriting a conflict", async () => {
  await render();
  await press("facts.md");
  act(() => state.change("first draft"));
  state.rpc.mockImplementation(async (proc, input) => {
    if (proc === "memory/update") {
      if (input.expectedRevision === 3) throw Object.assign(new Error("conflict"), { status: 409 });
      return { ...note, content: input.content, revision: 5 };
    }
    return [{ ...note, content: "bot changed", revision: 4 }];
  });
  await press("Save");
  const buttons = state.alerts.mock.lastCall?.[2] as Array<{
    text: string;
    onPress?: () => void;
  }>;
  act(() => state.change("current draft"));
  await act(async () => buttons.find((button) => button.text === "Save mine")?.onPress?.());
  expect(state.rpc).toHaveBeenLastCalledWith(
    "memory/update",
    { documentId: "note", content: "current draft", expectedRevision: 4 },
    expect.anything(),
  );
  expect(container.querySelector("textarea")?.value).toBe("current draft");
});

it("requires confirmation before deleting a note and pins its revision", async () => {
  await render();
  await press("facts.md");
  await press("Delete");
  expect(state.rpc).not.toHaveBeenCalledWith("memory/remove", expect.anything(), expect.anything());
  const buttons = state.alerts.mock.lastCall?.[2] as Array<{
    text: string;
    onPress?: () => void;
  }>;
  await act(async () => buttons.find((button) => button.text === "Delete")?.onPress?.());
  expect(state.rpc).toHaveBeenLastCalledWith(
    "memory/remove",
    { documentId: "note", expectedRevision: 3 },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("Nothing remembered yet");
});

it("keeps a changed note on screen if deletion conflicts", async () => {
  await render();
  await press("facts.md");
  state.rpc.mockRejectedValueOnce(Object.assign(new Error("This note changed"), { status: 409 }));
  await press("Delete");
  const buttons = state.alerts.mock.lastCall?.[2] as Array<{
    text: string;
    onPress?: () => void;
  }>;
  await act(async () => buttons.find((button) => button.text === "Delete")?.onPress?.());
  expect(container.querySelector("textarea")?.value).toBe("before");
  expect(container.textContent).toContain("This note changed");
});

async function settle() {
  await act(flush);
}

async function render() {
  await act(async () => root.render(<MemoryScreen />));
  await settle();
}

it("lists the space's shared notes and opens one in the editor", async () => {
  const notes = [
    { ...note, id: "index-1", path: "MEMORY.md", content: "" },
    { ...note, id: "team-1", path: "team.md", content: "x" },
  ];
  state.rpc.mockImplementation(async (proc) =>
    proc === "me" ? { memoryEditingAvailable: true } : notes,
  );
  await render();
  expect(state.rpc).toHaveBeenCalledWith(
    "memory/list",
    { scope: "user" },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.textContent).toContain("MEMORY.md");
  await press("team.md");
  expect(container.querySelector("textarea")?.value).toBe("x");
});

it("says when nothing is remembered, and retries a failed load", async () => {
  const list = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
  state.rpc.mockImplementation(async (proc) =>
    proc === "me" ? { memoryEditingAvailable: true } : list(),
  );
  await render();
  expect(container.textContent).toContain("offline");
  await press("Refresh");
  await settle();
  expect(container.textContent).toContain("Nothing remembered yet");
  expect(container.textContent).not.toContain("offline");
});

it("keeps the newest list when an earlier load finishes last", async () => {
  const finishFirst = deferred<unknown[]>();
  const list = vi
    .fn()
    .mockResolvedValueOnce([{ ...note, id: "old", path: "deleted.md" }])
    .mockReturnValueOnce(finishFirst.promise)
    .mockResolvedValueOnce([]);
  state.rpc.mockImplementation(async (proc) =>
    proc === "me" ? { memoryEditingAvailable: true } : list(),
  );
  await render();
  await press("Refresh");
  await act(async () => state.focus());
  await settle();
  expect(container.textContent).toContain("Nothing remembered yet");
  await act(async () => finishFirst.resolve([{ ...note, id: "old", path: "deleted.md" }]));
  await settle();
  expect(container.textContent).not.toContain("deleted.md");
});
