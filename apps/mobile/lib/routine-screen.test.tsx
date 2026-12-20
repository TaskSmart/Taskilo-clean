import { deferred, flush } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  params: { botId: "bot-1", botName: "Bot", routineId: "routine-1" as string | undefined },
  alerts: vi.fn(),
  back: vi.fn(),
  push: vi.fn(),
  setParams: vi.fn(),
  prevent: vi.fn(),
  signals: new Map<string, () => unknown>(),
  blur: () => {},
  space: 0,
  listeners: new Set<() => void>(),
}));
vi.mock("../components/native/glass-icon-button", () => ({
  GlassIconButton: ({
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
  }) => createElement("button", { type: "button", onClick: onPress, disabled }, accessibilityLabel),
}));
vi.mock("./api/roster-signals", () => ({
  useSpaceChanges: (topic: string, run: () => unknown) => {
    state.signals.set(topic, run);
  },
}));
vi.mock("../components/bots/bot-email", () => ({ useBotEmail: () => ({}) }));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPickerMenu: ({
    children,
    choices,
    onChange,
  }: {
    children: ReactNode;
    choices: { key: string; label: string }[];
    onChange: (key: string) => void;
  }) =>
    createElement(
      "div",
      null,
      children,
      ...choices.map(({ key, label }) =>
        createElement("button", { type: "button", key, onClick: () => onChange(key) }, label),
      ),
    ),
}));
vi.mock("../components/ui/growing-text-input", () => ({
  GrowingTextInput: ({
    label,
    ...props
  }: {
    label: string;
    value: string;
    onChangeText: (v: string) => void;
  }) => textField({ ...props, accessibilityLabel: label }),
}));
vi.mock("../components/cards/run-error-sheet", () => ({
  useRunError: () => null,
  RunErrorSheet: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
}));
vi.mock("../components/routines/routine-end-date", () => ({ RoutineEndDate: () => null }));
vi.mock("./api/api", () => ({
  rpc: state.rpc,
  captureApiRequestContext: async () => ({
    apiBase: "https://api.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": `space-${state.space}` },
  }),
  currentApiBase: () => "https://api.test",
  selectedSpaceId: () => `space-${state.space}`,
  currentApiEndpointGeneration: () => 1,
  subscribeApiBase: () => () => {},
  currentSpaceSelectionGeneration: () => state.space,
  subscribeSpaceSelection: (fn: () => void) => {
    state.listeners.add(fn);
    return () => {
      state.listeners.delete(fn);
    };
  },
}));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => {},
}));
vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: state.prevent }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    Stack: {
      Screen: ({
        options,
      }: {
        options: { headerLeft?: () => ReactNode; headerRight?: () => ReactNode };
      }) => createElement("div", null, options.headerLeft?.(), options.headerRight?.()),
    },
    useIsFocused: () => true,
    useLocalSearchParams: () => state.params,
    useRouter: () => ({ back: state.back, push: state.push, setParams: state.setParams }),
    useNavigation: () => ({ dispatch: vi.fn() }),
    useFocusEffect: (cb: () => (() => void) | undefined) =>
      useEffect(() => {
        const cleanup = cb();
        if (cleanup) state.blur = cleanup;
        return cleanup;
      }, [cb]),
  };
});
vi.mock("./i18n/i18n", () => ({
  t: translate,
  getActiveUiLocale: () => "en",
  useDateLocale: () => "en-US",
  dateLocaleForUi: () => "en-US",
  useI18n: () => ({ t: translate }),
}));
function translate(text: string, values?: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_match, key: string) => values?.[key] ?? `{${key}}`);
}
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: () => ({}),
  useMobileTokens: () => ({}),
  useResolvedAppearance: () => "light",
}));
vi.mock("./messages/message-action-sheet", () => ({ presentMessageActionSheet: vi.fn() }));
vi.mock("../components/native/glass-title", () => ({ glassHeaderOptions: () => ({}) }));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    onPress,
    disabled,
    busy,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    busy?: boolean;
  }) =>
    createElement(
      "button",
      { type: "button", disabled: disabled || busy, onClick: onPress },
      label,
    ),
}));
vi.mock("../components/routines/routine-schedule-editor", () => ({
  RoutineScheduleEditor: () => null,
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  SettingsSwitch: () => null,
  SettingsInputRow: textField,
  SettingsLabel: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  SettingsRow: ({
    title,
    detail,
    value,
    onPress,
  }: {
    title: string;
    detail?: string;
    value?: string;
    onPress?: () => void;
  }) =>
    onPress
      ? createElement("button", { type: "button", onClick: onPress }, title, detail, value)
      : createElement("div", null, title, detail, value),
}));
function textField({
  value,
  onChangeText,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (v: string) => void;
  accessibilityLabel: string;
}) {
  return createElement("textarea", {
    value,
    "aria-label": accessibilityLabel,
    onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
  });
}
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Platform: { OS: "ios" },
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    View,
    ScrollView: View,
    Text: View,
    ActivityIndicator: () => createElement("progress"),
    Alert: { alert: state.alerts },
    BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
    TextInput: textField,
  };
});

