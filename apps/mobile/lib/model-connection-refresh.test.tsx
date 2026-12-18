import { i18n } from "@lingui/core";
import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ModelConnection from "../app/(settings)/model-connection";
import { closeModelConnection, openModelConnection } from "./models/model-connection-request";

i18n.load("en", {});
i18n.activate("en");

const mocks = vi.hoisted(() => ({
  requestId: "",
  header: vi.fn(),
  back: vi.fn(),
  rpc: vi.fn(),
  capture: vi.fn(),
  announce: vi.fn(),
  owner: "owner:1",
  focus: 0,
  listeners: new Set<() => void>(),
  actionSheet: vi.fn(),
  waitForOAuth: vi.fn(),
}));
vi.mock("../components/models/provider-logo", () => ({
  ProviderLogo: () => null,
  ModelIdentityLogo: () => null,
  providerLogoSource: () => undefined,
}));
vi.mock("./navigation/screen-header", () => ({ useScreenHeader: mocks.header }));
vi.mock("./platform/app-version", () => ({ analyticsAppVersion: () => undefined }));
vi.mock("./api/user-error", () => ({ errorText: (e: Error) => e.message }));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => {},
}));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("./notifications/live-notifications", () => ({
  resumeLiveNotifications: vi.fn(),
  stopLiveNotifications: vi.fn(),
}));
vi.mock("./notifications/watch-chat", () => ({ invalidateWatchChat: vi.fn() }));
vi.mock("expo-notifications", () => ({}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () => null,
  requireNativeModule: () => ({}),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));
vi.mock("./api/api", () => ({
  currentApiBase: () => "https://api.example.test",
  rpc: mocks.rpc,
  captureApiRequestContext: mocks.capture,
  selectedSpaceId: () => "space",
}));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => mocks.owner,
  subscribeMobileRequestOwner: (callback: () => void) => {
    mocks.listeners.add(callback);
    return () => mocks.listeners.delete(callback);
  },
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: mocks.back }),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ requestId: mocks.requestId }),
  useFocusEffect: (callback: () => () => void) => useEffect(callback, [callback, mocks.focus]),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("./messages/message-action-sheet", () => ({
  presentMessageActionSheet: mocks.actionSheet,
}));
vi.mock("./models/model-auth", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  waitForModelOAuth: mocks.waitForOAuth,
}));
vi.mock("./i18n/i18n", () => {
  const t = (message: string, values: Record<string, unknown> = {}) =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));
  return { t, useI18n: () => ({ t }) };
});
vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("./native/native", () => ({
  native: {},
  useMobileTokens: () => ({}),
  useResolvedAppearance: () => "light",
  useThemedStyles: (fn: () => unknown) => fn(),
}));
vi.mock("../components/model-settings-scope", () => ({ ModelSettingsScope: () => null }));
vi.mock("../components/approval-model-settings", () => ({ ApprovalModelSettings: () => null }));
vi.mock("../components/local-agent-panel", () => ({ LocalAgentPanel: () => null }));
vi.mock("../components/ui/row-accessories", () => ({ Checkmark: () => null, Chevron: () => null }));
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
vi.mock("../components/native/native-switch", () => ({ NativeSwitch: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
  SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native", () => {
  const view = ({ children }: { children?: ReactNode }) => createElement("div", {}, children);
  return {
    AccessibilityInfo: { announceForAccessibility: mocks.announce },
    ActivityIndicator: () => createElement("i", { "data-loading": true }),
    Alert: { alert: vi.fn() },
    Keyboard: { dismiss: vi.fn() },
    Linking: { openURL: vi.fn(async () => undefined) },
    Platform: { OS: "ios" },
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 390, height: 845, fontScale: 1, scale: 3 }),
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    ScrollView: view,
    View: view,
    Text: view,
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
    }: {
      children?: ReactNode;
      onPress: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) =>
      createElement(
        "button",
        { type: "button", onClick: onPress, disabled, "aria-label": accessibilityLabel },
        children,
      ),
    TextInput: ({
      value,
      editable,
      accessibilityLabel,
      onChangeText,
    }: {
      value: string;
      editable?: boolean;
      accessibilityLabel?: string;
      onChangeText: (text: string) => void;
    }) =>
      createElement("input", {
        value,
        disabled: editable === false,
        "aria-label": accessibilityLabel,
        onInput: (event: { currentTarget: HTMLInputElement }) =>
          onChangeText(event.currentTarget.value),
        onChange: () => undefined,
      }),
  };
});
const me = {
  userId: "user",
  spaceId: "space",
  defaultProvider: "openai-compatible",
  defaultModel: "model",
};
const catalog = [
  {
    provider: "openai-compatible",
    id: "model",
    label: "Compatible",
    providerName: "Compatible",
    auth: "api-key",
    maxTokens: 8192,
  },
];
const saved = {
  id: "work",
  label: "Work",
  provider: "openai-compatible",
  modelId: "model",
  baseUrl: "https://models.example.test/v1",
  hasKey: true,
  maxTokens: 8192,
};

