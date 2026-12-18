import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  rpc: vi.fn(),
  options: {} as Record<string, unknown>,
  alerts: vi.fn(),
  space: 0,
  listeners: new Set<() => void>(),
}));
vi.mock("../components/native/native-segmented-control", () => ({
  NativeSegmentedControl: () => null,
}));
vi.mock("./notifications/watch-chat", () => ({ invalidateWatchChat: vi.fn() }));
vi.mock("./notifications/live-notifications", () => ({
  resumeLiveNotifications: vi.fn(),
  stopLiveNotifications: vi.fn(),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("expo-notifications", () => ({}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () => null,
  requireNativeModule: () => ({}),
}));
vi.mock("@expo/ui/community/menu", () => ({ MenuView: "div" }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));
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
vi.mock("./artifacts/artifacts", () => ({
  listSpaceArtifacts: state.list,
  matchesArtifactQuery: (item: { name: string }, query: string) => item.name.includes(query),
  mimeBadgeLabel: () => "TXT",
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useIsFocused: () => true,
    useLocalSearchParams: () => ({}),
    useRouter: () => ({ push: vi.fn() }),
    useNavigation: () => ({
      setOptions: (options: Record<string, unknown>) => {
        state.options = options;
      },
    }),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
vi.mock("./i18n/i18n", () => ({ t: translate, useI18n: () => ({ t: translate }) }));
function translate(text: string, vars?: Record<string, unknown>) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? key));
}
vi.mock("./inbox/activity", () => ({ formatActivityRelativeTime: () => "Now" }));
vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("./native/native", () => ({ native: {}, useThemedStyles: () => ({}) }));
vi.mock("../components/bots/bot-avatar", () => ({ BotAvatar: () => null }));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    View,
    ScrollView: View,
    Text: View,
    Platform: { OS: "ios" },
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: { create: (value: unknown) => value },
    ActivityIndicator: () => createElement("progress"),
    Alert: { alert: state.alerts },
    Pressable: ({
      children,
      onPress,
      onLongPress,
    }: {
      children?: ReactNode;
      onPress?: () => void;
      onLongPress?: () => void;
    }) =>
      createElement(
        "button",
        { type: "button", onClick: onPress, onContextMenu: onLongPress },
        children,
      ),
    RefreshControl: ({ onRefresh }: { onRefresh: () => void }) =>
      createElement("button", { type: "button", onClick: onRefresh }, "Refresh files"),
    FlatList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent,
      ListFooterComponent,
      refreshControl,
      onEndReached,
    }: {
      data: { id: string }[];
      renderItem: (input: { item: unknown }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      refreshControl?: ReactNode;
      onEndReached: () => void;
    }) =>
      createElement(
        "div",
        null,
        ListHeaderComponent,
        refreshControl,
        data.length
          ? data.map((item) => createElement("div", { key: item.id }, renderItem({ item })))
          : ListEmptyComponent,
        ListFooterComponent,
        createElement("button", { type: "button", onClick: onEndReached }, "More files"),
      ),
  };
});

import ArtifactsScreen from "../app/artifacts";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const file = (id: string) => ({
  id,
  name: id,
  mimeType: "text/plain",
  versionCount: 1,
  byteSize: 3,
  botId: null,
  createdAt: "2030-01-01T00:00Z",
});
const page = (ids: string[], nextCursor: string | null = null) => ({
  items: ids.map(file),
  nextCursor,
});

async function render() {
  await act(async () => {
    root.render(createElement(ArtifactsScreen));
  });
}
async function press(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );
  expect(button).toBeTruthy();
  await act(async () => {
    button!.click();
  });
}
async function remove(id: string) {
  const button = [...container.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(id),
  );
  expect(button).toBeTruthy();
  await act(async () => {
    button!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
  const actions = state.alerts.mock.lastCall?.[2] as { text: string; onPress?: () => void }[];
  await act(async () => {
    actions.find((action) => action.text === "Delete")!.onPress!();
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.space = 0;
  state.options = {};
  state.list.mockResolvedValue(page(["report"]));
  state.remove.mockResolvedValue({ ok: true });
  state.rpc.mockImplementation(async (path: string, input: unknown, options: unknown) =>
    path === "artifacts/remove" ? state.remove(input, options) : [],
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it.each(["refresh", "pagination"])("ignores a stale %s response after deletion", async (mode) => {
  state.list.mockResolvedValueOnce(page(["report"], "old-cursor"));
  await render();
  const stale = deferred<ReturnType<typeof page>>();
  state.list.mockReturnValueOnce(stale.promise);
  await press(mode === "refresh" ? "Refresh files" : "More files");
  state.list.mockResolvedValueOnce(page([]));
  await remove("report");
  expect(container.textContent).not.toContain("report");
  await act(async () => stale.resolve(page(["report"])));
  expect(container.textContent).not.toContain("report");
  expect(container.textContent).toContain("No artifacts yet");
});
it("blocks old pagination while the first refreshed page is loading", async () => {
  state.list.mockResolvedValueOnce(page(["report"], "old-cursor"));
  await render();
  const refresh = deferred<ReturnType<typeof page>>();
  state.list.mockReturnValueOnce(refresh.promise);
  await press("Refresh files");
  await press("More files");
  expect(state.list).toHaveBeenCalledTimes(2);
  await act(async () => refresh.resolve(page(["fresh"], "new-cursor")));
  state.list.mockResolvedValueOnce(page(["later"]));
  await press("More files");
  expect(state.list.mock.lastCall?.[0]).toMatchObject({ cursor: "new-cursor" });
});
it("continues an active search after a refreshed page completes", async () => {
  state.list.mockResolvedValueOnce(page(["report"], "same-cursor"));
  await render();
  state.list.mockResolvedValueOnce(page([]));
  await act(async () => {
    (
      state.options.headerSearchBarOptions as { onChangeText: (event: unknown) => void }
    ).onChangeText({ nativeEvent: { text: "needle" } });
  });
  const refresh = deferred<ReturnType<typeof page>>();
  state.list.mockReturnValueOnce(refresh.promise);
  await press("Refresh files");
  expect(state.list).toHaveBeenCalledTimes(3);
  state.list.mockResolvedValueOnce(page(["needle"]));
  await act(async () => refresh.resolve(page(["report"], "same-cursor")));
  expect(state.list).toHaveBeenCalledTimes(4);
  expect(container.textContent).toContain("needle");
});
it("ends the empty-list spinner and shows a failed read", async () => {
  state.list.mockRejectedValue(new Error("Read failed"));
  await render();
  expect(container.querySelector("progress")).toBeNull();
  expect(container.textContent).toContain("Read failed");
  await press("Refresh files");
  expect(container.querySelector("progress")).toBeNull();
  expect(container.textContent).toContain("Read failed");
});
it("pins deletion to its owner and ignores completion after a Space switch", async () => {
  await render();
  const pending = deferred<{ ok: true }>();
  state.remove.mockReturnValueOnce(pending.promise);
  await remove("report");
  expect(state.remove).toHaveBeenCalledWith(
    { artifactId: "report" },
    expect.objectContaining({
      skipSpaceAuthRecovery: true,
      requestContext: expect.objectContaining({ headers: { "x-rakazo-space-id": "space-0" } }),
    }),
  );
  state.list.mockResolvedValueOnce(page(["new-space-file"]));
  await act(async () => {
    state.space += 2;
    for (const listener of state.listeners) listener();
  });
  const calls = state.list.mock.calls.length;
  await act(async () => pending.resolve({ ok: true }));
  expect(state.list).toHaveBeenCalledTimes(calls);
  expect(container.textContent).toContain("new-space-file");
});