vi.mock("../components/routines/routine-list", () => ({
  RoutineList: ({
    routines,
    error,
    busy,
    onToggle,
    onDelete,
  }: {
    routines: { id: string; name: string; active: boolean }[];
    error: string | null;
    busy: boolean;
    onToggle: (routine: unknown, active: boolean) => void;
    onDelete: (routine: unknown) => void;
  }) =>
    createElement(
      "div",
      null,
      error,
      ...routines.map((row) =>
        createElement(
          "div",
          { key: row.id },
          row.name,
          createElement(
            "button",
            { type: "button", disabled: busy, onClick: () => onToggle(row, !row.active) },
            row.active ? "Pause" : "Resume",
          ),
          createElement(
            "button",
            { type: "button", disabled: busy, onClick: () => onDelete(row) },
            "Delete routine",
          ),
        ),
      ),
    ),
}));

import RoutineScreen from "../app/routine";
import RoutineRunsScreen from "../app/routine-runs";
import RoutinesScreen from "../app/routines";
import { queryClient } from "./query/query";

const routine = {
  id: "routine-1",
  botId: "bot-1",
  name: "Morning",
  eventFilters: {},
  prompt: "Check releases",
  crons: ["0 9 * * *"],
  active: true,
  timezone: "UTC",
  modelProvider: null,
  modelId: null,
  modelCredentialId: null,
  thinkingLevel: null,
};
let container: HTMLDivElement, root: ReturnType<typeof createRoot>;