describe("native saved model connection refresh", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockReset();
    mocks.owner = "owner:1";
    mocks.focus = 0;
    mocks.requestId = openModelConnection({
      provider: "openai-compatible",
      target: { scope: "account" },
      makeDefault: false,
      credentialId: null,
    });
    mocks.capture.mockResolvedValue({
      apiBase: "https://api.example.test",
      headers: { "x-rakazo-space-id": "space" },
      sessionGeneration: 1,
    });
    mocks.waitForOAuth.mockResolvedValue({ status: "ready" });
    mocks.rpc.mockImplementation(async (path: string) => {
      if (path === "me") return me;
      if (path === "models/list") return catalog;
      if (path === "models/credentials" || path === "models/backups") return [];
      if (path === "models/connect" || path === "models/finishOAuth") return saved;
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    closeModelConnection(mocks.requestId);
    vi.unstubAllGlobals();
  });
  const render = () => act(async () => root.render(<ModelConnection />));
  function button(label: string) {
    const result = [...host.querySelectorAll("button")].find((row) => row.textContent === label);
    expect(result, label).toBeDefined();
    return result!;
  }
  async function click(label: string) {
    await act(async () => button(label).click());
  }
  async function enter(label: string, value: string) {
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      expect(input, label).not.toBeNull();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function prepare() {
    await render();
    await enter("OpenAI-compatible server URL", saved.baseUrl);
    await enter("Model id", "model");
  }
  it("adopts a persisted connection when refresh fails and reuses its ID on retry", async () => {
    await prepare();
    const original = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === "models/credentials") throw new Error("refresh unavailable");
      return original(path, ...args);
    });
    await click("Save");
    expect(button("Disconnect")).toBeDefined();
    expect(host.textContent).toContain("refresh unavailable");
    expect(mocks.announce).not.toHaveBeenCalledWith("Could not connect this provider");
    await click("Save");
    const writes = mocks.rpc.mock.calls.filter(([path]) => path === "models/connect");
    expect(writes).toHaveLength(2);
    expect(writes[1]?.[1]).toMatchObject({ credentialId: saved.id });
    expect(writes[0]?.[2]).toMatchObject({
      requestContext: expect.objectContaining({ apiBase: "https://api.example.test" }),
      skipSpaceAuthRecovery: true,
    });
  });
  it("does not allow an older focus load to replace a saved connection or its refresh error", async () => {
    await prepare();
    const stale = deferred<unknown[]>();
    const original = mocks.rpc.getMockImplementation()!;
    let reads = 0;
    mocks.rpc.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === "models/credentials") {
        if (++reads === 1) return stale.promise;
        throw new Error("refresh unavailable");
      }
      return original(path, ...args);
    });
    mocks.focus++;
    await render();
    await click("Save");
    await act(async () => stale.resolve([]));
    expect(button("Disconnect")).toBeDefined();
    expect(host.textContent).toContain("refresh unavailable");
  });
  it("retains a completed subscription connection when its follow-up refresh fails", async () => {
    const provider = "openai-codex";
    closeModelConnection(mocks.requestId);
    mocks.requestId = openModelConnection({
      provider,
      target: { scope: "account" },
      makeDefault: false,
      credentialId: null,
    });
    let completed = false;
    mocks.rpc.mockImplementation(async (path: string) => {
      if (path === "me") return { ...me, defaultProvider: provider };
      if (path === "models/list")
        return [{ ...catalog[0], provider, auth: "oauth", signIn: "device-code" }];
      if (path === "models/credentials") {
        if (completed) throw new Error("refresh unavailable");
        return [];
      }
      if (path === "models/backups") return [];
      if (path === "models/beginOAuth")
        return {
          loginId: "login",
          mode: "device-code",
          userCode: "TEST",
          verificationUri: "https://auth.example.test",
          expiresInSeconds: 600,
        };
      if (path === "models/finishOAuth") {
        completed = true;
        return { ...saved, provider, label: "Subscription" };
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    await render();
    await click("Sign in");
    expect(button("Disconnect")).toBeDefined();
    expect(host.textContent).toContain("refresh unavailable");
    const finish = mocks.rpc.mock.calls.find(([path]) => path === "models/finishOAuth");
    expect(finish?.[2]).toMatchObject({
      requestContext: expect.objectContaining({ apiBase: "https://api.example.test" }),
      skipSpaceAuthRecovery: true,
    });
    expect(mocks.announce).not.toHaveBeenCalledWith("Could not start sign-in");
  });

  it("suppresses an obsolete refresh failure after a newer focus load succeeds", async () => {
    await prepare();
    const stale = deferred<unknown[]>();
    const original = mocks.rpc.getMockImplementation()!;
    let reads = 0;
    mocks.rpc.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === "models/credentials")
        return ++reads === 1 ? stale.promise : [{ ...saved, label: "Latest" }];
      return original(path, ...args);
    });
    await click("Save");
    mocks.focus++;
    await render();
    await act(async () => stale.reject(new Error("obsolete refresh error")));
    expect(mocks.header.mock.lastCall?.[0].title).toContain("Latest");
    expect(host.textContent).not.toContain("obsolete refresh error");
    expect(mocks.announce).not.toHaveBeenCalledWith("obsolete refresh error");
  });

  it("closes a saved connection on owner change without sending the draft to the new account", async () => {
    await prepare();
    const original = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (path: string, ...args: unknown[]) =>
      path === "models/credentials" ? [saved] : original(path, ...args),
    );
    await click("Save");
    expect(button("Disconnect")).toBeDefined();
    mocks.rpc.mockClear();
    await act(async () => {
      mocks.owner = "owner:2";
      mocks.listeners.forEach((listener) => {
        listener();
      });
    });
    expect(mocks.back).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain("Disconnect");
    expect(host.querySelector("input")).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("ignores a completed save from an earlier server/login/Space generation", async () => {
    await prepare();
    const pending = deferred<typeof saved>();
    const original = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (path: string, ...args: unknown[]) =>
      path === "models/connect" ? pending.promise : original(path, ...args),
    );
    await click("Save");
    await act(async () => {
      mocks.owner = "owner:2";
      mocks.listeners.forEach((listener) => {
        listener();
      });
    });
    await act(async () => pending.resolve(saved));
    expect(
      [...host.querySelectorAll("button")].some((row) => row.textContent === "Disconnect"),
    ).toBe(false);
    expect(mocks.announce).not.toHaveBeenCalledWith("Saved.");
  });
});
