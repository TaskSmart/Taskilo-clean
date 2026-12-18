// @vitest-environment jsdom
import { StackRouter } from "expo-router/build/react-navigation/routers/StackRouter";
import type { ReactNode } from "react";
import { act, createContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import PairScreen from "../../app/pair";
import { pairWithDesktopServer } from "./phone-pairing";

const pairingStack = {
  key: "test",
  type: "stack" as const,
  stale: false as const,
  routeNames: ["index", "sign-in", "pair/index"],
  routeKeySeq: 2,
  index: 1,
  routes: [
    { name: "sign-in", key: "signin" },
    { name: "pair/index", key: "pair" },
  ],
};
const scan = vi.hoisted(() => ({ data: "", replace: vi.fn(), dispatch: vi.fn() }));
vi.mock("../../components/native/code-scanner", () => ({
  CodeScanner: ({ onCode, title }: { onCode: (data: string) => void; title: string }) => (
    <button type="button" onClick={() => onCode(scan.data)}>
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
vi.mock("expo-constants", () => ({
  default: { deviceName: "iPhone", platform: { ios: { model: "iPhone 16 Pro" } } },
}));
vi.mock("../../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ replace: scan.replace }),
  useNavigation: () => ({
    getState: () => pairingStack,
    dispatch: scan.dispatch,
  }),
}));
vi.mock("expo-router/react-navigation", () => ({
  CommonActions: { reset: (payload: unknown) => ({ type: "RESET", payload }) },
}));
vi.mock("react-native", () => {
  const Wrapper = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    KeyboardAvoidingView: Wrapper,
    ScrollView: Wrapper,
    Text: Wrapper,
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (name: string) => void;
    }) => <input value={value} onInput={(e) => onChangeText(e.currentTarget.value)} />,
    View: Wrapper,
    Platform: { OS: "ios" },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/native/sheet-header", () => ({ cancelHeaderOptions: () => ({}) }));
vi.mock("../api/user-error", () => ({ errorText: vi.fn() }));
vi.mock("../native/announce", () => ({ announceToScreenReader: vi.fn() }));
vi.mock("../native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../calls/call-keyboard-context", () => ({ CallKeyboardContext: createContext(null) }));
vi.mock("../composer/incoming-share", () => ({ hasIncomingShare: () => false }));
vi.mock("../thread/send/unsent-send-warning", () => ({ confirmUnsentSendLoss: async () => true }));
vi.mock("../query/query", () => ({
  useSave: ({ save }: { save: () => Promise<void> }) => ({ run: save, pending: false }),
}));
vi.mock("./phone-pairing", () => ({ pairWithDesktopServer: vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openPairing() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<PairScreen />));
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === label);
  return { container, button, close: () => act(async () => root.unmount()) };
}

async function scanLink(data: string) {
  const screen = await openPairing();
  scan.data = data;
  await act(async () => screen.button("Scan QR code")!.click());
  return screen;
}

it("opens server settings without starting a pairing exchange", async () => {
  const { button, close } = await openPairing();
  try {
    await act(async () => button("Use a custom server")!.click());
    expect(scan.replace).toHaveBeenCalledWith("/server");
    expect(pairWithDesktopServer).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("waits for confirmation before exchanging a scanned code", async () => {
  const code = "x".repeat(40);
  const { container, button, close } = await scanLink(
    `taskilo://pair?server=https%3A%2F%2Fdesktop.example&code=${code}`,
  );
  try {
    expect(container.textContent).toContain("desktop.example");
    expect(container.textContent).not.toContain(code);
    expect(pairWithDesktopServer).not.toHaveBeenCalled();
    await act(async () => button("Connect")!.click());
    expect(pairWithDesktopServer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ server: "https://desktop.example", code }),
    );
  } finally {
    await close();
  }
});

it("explains a blocked LAN code before offering to connect", async () => {
  const { container, button, close } = await scanLink(
    `taskilo://pair?server=http%3A%2F%2F192.168.1.20%3A3100&code=${"x".repeat(40)}`,
  );
  try {
    expect(container.textContent).toContain("requires HTTPS");
    expect(container.textContent).not.toContain("same Wi-Fi");
    expect(button("Connect")).toBeUndefined();
    expect(button("Back to scanner")).toBeDefined();
  } finally {
    await close();
  }
});

it("lets the user try again without connecting to an unrelated QR destination", async () => {
  const { button, close } = await scanLink("https://unrelated.example/");
  try {
    expect(button("Scan QR code")).toBeDefined();
    expect(button("Connect")).toBeUndefined();
    expect(pairWithDesktopServer).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("shows the confirmed phone name before entering the app automatically", async () => {
  vi.useFakeTimers();
  const { container, button, close } = await scanLink(
    `taskilo://pair?server=https%3A%2F%2Fdesktop.example&code=${"x".repeat(40)}`,
  );
  try {
    const input = container.querySelector("input")!;
    expect(input.value).toBe("iPhone 16 Pro");
    await act(async () => {
      input.value = "Work phone";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Connect")!.click());
    expect(pairWithDesktopServer).toHaveBeenCalledWith(
      expect.objectContaining({ deviceName: "Work phone" }),
    );
    expect(container.textContent).toContain("Connection established");
    expect(container.textContent).toContain("Work phone");
    expect(button("Connect")).toBeUndefined();
    expect(scan.dispatch).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(scan.dispatch).toHaveBeenCalledTimes(1);
    const [action] = scan.dispatch.mock.calls[0]!;
    expect(action.target).toBe(pairingStack.key);
    // Exercise the installed router. A partial reset is silently ignored on devices.
    const result = StackRouter({ initialRouteName: "index" }).getStateForAction(
      pairingStack,
      action,
      { routeNames: pairingStack.routeNames, routeGetIdList: {} },
    );
    expect(result).toMatchObject({ state: { index: 0, routes: [{ name: "index" }] } });
  } finally {
    await close();
    vi.useRealTimers();
  }
});
