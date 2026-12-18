// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, useContext, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/thread",
  params: { botId: "bot-a" },
  space: "space-a" as string | null,
  width: 1200,
  hidden: false,
  fold: false,
  listeners: new Set<() => void>(),
  dismiss: vi.fn(),
  choose: vi.fn(),
  hide: vi.fn(),
}));
vi.mock("expo-router", () => ({
  usePathname: () => state.pathname,
  useGlobalSearchParams: () => state.params,
  useRouter: () => ({ dismissTo: state.dismiss }),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: state.width, height: 900 }),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({
      children,
      accessibilityRole,
      onAccessibilityAction,
    }: {
      children?: ReactNode;
      accessibilityRole?: string;
      onAccessibilityAction?(event: { nativeEvent: { actionName: string } }): void;
    }) => (
      <button
        type="button"
        data-resize={accessibilityRole === "adjustable" ? "true" : undefined}
        onClick={() => onAccessibilityAction?.({ nativeEvent: { actionName: "increment" } })}
      >
        {children}
      </button>
    ),
  },
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const chain = {
        enabled: () => chain,
        runOnJS: () => chain,
        activeOffsetX: () => chain,
        onStart: () => chain,
        onUpdate: () => chain,
        onEnd: () => chain,
      };
      return chain;
    },
  },
}));
vi.mock("./api/api", () => ({
  selectedSpaceId: () => state.space,
  subscribeSpaceSelection: (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("./native/native", () => ({ useMobileTokens: () => ({ border: "gray" }) }));
vi.mock("./layout/split-view", async () => {
  const actual = await vi.importActual<typeof import("./layout/split-view")>("./layout/split-view");
  return {
    ...actual,
    chooseInboxWidth: state.choose,
    setInboxHidden: state.hide,
    useSplitView: () => ({
      split: state.width >= 600,
      inboxShown: !state.hidden || state.fold,
      inboxWidth: state.fold ? 465 : 320,
      foldGap: state.fold ? 21 : 0,
      foldActive: state.fold,
      windowWidth: state.width,
    }),
  };
});
vi.mock("./layout/fold-regions", () => ({ useFoldRegions: () => [] }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));

import { SplitFrame } from "../components/split-frame";
import { PaneLayoutContext } from "./pane-layout";

let host: HTMLDivElement,
  root: ReturnType<typeof createRoot>,
  mounted = 0,
  unmounted = 0;
function StackProbe() {
  const pane = useContext(PaneLayoutContext);
  useEffect(() => {
    mounted++;
    return () => {
      unmounted++;
    };
  }, []);
  return (
    <span data-testid="stack">
      {pane?.width}:{String(pane?.inboxBeside)}
    </span>
  );
}
function draw() {
  return act(async () =>
    root.render(
      <SplitFrame inbox={() => <span data-testid="inbox">Inbox</span>}>
        <StackProbe />
      </SplitFrame>,
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.pathname = "/thread";
  state.params = { botId: "bot-a" };
  state.space = "space-a";
  state.width = 1200;
  state.hidden = false;
  state.fold = false;
  mounted = 0;
  unmounted = 0;
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(state.listeners.size).toBe(0);
  vi.unstubAllGlobals();
});

it("keeps the stack and draft mounted through phone, tablet, hidden and folded layouts", async () => {
  await draw();
  expect(host.textContent).toContain("880:true");
  const stack = host.querySelector('[data-testid="stack"]');
  state.width = 390;
  await draw();
  expect(host.querySelector('[data-testid="inbox"]')).toBeNull();
  expect(host.textContent).toContain("390:false");
  state.width = 1200;
  state.hidden = true;
  await draw();
  expect(host.textContent).toContain("1200:false");
  state.fold = true;
  await draw();
  expect(host.textContent).toContain("714:true");
  expect(host.querySelector('[data-resize="true"]')).toBeNull();
  expect(host.querySelector('[data-testid="stack"]')).toBe(stack);
  expect({ mounted, unmounted }).toEqual({ mounted: 1, unmounted: 0 });
});
it("closes an old Space route synchronously and captures a later same-path chat correctly", async () => {
  await draw();
  state.space = "space-b";
  act(() => {
    for (const fn of state.listeners) fn();
  });
  expect(state.dismiss).toHaveBeenCalledExactlyOnceWith("/");
  state.params = { botId: "bot-b" };
  await draw();
  act(() => {
    for (const fn of state.listeners) fn();
  });
  expect(state.dismiss).toHaveBeenCalledTimes(1);
  state.space = "space-c";
  act(() => {
    for (const fn of state.listeners) fn();
  });
  expect(state.dismiss).toHaveBeenCalledTimes(2);
});
it("leaves full-window routes and narrow phones without the inbox pane", async () => {
  state.pathname = "/computer";
  await draw();
  expect(host.querySelector('[data-testid="inbox"]')).toBeNull();
  state.pathname = "/";
  await draw();
  expect(state.hide).toHaveBeenCalledWith(false);
  expect(host.querySelector('[data-testid="inbox"]')).not.toBeNull();
  expect(state.dismiss).not.toHaveBeenCalled();
});
it("supports accessible resizing within the chat minimum width", async () => {
  await draw();
  await act(async () => (host.querySelector('[data-resize="true"]') as HTMLElement).click());
  expect(state.choose).toHaveBeenCalledWith(344);
});
