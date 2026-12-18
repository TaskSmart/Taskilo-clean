// @vitest-environment jsdom

import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  avatarIdentitySeed,
  organicAvatarPath,
  seededLogoAvatarColor,
  shippedBotAvatarShapePath,
  superbotAvatarSvg,
  TASKILO_REPLY_BEAT_MS,
  taskiloBotAvatarSvg,
} from "@rakazo/core";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { lightTokens, tokensForAppearance } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act, createElement, useRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarScreenFocus } from "../../lib/bots/avatar-life";
import { mobileLogoAvatarActivity } from "../../lib/bots/logo-avatar-activity";
import type { BotAvatarProps } from "./bot-avatar";
import { BotAvatar } from "./bot-avatar";
import { BotLookPicker } from "./bot-look-picker";

const nativeProps = vi.hoisted(() => [] as Array<() => Record<string, unknown>>);
const mobileTokens = vi.hoisted(() => ({ current: undefined as ColorTokens | undefined }));
const nativeMotion = vi.hoisted(() => ({
  reduced: true,
  replyElapsed: undefined as number | undefined,
  styles: [] as Array<() => { transform: unknown[] }>,
  timings: [] as number[],
}));

vi.mock("../ui/menu-picker", () => ({
  MenuPicker: ({ label, value }: { label: string; value: string }) =>
    createElement("span", { "aria-label": label }, value),
}));

vi.mock("react-native", () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
  View: ({
    children,
    accessibilityLabel,
    style,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    style?: { borderColor?: string; backgroundColor?: string };
  }) =>
    createElement(
      "div",
      {
        "aria-label": accessibilityLabel,
        "data-border": style?.borderColor,
        "data-background": style?.backgroundColor,
      },
      children,
    ),
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
  Pressable: ({
    children,
    onPress,
    accessible,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessible?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean };
    disabled?: boolean;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        onClick: onPress,
        disabled,
        role: accessibilityRole,
        "aria-label": accessibilityLabel,
        "aria-checked": accessibilityState?.checked,
        "data-accessible": String(accessible),
      },
      children,
    ),
  Image: ({ source }: { source: { uri: string } }) => createElement("img", { src: source.uri }),
}));

vi.mock("react-native-reanimated", () => {
  const passthrough = ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    default: {
      View: passthrough,
      createAnimatedComponent: (component: unknown) => component,
    },
    cancelAnimation: () => undefined,
    Easing: { linear: (value: number) => value, inOut: (value: unknown) => value, cubic: 0 },
    ReduceMotion: { Never: "never" },
    withSpring: (value: unknown) => value,
    useAnimatedProps: (sample: () => Record<string, unknown>) => {
      nativeProps.push(sample);
      return {};
    },
    useDerivedValue: (sample: () => unknown) => ({ value: sample() }),
    useAnimatedStyle: (sample: () => { transform: unknown[] }) => {
      nativeMotion.styles.push(sample);
      return {};
    },
    useReducedMotion: () => nativeMotion.reduced,
    useSharedValue: <T,>(value: T) => useRef({ value }).current,
    withRepeat: (value: unknown) => value,
    withTiming: (value: unknown, options?: { duration: number }) => {
      const duration = options?.duration ?? 0;
      nativeMotion.timings.push(duration);
      if (value === TASKILO_REPLY_BEAT_MS && nativeMotion.replyElapsed !== undefined) {
        return nativeMotion.replyElapsed;
      }
      return value === 1 && duration > 0 && duration < 1000 ? 0.4 : value;
    },
  };
});

vi.mock("react-native-svg", () => {
  const element =
    (tag: string) =>
    ({
      children,
      ...props
    }: {
      children?: ReactNode;
      d?: string;
      fill?: string;
      stopColor?: string;
    }) =>
      createElement(
        tag,
        { "data-d": props.d, "data-fill": props.fill, "data-stop-color": props.stopColor },
        children,
      );
  return {
    default: element("svg"),
    SvgXml: ({ xml }: { xml: string }) => createElement("div", { "data-robot-svg": xml }),
    Ellipse: element("ellipse"),
    G: element("g"),
    Path: element("path"),
    Rect: element("rect"),
    Defs: element("defs"),
    ClipPath: element("clipPath"),
    Mask: element("mask"),
    LinearGradient: element("linearGradient"),
    RadialGradient: element("radialGradient"),
    Stop: element("stop"),
  };
});

