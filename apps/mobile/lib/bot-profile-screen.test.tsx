// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BotProfileScreen from "../app/bot-profile";
import { BotMemberPicker } from "../components/bots/bot-member-picker";
import type { MobileBot } from "./api/api";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  notify: vi.fn(),
  reload: vi.fn(),
  profile: {} as Record<string, unknown>,
}));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("./notifications/watch-chat", () => ({ invalidateWatchChat: vi.fn() }));
vi.mock("./notifications/live-notifications", () => ({
  resumeLiveNotifications: vi.fn(),
  stopLiveNotifications: vi.fn(),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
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
vi.mock("./query/screen-query", () => ({
  useScreenQuery: (read: { meta: { rpc: { proc: string } } }) => ({
    data:
      read.meta.rpc.proc === "bots/get"
        ? mocks.profile.bot
        : read.meta.rpc.proc === "computer/status"
          ? mocks.profile.computer
          : null,
    isFetchedAfterMount: true,
    isError: Boolean(mocks.profile.error),
    error: mocks.profile.error ? new Error(String(mocks.profile.error)) : null,
    refetch: mocks.reload,
  }),
}));
vi.mock("./routines/routine-store", () => ({
  useBotRoutines: () => ({ routines: [{ active: true }, { active: true }] }),
}));
vi.mock("./bots/bot-setting", () => ({
  useNotifyOnFinish: () => ({ value: true, set: mocks.notify }),
}));
vi.mock("expo-router", () => ({
  useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: vi.fn() }),
  useNavigationContainerRef: () => ({ current: null }),
  useLocalSearchParams: () => ({ botId: "bot-a" }),
  useRouter: () => ({ push: mocks.push }),
  Stack: { Screen: () => null },
}));
vi.mock("./i18n/i18n", () => {
  const t = (message: string, values: Record<string, unknown> = {}) =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
  return { t, useI18n: () => ({ t }) };
});
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: (fn: () => unknown) => fn(),
  useMobileTokens: () => ({ foreground: "black" }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ left: 0, right: 0 }),
}));
vi.mock("../components/bots/bot-avatar", () => ({ BotAvatar: () => <i /> }));
vi.mock("../components/native/glass-title", () => ({ glassHeaderOptions: () => ({}) }));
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
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({
    title,
    value,
    onPress,
  }: {
    title: string;
    value?: string;
    onPress: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {title}
      {value ? `: ${value}` : ""}
    </button>
  ),
  SettingsSwitch: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: boolean;
    onChange: (next: boolean) => void;
  }) => (
    <input
      aria-label={label}
      type="checkbox"
      checked={value}
      onChange={(event) => onChange(event.target.checked)}
    />
  ),
  useStackedSettings: () => false,
}));
vi.mock("../components/native/native-switch", () => ({
  NativeSwitch: ({
    value,
    disabled,
    onValueChange,
    accessibilityLabel,
  }: {
    value: boolean;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
    accessibilityLabel: string;
  }) => (
    <input
      aria-label={accessibilityLabel}
      type="checkbox"
      checked={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.checked)}
    />
  ),
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    TextInput: "input",
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    Platform: { OS: "ios" },
    ScrollView: View,
    View,
    Text: View,
    useWindowDimensions: () => ({ width: 390 }),
    StyleSheet: { create: (s: unknown) => s },
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
    }: {
      children: ReactNode;
      onPress: () => void;
      disabled?: boolean;
      accessibilityLabel: string;
    }) => (
      <button type="button" aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
        {children}
      </button>
    ),
  };
});
describe("native bot profile navigation", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    root = createRoot(host);
    mocks.profile = {
      bot: { id: "bot-a", name: "Ada", notifyOnFinish: true },
      computer: { state: "running" },
      error: null,
    };
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  async function render() {
    await act(async () => root.render(createElement(BotProfileScreen)));
  }
  it("opens each bot destination and forwards notification changes", async () => {
    await render();
    for (const [label, pathname, params] of [
      ["Edit", "/bot-settings", { botId: "bot-a" }],
      ["Routines: 2 on", "/routines", { botId: "bot-a", name: "Ada" }],
      ["Artifacts", "/artifacts", { botId: "bot-a" }],
      ["Computer: Running", "/computer", { botId: "bot-a", name: "Ada" }],
      ["Pages", "/pages", { botId: "bot-a" }],
      ["Meetings", "/meetings", { botId: "bot-a" }],
    ] as const) {
      const button = [...host.querySelectorAll("button")].find((row) => row.textContent === label);
      expect(button).toBeDefined();
      act(() => button!.click());
      expect(mocks.push).toHaveBeenLastCalledWith({ pathname, params });
    }
    act(() => host.querySelector<HTMLInputElement>("input")!.click());
    expect(mocks.notify).toHaveBeenCalledWith(false);
  });
  it("retries an initial failure without exposing unavailable bot actions", async () => {
    mocks.profile = { ...mocks.profile, bot: null, error: "Offline" };
    await render();
    expect(host.textContent).toContain("Offline");
    expect(host.textContent).not.toContain("Edit");
    expect(host.querySelector("button")?.textContent).toBe("Retry");
    act(() => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(mocks.reload).toHaveBeenCalledOnce();
  });
  it("keeps profile and group membership controls independent", async () => {
    const open = vi.fn();
    const change = vi.fn();
    await act(async () =>
      root.render(
        createElement(BotMemberPicker, {
          bots: [{ id: "bot-a", name: "Ada" }] as MobileBot[],
          selected: ["bot-a"],
          onChange: change,
          onOpenBot: open,
        }),
      ),
    );
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Ada"]')!.click());
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "bot-a" }));
    expect(change).not.toHaveBeenCalled();
    expect(host.querySelector("button input")).toBeNull();
    act(() => host.querySelector<HTMLInputElement>("input")!.click());
    expect(change).toHaveBeenCalledWith([]);
    expect(open).toHaveBeenCalledOnce();
  });
  it("prevents opening a profile or changing membership while saving", async () => {
    const open = vi.fn();
    const change = vi.fn();
    await act(async () =>
      root.render(
        createElement(BotMemberPicker, {
          bots: [{ id: "bot-a", name: "Ada" }] as MobileBot[],
          selected: ["bot-a"],
          onChange: change,
          onOpenBot: open,
          disabled: true,
        }),
      ),
    );
    act(() => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Ada"]')!.click();
      host.querySelector<HTMLInputElement>("input")!.click();
    });
    expect(open).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });
});