async function press(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );
  expect(button, text).toBeTruthy();
  await act(async () => {
    button!.click();
  });
  await settle();
}
async function write(label: string, value: string) {
  const input = container.querySelector(`textarea[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function settle() {
  await act(async () => {
    await flush();
  });
}
async function mount(Screen: typeof RoutineScreen) {
  await act(async () => {
    root.render(createElement(Screen));
  });
  await settle();
}
async function render() {
  await mount(RoutineScreen);
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.rpc.mockReset();
  state.signals.clear();
  queryClient.clear();
  state.space = 0;
  state.params.routineId = "routine-1";
  state.rpc.mockImplementation(async (proc, input) =>
    proc === "routines/list"
      ? [routine]
      : proc === "me"
        ? { timezone: "Asia/Tokyo" }
        : proc === "routines/update"
          ? { ...routine, ...input }
          : proc === "routines/create"
            ? { ...routine, ...input, id: "new-routine" }
            : [],
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});
it("edits only the changed field and keeps the captured account/Space", async () => {
  await render();
  await press("Edit routine");
  await write("Name", "Evening");
  await press("Save");
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/update",
    { routineId: "routine-1", name: "Evening" },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.querySelector("textarea")).toBeNull();
});
it("creates a routine using the account timezone", async () => {
  state.params.routineId = undefined;
  await render();
  await write("Name", "New routine");
  await write("Instruction", "Check feeds");
  await press("Add schedule");
  await press("Save");
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/create",
    expect.objectContaining({ timezone: "Asia/Tokyo", crons: ["0 9 * * *"], name: "New routine" }),
    expect.anything(),
  );
  expect(state.setParams).toHaveBeenCalledWith({ routineId: "new-routine" });
});
it("preserves a draft when saving fails", async () => {
  await render();
  await press("Edit routine");
  await write("Name", "Draft title");
  state.rpc.mockRejectedValueOnce(new Error("Save failed"));
  await press("Save");
  expect(
    (container.querySelector('textarea[aria-label="Name"]') as HTMLTextAreaElement).value,
  ).toBe("Draft title");
  expect(container.textContent).toContain("Save failed");
});
it("does not pop another screen if deletion finishes after leaving", async () => {
  await render();
  await press("Edit routine");
  const pending = deferred<{ ok: true }>();
  state.rpc.mockImplementation(async (proc) => (proc === "routines/remove" ? pending.promise : []));
  await press("Delete routine");
  const actions = state.alerts.mock.lastCall?.[2] as { text: string; onPress?: () => void }[];
  await act(async () => actions.find((action) => action.text === "Delete")!.onPress!());
  act(() => state.blur());
  await act(async () => pending.resolve({ ok: true }));
  expect(state.back).not.toHaveBeenCalled();
});
it("ignores an old save completion after a Space change", async () => {
  await render();
  await press("Edit routine");
  await write("Name", "Old draft");
  const pending = deferred<typeof routine>();
  state.rpc.mockImplementation(async (proc) =>
    proc === "routines/update"
      ? pending.promise
      : proc === "routines/list"
        ? [{ ...routine, prompt: "New Space" }]
        : [],
  );
  await press("Save");
  await act(async () => {
    state.space += 2;
    for (const listener of state.listeners) listener();
  });
  await act(async () => pending.resolve({ ...routine, prompt: "Old Space" }));
  await settle();
  expect(container.textContent).toContain("New Space");
  expect(container.textContent).not.toContain("Old Space");
});
it("opens history on the selected routine", async () => {
  await render();
  await press("Run history");
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/routine-runs",
    params: { routineId: "routine-1", botName: "Bot" },
  });
});

it("loads native history and only links runs with a delivered message", async () => {
  const common = {
    botId: "bot-1",
    groupId: null,
    createdAt: "2030-01-01T09:00:00Z",
    startedAt: null,
    completedAt: null,
    status: "completed",
  };
  state.rpc.mockResolvedValue({
    runs: [
      { ...common, id: "silent", messageId: null },
      { ...common, id: "reply", messageId: "message-1", groupId: "group-1" },
    ],
    nextCursor: null,
  });
  await mount(RoutineRunsScreen);
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/history",
    { routineId: "routine-1", limit: 5 },
    expect.objectContaining({
      requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }),
    }),
  );
  expect(container.textContent).toContain("No reply");
  const links = [...container.querySelectorAll("button")];
  expect(links).toHaveLength(1);
  await act(async () => links[0]!.click());
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/group-thread",
    params: { groupId: "group-1", messageId: "message-1" },
  });
});
it("discards native history pagination that finishes after refresh", async () => {
  const common = {
    botId: "bot-1",
    groupId: null,
    createdAt: "2030-01-01T09:00:00Z",
    startedAt: null,
    completedAt: null,
    messageId: null,
  };
  state.rpc.mockResolvedValueOnce({
    runs: [{ ...common, id: "old", status: "failed" }],
    nextCursor: { id: "old", createdAt: common.createdAt },
  });
  await mount(RoutineRunsScreen);
  const pending = deferred<unknown>();
  state.rpc.mockReturnValueOnce(pending.promise);
  await press("Load older runs");
  state.rpc.mockResolvedValueOnce({
    runs: [{ ...common, id: "fresh", status: "completed" }],
    nextCursor: null,
  });
  await act(async () => {
    void state.signals.get("runs")!();
  });
  await settle();
  await act(async () =>
    pending.resolve({ runs: [{ ...common, id: "stale", status: "cancelled" }], nextCursor: null }),
  );
  expect(container.textContent).toContain("No reply");
  expect(container.textContent).not.toContain("Load older runs");
  expect(container.textContent).not.toContain("Cancelled");
  expect(container.textContent).not.toContain("Failed");
});
it("keeps a failed history page retryable", async () => {
  state.rpc.mockRejectedValueOnce(new Error("Read failed"));
  await mount(RoutineRunsScreen);
  expect(container.textContent).toContain("Could not load run history");
  expect(container.querySelector("progress")).toBeNull();
  state.rpc.mockResolvedValueOnce({ runs: [], nextCursor: null });
  await press("Try again");
  expect(container.textContent).not.toContain("Could not load run history");
  expect(container.textContent).toContain("No runs yet");
});

it("retries Run now with the same nonce after an uncertain response", async () => {
  await render();
  state.rpc.mockRejectedValueOnce(new Error("Network interrupted"));
  await press("Run now");
  const attempt = state.rpc.mock.calls.find((call) => call[0] === "routines/testRun")![1];
  state.rpc.mockResolvedValueOnce({ runId: "run-1" });
  await press("Run now");
  const calls = state.rpc.mock.calls.filter((call) => call[0] === "routines/testRun");
  expect(calls).toHaveLength(2);
  expect(calls[1]![1]).toEqual(attempt);
  expect(attempt.clientNonce).toBeTruthy();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/routine-runs",
    params: { routineId: "routine-1", botName: "Bot" },
  });
});

it("pauses a routine in the list using the captured account and Space", async () => {
  await mount(RoutinesScreen);
  await press("Pause");
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/update",
    { routineId: "routine-1", active: false },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.textContent).toContain("Resume");
});
it("keeps a routine visible after a failed list mutation", async () => {
  await mount(RoutinesScreen);
  state.rpc.mockRejectedValueOnce(new Error("Write failed"));
  await press("Pause");
  expect(container.textContent).toContain("Morning");
  expect(state.alerts).toHaveBeenCalledWith("Could not update routine", "Write failed");
  expect(container.textContent).toContain("Pause");
});
it("ignores a list refresh that finishes after confirmed deletion", async () => {
  await mount(RoutinesScreen);
  const pending = deferred<unknown>();
  state.rpc.mockReturnValueOnce(pending.promise);
  await act(async () => {
    void state.signals.get("routines")!();
  });
  await press("Delete routine");
  expect(state.rpc.mock.calls.filter((call) => call[0] === "routines/remove")).toHaveLength(0);
  const choices = state.alerts.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  await act(async () => choices.find((choice) => choice.text === "Delete")!.onPress!());
  await settle();
  expect(container.textContent).not.toContain("Morning");
  await act(async () => pending.resolve([routine]));
  expect(container.textContent).not.toContain("Morning");
});
it("does not apply a list mutation result to a newly selected Space", async () => {
  await mount(RoutinesScreen);
  const pending = deferred<unknown>();
  state.rpc.mockReturnValueOnce(pending.promise);
  await press("Pause");
  state.rpc.mockResolvedValueOnce([{ ...routine, name: "New Space" }]);
  await act(async () => {
    state.space += 1;
    for (const listener of state.listeners) listener();
  });
  await act(async () => pending.resolve({ ...routine, name: "Old Space", active: false }));
  await settle();
  expect(container.textContent).toContain("New Space");
  expect(container.textContent).not.toContain("Old Space");
});

function respondRoutine(saved: typeof routine & Record<string, unknown>) {
  state.rpc.mockImplementation(async (proc, input) =>
    proc === "routines/list"
      ? [saved]
      : proc === "me"
        ? { timezone: "Asia/Tokyo" }
        : proc === "routines/update"
          ? { ...saved, ...input }
          : [],
  );
}

it("replaces a saved watch with a schedule only after explicit removal and Save", async () => {
  respondRoutine({
    ...routine,
    crons: [],
    watch: {
      kind: "http",
      url: "https://example.com/status",
      everyMinutes: 15,
      loud: false,
    },
  });
  await render();
  await press("Edit routine");
  expect(container.textContent).not.toContain("Add schedule");
  await press("Remove When something changes");
  expect(container.textContent).toContain("Add schedule");
  expect(state.rpc.mock.calls.filter(([proc]) => proc === "routines/update")).toHaveLength(0);
  await press("Save");
  expect(container.textContent).toContain("Add a trigger to run this routine.");
  expect(state.rpc.mock.calls.filter(([proc]) => proc === "routines/update")).toHaveLength(0);
  await press("Add schedule");
  await press("Save");
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/update",
    { routineId: "routine-1", watch: null, crons: ["0 9 * * *"] },
    { requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }) },
  );
  expect(container.querySelector("textarea")).toBeNull();
});

it("saves only the selected web trigger removals while preserving the others", async () => {
  respondRoutine({
    ...routine,
    webhookEnabled: true,
    githubEnabled: true,
    messageProvider: "slack",
  });
  await render();
  await press("Edit routine");
  await press("Remove Webhook");
  await press("Remove Slack message");
  expect(container.textContent).toContain("Remove Git event");
  await press("Save");
  expect(state.rpc).toHaveBeenCalledWith(
    "routines/update",
    { routineId: "routine-1", webhookEnabled: false, messageProvider: null },
    expect.anything(),
  );
  expect(container.textContent).toContain("Git event");
  expect(container.textContent).not.toContain("Webhook");
  expect(container.textContent).not.toContain("Slack message");
});

it("discards pending trigger removals when editing is cancelled", async () => {
  respondRoutine({ ...routine, webhookEnabled: true });
  await render();
  await press("Edit routine");
  await press("Remove Webhook");
  await press("Cancel");
  expect(container.querySelector("textarea")).toBeNull();

  await press("Edit routine");
  expect(container.textContent).toContain("Remove Webhook");
  expect(state.rpc.mock.calls.filter(([proc]) => proc === "routines/update")).toHaveLength(0);
});