vi.mock("../native/native-symbol", () => ({
  NativeSymbol: ({ color }: { color: string }) => createElement("i", { "data-color": color }),
}));
vi.mock("../../lib/native/native", () => ({
  useMobileTokens: () =>
    mobileTokens.current ?? {
      background: "#FFF",
      foreground: "#141414",
      sidebar: "#F1F1F1",
      border: "#CCCCCC",
      workingDot: "#3FA266",
      secondary: "#7676801F",
    },
}));

describe("BotAvatar", () => {
  it("renders the thinking pose only while the production mobile store has a genuine marker", () => {
    mobileLogoAvatarActivity.hydrate("native-test", {
      threadId: "native-thread",
      cursor: 0,
      botId: "bot-1",
      run: { id: "native-run", botId: "bot-1", status: "running", trigger: "user" },
    });
    const view = render("#10B981::shape_0", "rakazo");
    const rest = robotArtwork(view);
    const send = (seq: number, thinking: boolean) =>
      act(() =>
        mobileLogoAvatarActivity.apply("native-test", {
          threadId: "native-thread",
          seq,
          botId: "bot-1",
          runId: "native-run",
          type: "thread.meta",
          payload: { activity: { thinking } },
        }),
      );
    send(1, true);
    expect(robotArtwork(view)).not.toBe(rest);
    send(2, false);
    expect(robotArtwork(view)).toBe(rest);
  });

  it("uses the same shared seed colour as SSR for a bot without a saved colour", () => {
    const node = render("", "rakazo");
    expect(robotArtwork(node)).toContain(`fill="${seededLogoAvatarColor("bot-1")}"`);
  });
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.unstubAllGlobals();
    nativeProps.length = 0;
    nativeMotion.reduced = true;
    nativeMotion.replyElapsed = undefined;
    nativeMotion.styles.length = 0;
    nativeMotion.timings.length = 0;
    mobileLogoAvatarActivity.clear();
    mobileTokens.current = undefined;
  });

  function mount(element: ReactNode) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(element));
    return container;
  }

  function render(
    color: string,
    avatarSet?: "organic" | "rakazo",
    props: Partial<BotAvatarProps> = {},
    focused = true,
  ) {
    const avatar = (
      <BotAvatar color={color} avatarSet={avatarSet} identity="bot-1" size={42} {...props} />
    );
    return mount(
      focused ? (
        avatar
      ) : (
        <AvatarScreenFocus navigation={{ isFocused: () => false, addListener: () => () => {} }}>
          {avatar}
        </AvatarScreenFocus>
      ),
    );
  }

  const robotArtwork = (view: HTMLElement) =>
    view.querySelector("[data-robot-svg]")?.getAttribute("data-robot-svg") ?? "";

  const bodies = (view: HTMLElement) =>
    Array.from(view.querySelectorAll("path"), (path) => path.dataset.d);

  it("keeps a saved legacy look on recolor and offers only current accessories", () => {
    const i18n = setupI18n({ locale: "en", messages: { en: {} } });
    const onChange = vi.fn();
    const view = mount(
      <I18nProvider i18n={i18n}>
        <BotLookPicker
          onAvatarSetChange={vi.fn()}
          value="#FF781C::taskilo_relay"
          avatarSet="rakazo"
          onChange={onChange}
        />
      </I18nProvider>,
    );
    expect(view.querySelectorAll('button[aria-label^="Type "]')).toHaveLength(0);
    const crown = view.querySelector<HTMLButtonElement>('button[aria-label="Crown"]')!;
    const blue = view.querySelector<HTMLButtonElement>('button[aria-label="Cobalt Blue"]')!;
    expect(robotArtwork(crown)).toBe(taskiloBotAvatarSvg("#FF781C", "echo-flat-crown-friendly"));
    expect(onChange).not.toHaveBeenCalled();
    act(() => blue.click());
    expect(onChange).toHaveBeenLastCalledWith("#2A92FE::taskilo_relay");
    act(() => crown.click());
    expect(onChange).toHaveBeenLastCalledWith("#FF781C::taskilo_echo-flat-crown-friendly");
  });

  it("preserves the 3D style and personality when switching accessories on mobile", () => {
    const i18n = setupI18n({ locale: "en", messages: { en: {} } });
    const onChange = vi.fn();
    const view = mount(
      <I18nProvider i18n={i18n}>
        <BotLookPicker
          onAvatarSetChange={vi.fn()}
          value="#FF781C::taskilo_echo-3d-none-playful"
          avatarSet="rakazo"
          onChange={onChange}
        />
      </I18nProvider>,
    );
    const headphones = view.querySelector<HTMLButtonElement>('button[aria-label="Headphones"]')!;
    act(() => headphones.click());
    expect(onChange).toHaveBeenCalledWith("#FF781C::taskilo_echo-3d-headphones-playful");
  });

  it("picks the Original heart from the same twelve shapes as web", () => {
    const i18n = setupI18n({ locale: "en", messages: { en: {} } });
    const onChange = vi.fn();
    const view = mount(
      <I18nProvider i18n={i18n}>
        <BotLookPicker
          onAvatarSetChange={vi.fn()}
          value="#FF781C"
          avatarSet="organic"
          onChange={onChange}
        />
      </I18nProvider>,
    );
    expect(view.querySelectorAll('button[aria-label^="Shape "]')).toHaveLength(12);
    const heart = view.querySelector<HTMLButtonElement>('button[aria-label="Shape 12"]')!;
    expect(robotArtwork(heart)).toBe(superbotAvatarSvg("#FF781C", "heart", 11));
    act(() => heart.click());
    expect(onChange).toHaveBeenCalledWith("#FF781C::shape_11");
  });

  it("preserves the shared native tap reactions on the Rakazo set", () => {
    nativeMotion.reduced = false;
    const view = render("#3EC5A8::shape_0", "rakazo", { pokeable: true, motion: "running" });
    const button = view.querySelector("button");
    expect(button).not.toBeNull();
    expect(button!.dataset.accessible).toBe("false");
    act(() => button!.click());
    expect(nativeMotion.timings.filter((ms) => ms < 1000)).toEqual([800]);
    expect(nativeMotion.styles.at(-1)!().transform).not.toEqual([
      { translateY: 0 },
      { rotate: "0deg" },
      { scaleY: 1 },
    ]);
    act(() => button!.click());
    expect(nativeMotion.timings.filter((ms) => ms < 1000)).toEqual([800, 700]);
    // The taps reuse the one long avatar clock instead of starting another.
    expect(nativeMotion.timings.filter((ms) => ms >= 1000)).toEqual([24 * 60 * 60 * 1000]);
  });

  it("settles an active tap when reduced motion becomes enabled", () => {
    nativeMotion.reduced = false;
    const view = render("#3EC5A8::shape_0", "rakazo", { pokeable: true, motion: "running" });
    act(() => view.querySelector("button")!.click());
    nativeMotion.reduced = true;
    act(() =>
      root?.render(
        <BotAvatar
          color="#3EC5A8::shape_0"
          avatarSet="rakazo"
          identity="bot-1"
          size={42}
          status="running"
          pokeable
          motion="running"
        />,
      ),
    );
    expect(nativeMotion.styles.at(-1)!().transform).toEqual([
      { translateY: 0 },
      { rotate: "0deg" },
      { scaleY: 1 },
    ]);
  });

  it.each(["reduced", "offscreen", "static"])("keeps tap motion still when %s", (condition) => {
    nativeMotion.reduced = condition === "reduced";
    const view = render(
      "#3EC5A8::shape_0",
      "rakazo",
      { pokeable: true, motion: condition === "static" ? "static" : "running" },
      condition !== "offscreen",
    );
    const button = view.querySelector("button");
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(nativeMotion.timings.filter((ms) => ms > 0 && ms < 1000)).toEqual([]);
  });

  it("draws a plain-colour bot with the organic body for its identity", () => {
    const view = render("#3EC5A8");
    expect(bodies(view)).toEqual([organicAvatarPath(avatarIdentitySeed("bot-1"))]);
    // A pale body keeps dark eyes on a light page, the same as a group title's still faces.
    expect(Array.from(view.querySelectorAll("rect"), (eye) => eye.dataset.fill)).toEqual([
      "#141414",
      "#141414",
    ]);
    expect(view.querySelector("img")).toBeNull();
    expect(view.querySelector("ellipse")).toBeNull();
  });

  it("keeps a picture", () => {
    const view = render("data:image/png;base64,abc");
    expect(view.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,abc");
    expect(bodies(view)).toEqual([]);
  });

  it("keeps a shape picked in Avatar Studio", () => {
    const view = render("#8B5CF6::shape_3");
    expect(bodies(view)).toEqual([shippedBotAvatarShapePath(3)]);
    // Studio shapes wear the same bar eyes as organic bodies.
    expect(view.querySelectorAll("rect")).toHaveLength(2);
    expect(view.querySelector("ellipse")).toBeNull();
  });
  it("draws a bot with a saved color as the Taskilo bookmark", () => {
    const view = render("#3EC5A8", "rakazo");
    expect(robotArtwork(view)).toBe(taskiloBotAvatarSvg("#3EC5A8", "bookmark"));
    expect(view.querySelector("img, image")).toBeNull();
  });

  it("keeps a custom picture when the stored set is Rakazo", () => {
    const view = render("data:image/png;base64,abc", "rakazo");
    expect(view.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,abc");
    expect(bodies(view)).toEqual([]);
  });

  it("draws the Taskilo type mapped from a saved shape index", () => {
    const view = render("#8B5CF6::shape_11", "rakazo");
    expect(robotArtwork(view)).toBe(taskiloBotAvatarSvg("#A97EFE", "cap"));
  });
  it("updates native SVG hosts with finite six-value matrices", () => {
    render("#3EC5A8::shape_0", "rakazo");
    const updates = nativeProps.map((sample) => sample());
    const matrices = updates.flatMap((update) =>
      Array.isArray(update.matrix) ? [update.matrix] : [],
    );
    expect(matrices).toHaveLength(5);
    for (const matrix of matrices) {
      expect(matrix).toHaveLength(6);
      expect(matrix.every(Number.isFinite)).toBe(true);
    }
    expect(updates.every((update) => !("transform" in update))).toBe(true);
  });

  it("keeps eyes legible on a saved dark body in the light theme", () => {
    const view = render("#101014::shape_0", "rakazo");
    expect(robotArtwork(view).match(/<circle[^>]+>/g)).toEqual([
      expect.stringContaining(`fill="${lightTokens.background}"`),
      expect.stringContaining(`fill="${lightTokens.background}"`),
    ]);
  });

  it("animates a replying Taskilo avatar without a motion override", () => {
    nativeMotion.reduced = false;
    nativeMotion.replyElapsed = TASKILO_REPLY_BEAT_MS * 0.31;
    mobileLogoAvatarActivity.hydrate("native-test", {
      threadId: "native-thread",
      cursor: 0,
      botId: "bot-1",
      run: { id: "native-run", botId: "bot-1", status: "running", trigger: "user" },
    });
    const view = render("#FF781C::taskilo_bookmark", "rakazo");
    expect(nativeMotion.timings.every((duration) => duration > 1_000)).toBe(true);
    act(() =>
      mobileLogoAvatarActivity.apply("native-test", {
        threadId: "native-thread",
        seq: 1,
        botId: "bot-1",
        runId: "native-run",
        type: "thread.progress",
        payload: { shown: true, streaming: true, text: "A reply" },
      }),
    );
    expect(view.querySelectorAll("ellipse")).toHaveLength(2);
    expect(nativeMotion.timings.some((duration) => duration >= 24_000)).toBe(true);
    expect(nativeMotion.timings.some((duration) => duration > 0 && duration <= 360)).toBe(true);
    const updates = nativeProps.map((sample) => sample());
    expect(updates.some(({ ry }) => typeof ry === "number" && ry > 0)).toBe(true);
    expect(
      updates.some(({ matrix }) => Array.isArray(matrix) && matrix[0] === 1 && matrix[3] < 1),
    ).toBe(true);
    expect(
      updates.some(({ matrix }) => Array.isArray(matrix) && matrix[0] < 1 && matrix[5] < -6),
    ).toBe(true);
  });

  it.each([
    ["light", "data:image/png;base64,abc"],
    ["dark", "data:image/png;base64,abc"],
    ["light", "#3EC5A8"],
    ["dark", "#3EC5A8"],
  ] as const)("draws the muted badge with the %s theme tokens for %s", (appearance, color) => {
    const tokens = tokensForAppearance(appearance);
    mobileTokens.current = tokens;
    const badge = render(color, undefined, { muted: true }).querySelector<HTMLElement>(
      '[aria-label="Notifications silenced"]',
    );
    // An opaque backing keeps the picture from showing through the translucent fill.
    expect(badge?.dataset).toMatchObject({
      border: tokens.background,
      background: tokens.background,
    });
    expect(badge?.querySelector<HTMLElement>("div")?.dataset.background).toBe(tokens.secondary);
    expect(badge?.querySelector("i")?.dataset.color).toBe(tokens.foreground);
  });
});
