// @vitest-environment jsdom
import type { AgentSkill } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  capture: vi.fn(),
  alert: vi.fn(),
  push: vi.fn(),
  dispatch: vi.fn(),
  owner: "owner-a",
  focused: true,
  listeners: new Set<() => void>(),
}));
vi.mock("../components/bots/bot-template-icon", () => ({ BotTemplateIcon: () => null }));
vi.mock("../components/integrations/plugin-icon", () => ({ PluginIcon: () => null }));
vi.mock("../components/integrations/skill-symbol", () => ({ SkillSymbol: () => null }));
vi.mock("./inbox/last-bot", () => ({ loadLastBotId: async () => null }));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => {},
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("./notifications/live-notifications", () => ({
  resumeLiveNotifications: vi.fn(),
  stopLiveNotifications: vi.fn(),
}));
vi.mock("./notifications/watch-chat", () => ({ invalidateWatchChat: vi.fn() }));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "div",
  useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
}));
vi.mock("react-native-svg", () => ({
  default: "svg",
  Svg: "svg",
  Path: "path",
  G: "g",
  Circle: "circle",
  Rect: "rect",
  Ellipse: "ellipse",
  Defs: "defs",
  LinearGradient: "linearGradient",
  RadialGradient: "radialGradient",
  Stop: "stop",
}));
vi.mock("./api/api", () => ({
  rpc: state.rpc,
  currentApiBase: () => "https://api.example.test",
  selectedSpaceId: () => "space-a",
  captureApiRequestContext: state.capture,
}));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => state.owner,
  subscribeMobileRequestOwner: (listener: () => void) => {
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  },
}));
vi.mock("./platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("./i18n/i18n", () => ({
  t: (text: string) => text,
  useI18n: () => ({ t: (text: string) => text }),
}));
vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({ destructive: "red" }) }));
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: (factory: () => unknown) => factory(),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.push }),
  useNavigation: () => ({ dispatch: state.dispatch, setOptions: vi.fn() }),
  useFocusEffect: (callback: () => () => void) =>
    useEffect(() => (state.focused ? callback() : undefined), [callback, state.focused]),
}));
vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: () => {} }));
vi.mock("react-native", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    I18nManager: { isRTL: false },
    Platform: { OS: "ios" },
    StyleSheet: { create: (value: unknown) => value },
    Pressable: ({
      onPress,
      children,
      disabled,
    }: {
      onPress?: () => void;
      children?: ReactNode;
      disabled?: boolean;
    }) => (
      <button type="button" onClick={onPress} disabled={disabled}>
        {children}
      </button>
    ),
    View: Container,
    ScrollView: Container,
    Text: Container,
    ActivityIndicator: () => <span>Loading</span>,
    Alert: { alert: state.alert },
    TextInput: ({
      value,
      onChangeText,
      accessibilityLabel,
      editable,
      multiline,
    }: {
      value: string;
      onChangeText: (value: string) => void;
      accessibilityLabel: string;
      editable?: boolean;
      multiline?: boolean;
    }) =>
      multiline ? (
        <textarea
          aria-label={accessibilityLabel}
          readOnly={editable === false}
          value={value}
          onInput={(event) => onChangeText(event.currentTarget.value)}
        />
      ) : (
        <input
          aria-label={accessibilityLabel}
          value={value}
          onInput={(event) => onChangeText(event.currentTarget.value)}
        />
      ),
  };
});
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
  SettingsGroup: ({ label, children }: { label: string; children: ReactNode }) => (
    <section>
      <h2>{label}</h2>
      {children}
    </section>
  ),
  SettingsRow: ({
    title,
    value,
    onPress,
    disabled,
  }: {
    title: string;
    value?: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {title}
      {value}
    </button>
  ),
}));

import SkillsRoute from "../app/(settings)/skills";

const skill: AgentSkill = {
  id: "skill-a",
  name: "Recipe",
  description: "A recipe",
  content: "# Literal <script>steps</script>",
  source: "user",
  readOnly: false,
  createdAt: "",
  updatedAt: "",
};
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.owner = "owner-a";
  state.focused = true;
  state.alert.mockReset();
  state.push.mockReset();
  state.dispatch.mockReset();
  state.capture.mockReset().mockResolvedValue({
    apiBase: "https://api.example.test",
    headers: { "x-rakazo-space-id": "space-a" },
  });
  state.rpc.mockReset().mockImplementation(async (procedure: string) =>
    procedure === "agentSkills/list"
      ? [skill]
      : procedure === "marketplace/catalog"
        ? {
            entries: [
              {
                id: "pack",
                name: "writing",
                keywords: [],
                domains: [],
                description: "Writing skills",
                displayName: "Writing pack",
                source: "https://github.com/example/writing",
                skillCount: 2,
                hasConnector: false,
              },
            ],
            unavailableRegistries: [],
          }
        : [],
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
  await act(async () => root.render(<SkillsRoute />));
  await act(flush);
}
function button(label: string) {
  const result = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.startsWith(label),
  );
  if (!result) throw new Error(`Missing ${label}: ${container.textContent}`);
  return result;
}
async function click(label: string) {
  await act(async () => button(label).click());
}

it("opens skills-only packs in the native plugin view", async () => {
  await render();
  await click("Writing pack");
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/plugin",
    params: expect.objectContaining({
      name: "Writing pack",
      skillsOnly: "1",
      source: "https://github.com/example/writing",
    }),
  });
});
it("opens the native editor for a new recipe", async () => {
  await render();
  await click("New skill");
  expect(state.push).toHaveBeenCalledWith("/skill");
});
