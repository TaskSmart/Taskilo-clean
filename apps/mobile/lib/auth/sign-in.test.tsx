// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { tokensForAppearance } from "@rakazo/ui-tokens";
import { launchEyesViewBox, taskiloBubblePath, taskiloEyesPath } from "@taskilo/brand";
import type { ReactNode } from "react";
import { act, useEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SignIn from "../../app/sign-in";
import { rpc } from "../api/api";
import type * as Endpoint from "../api/endpoint";
import { loadSessionToken } from "../api/session";
import { setUiLocale } from "../i18n/i18n";
import type { NativeActionButtonProps } from "../native/native-controls";
import { confirmUnsentSendLoss } from "../thread/send/unsent-send-warning";
import {
  passwordResetCapabilities,
  sendSignInCode,
  signIn,
  signInWithCode,
  signUp,
} from "./api-auth";

import { passkeySignInAvailable, signInWithPasskey } from "./passkey";

import { continueWithSso } from "./sso";

const route = vi.hoisted(() => ({ mode: "in", waiting: false, redirect: vi.fn() }));

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

const focusEffects = vi.hoisted(() => ({ current: new Set<() => void>() }));
const server = vi.hoisted(() => ({ base: "https://example.invalid", refocus: () => {} }));

vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => {
    route.redirect(href);
    return null;
  },
  useRouter: () => router,
  useIsFocused: () => true,
  useLocalSearchParams: () => route,
  useFocusEffect: (effect: () => void) => {
    const effects = focusEffects.current;
    useEffect(() => {
      effects.add(effect);
      server.refocus = () => {
        for (const onFocus of effects) onFocus();
      };
      return () => {
        effects.delete(effect);
      };
    }, [effect, effects]);
  },
}));

const motion = vi.hoisted(() => ({ reduced: false, repeat: vi.fn(), cancel: vi.fn() }));
vi.mock("../platform/app-foreground", () => ({ useAppActive: () => true }));

vi.mock("react-native-reanimated", () => {
  const animation = {
    withInitialValues: () => animation,
    delay: () => animation,
    duration: () => animation,
    easing: () => animation,
    reduceMotion: () => animation,
  };
  return {
    default: {
      createAnimatedComponent: (component: unknown) => component,
      ScrollView: ({ children, layout }: { children: ReactNode; layout?: unknown }) => (
        <div data-moving={Boolean(layout)}>{children}</div>
      ),
      View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
      Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
    },
    Easing: { out: vi.fn(), cubic: vi.fn(), bezier: vi.fn() },
    FadeIn: animation,
    FadeOut: animation,
    LinearTransition: animation,
    FadeInDown: animation,
    useSharedValue: (value: number) => useRef({ value }).current,
    useAnimatedStyle: vi.fn(),
    useAnimatedProps: vi.fn(),
    withRepeat: motion.repeat,
    cancelAnimation: motion.cancel,
    withTiming: (value: number) => value,
    ReduceMotion: { System: "system" },
    useReducedMotion: () => motion.reduced,
  };
});

vi.mock("react-native", () => {
  const Container = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Platform: { OS: "ios" },
    I18nManager: { isRTL: false },
    Keyboard: { dismiss: vi.fn() },
    AccessibilityInfo: { announceForAccessibility: vi.fn() },
    KeyboardAvoidingView: Container,
    TouchableWithoutFeedback: Container,
    View: Container,
    ScrollView: Container,
    Image: () => <img alt="" />,
    Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
    TextInput: ({
      accessibilityLabel,
      placeholder,
      secureTextEntry,
      textContentType,
      autoComplete,
      keyboardType,
      maxLength,
      value,
      onChangeText,
      onSubmitEditing,
    }: {
      accessibilityLabel?: string;
      placeholder: string;
      secureTextEntry?: boolean;
      textContentType?: string;
      autoComplete?: string;
      keyboardType?: string;
      maxLength?: number;
      value?: string;
      onChangeText?: (value: string) => void;
      onSubmitEditing?: () => void;
    }) => (
      <input
        aria-label={accessibilityLabel ?? placeholder}
        type={secureTextEntry ? "password" : "text"}
        data-text-content-type={textContentType}
        autoComplete={autoComplete}
        inputMode={keyboardType === "number-pad" ? "numeric" : undefined}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChangeText?.(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSubmitEditing?.();
        }}
      />
    ),
    Pressable: ({
      accessibilityLabel,
      children,
      onPress,
    }: {
      accessibilityLabel?: string;
      children: ReactNode;
      onPress: () => void;
    }) => (
      <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
        {children}
      </button>
    ),

    ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel?: string }) => (
      <div role="progressbar" aria-label={accessibilityLabel} />
    ),
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../components/native/native-symbol", () => ({
  NativeSymbol: () => <span aria-hidden="true" />,
}));

vi.mock("../i18n/i18n", () => ({
  setUiLocale: vi.fn(async () => "am"),
  useUiLocale: () => "en",
  useI18n: () => ({
    t: (text: string, values?: Record<string, string>) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? key),
  }),
}));

vi.mock("../../components/ui/menu-picker", () => ({
  MenuPicker: ({
    label,
    choices,
    onChange,
  }: {
    label: string;
    choices: readonly { key: string; label: string }[];
    onChange: (key: string) => void;
  }) => (
    <select aria-label={label} defaultValue="en" onChange={(e) => onChange(e.target.value)}>
      {choices.map(({ key, label }) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    accessibilityLabel,
    prominence = "primary",
    onPress,
    disabled,
  }: NativeActionButtonProps) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      data-prominence={prominence}
      disabled={disabled}
      onClick={onPress}
    >
      {label}
    </button>
  ),
}));

vi.mock("../native/native", () => ({
  native: { tertiaryLabel: "gray" },
  useMobileTokens: () => tokensForAppearance("light"),
  useResolvedAppearance: () => "light",
}));

vi.mock("expo-apple-authentication", () => ({
  isAvailableAsync: vi.fn(async () => true),
  AppleAuthenticationButton: ({
    onPress,
    accessibilityLabel,
  }: {
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button type="button" data-native-provider="true" onClick={onPress}>
      {accessibilityLabel ?? "Continue with Apple"}
    </button>
  ),
  AppleAuthenticationButtonType: { CONTINUE: 1, SIGN_IN: 0, SIGN_UP: 2 },
  AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
}));

vi.mock("react-native-svg", () => ({
  default: ({ viewBox, children }: { viewBox: string; children: ReactNode }) => (
    <svg viewBox={viewBox}>{children}</svg>
  ),
  Path: ({ d }: { d: string }) => <path d={d} />,
}));

vi.mock("../api/api", () => ({
  currentApiBase: () => server.base,
  selectedSpaceId: () => null,
  captureApiRequestContext: async () => ({
    apiBase: server.base,
    sessionGeneration: 1,
    headers: {},
  }),
  rpc: vi.fn(),
}));

vi.mock("../api/endpoint", async (importOriginal) => ({
  ...(await importOriginal<typeof Endpoint>()),
  displayApiHost: () => "example.invalid",
  usesCustomApiBase: () => false,
}));

vi.mock("../api/session", () => ({
  currentSessionGeneration: () => 1,
  loadSessionToken: vi.fn().mockResolvedValue(null),
}));

vi.mock("./api-auth", () => ({
  passwordResetCapabilities: vi.fn(),
  requestPasswordReset: vi.fn(),
  sendSignInCode: vi.fn(),
  signIn: vi.fn(),
  signInWithCode: vi.fn(),
  signUp: vi.fn(),
}));

vi.mock("../composer/incoming-share", () => ({ hasIncomingShare: () => route.waiting }));

vi.mock("./sso", () => ({ continueWithSso: vi.fn() }));

vi.mock("./passkey", () => ({
  passkeySignInAvailable: vi.fn(async () => false),
  signInWithPasskey: vi.fn(),
}));

vi.mock("../thread/send/unsent-send-warning", () => ({ confirmUnsentSendLoss: vi.fn() }));

vi.mock("../api/user-error", () => ({ credentialIssueText: vi.fn(), errorText: vi.fn() }));

const capabilities = {
  passwordAuth: true,
  passwordReset: true,
  resetUrl: "https://example.invalid/reset-password",
  sso: null,
};

const exampleSso = { name: "Example", availability: "available" as const };

let host: HTMLDivElement;

let root: Root;

beforeEach(() => {
  route.mode = "in";
  motion.reduced = false;

  route.waiting = false;

  server.base = "https://example.invalid";

  vi.clearAllMocks();

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  vi.mocked(passwordResetCapabilities).mockResolvedValue(capabilities);

  vi.mocked(passkeySignInAvailable).mockReset().mockResolvedValue(false);

  vi.mocked(signInWithPasskey).mockReset();

  // No waiting messages: every ordinary sign-in goes through without a prompt.
  vi.mocked(confirmUnsentSendLoss).mockResolvedValue(true);

  host = document.createElement("div");

  document.body.append(host);

  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<SignIn />));
}

it("lets a signed-out applicant select Amharic before entering account details", async () => {
  route.mode = "up";
  await render();
  const picker = host.querySelector<HTMLSelectElement>('select[aria-label="Language"]');
  expect(picker?.querySelector('option[value="am"]')?.textContent).toBe("🇪🇹 አማርኛ");
  await act(async () => {
    if (!picker) throw new Error("Language picker did not render");
    picker.value = "am";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(setUiLocale).toHaveBeenCalledWith("am");
  expect(signUp).not.toHaveBeenCalled();
});

function labelOf(node: Element) {
  return node.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function ssoButtons() {
  return [...host.querySelectorAll("button")].filter(
    (button) => labelOf(button) === "Continue with Example",
  );
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find(
    (button) => labelOf(button) === label || button.getAttribute("aria-label") === label,
  );
}

function input(label: string) {
  return host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
}

async function type(field: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(label: string) {
  await act(async () => button(label)!.click());
}

function expectBefore(first: Element, second: Element) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

it.each(["in", "up"])("shows and hides the password in %s mode", async (mode) => {
  route.mode = mode;
  await render();
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Password"]')?.type).toBe(
    "password",
  );
  const show = host.querySelector('button[aria-label="Show password"]')!;
  act(() => show.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Password"]')?.type).toBe("text");
  const hide = host.querySelector('button[aria-label="Hide password"]')!;
  act(() => hide.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Password"]')?.type).toBe(
    "password",
  );
});

it.each(["in", "up"])("offers a provider alongside the email form in %s mode", async (mode) => {
  route.mode = mode;
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: exampleSso });
  await render();
  expect(input("Email")).not.toBeNull();
  expect(button("Continue with Example")).toBeDefined();
  expect(button("Continue with email")).toBeUndefined();
  expect(host.textContent).not.toContain("Welcome to Taskilo");
  expect(button("Continue with passkey") !== undefined).toBe(mode === "in");
  const fullMark = '[data-moving] svg[viewBox="0 0 100 100"]';
  const mark = host.querySelector(fullMark);
  expect(mark?.querySelector("path")?.getAttribute("d")).toBe(
    taskiloBubblePath + taskiloEyesPath(),
  );
  expect(input("Name") === null).toBe(mode === "in");
  // Switching between signing in and creating an account stays on the email form.
  await press(mode === "in" ? "Create an account" : "Sign in");
  expect(input("Email")).not.toBeNull();
  expect(input("Name") === null).toBe(mode === "up");
  await press("Back");
  expect(host.querySelector(fullMark)).toBe(mark);
  expect([...mark!.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual([
    taskiloBubblePath,
    taskiloEyesPath(),
  ]);

  expect(host.querySelector('[data-moving="true"]')).not.toBeNull();
  expect(input("Email")).toBeNull();
});

it("keeps registration separate from email sign-in on the default welcome screen", async () => {
  route.mode = "";
  await render();
  expect(input("Email")).toBeNull();
  expect(button("Continue with passkey")).toBeUndefined();
  await press("Sign in to Taskilo");
  expect(input("Email")).not.toBeNull();
  await press("Create an account");
  expect(input("Name")).not.toBeNull();
  await press("Back");
  await press("Sign in to Taskilo");
  expect(input("Email")).not.toBeNull();
  expect(input("Name")).toBeNull();
});

it("keeps the launch mark while loading the welcome choices and retires it on email entry", async () => {
  const options = deferred<typeof capabilities>();
  vi.mocked(passwordResetCapabilities).mockReturnValueOnce(options.promise);
  route.mode = "";
  await render();
  const launch = host.querySelector(`svg[viewBox="${launchEyesViewBox}"]`);
  expect(launch).not.toBeNull();
  expect(host.querySelector("button")).toBeNull();
  await act(async () => options.resolve(capabilities));
  expect(host.contains(launch)).toBe(true);
  await press("Sign in to Taskilo");
  expect(host.contains(launch)).toBe(false);
  await press("Back");
  expect(host.querySelector(`svg[viewBox="${launchEyesViewBox}"]`)).toBeNull();
});

it("stops the living logo when entering the email form and restarts it on return", async () => {
  vi.useFakeTimers();
  route.mode = "";
  await render();
  expect(motion.repeat).not.toHaveBeenCalled();
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });
  expect(motion.repeat).toHaveBeenCalledTimes(1);
  await press("Sign in to Taskilo");
  expect(motion.cancel).toHaveBeenCalledTimes(1);
  expect(motion.repeat).toHaveBeenCalledTimes(1);
  await press("Back");
  expect(motion.repeat).toHaveBeenCalledTimes(2);
});

it("skips the welcome layout animation with reduced motion", async () => {
  motion.reduced = true;
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: exampleSso });
  route.mode = "";
  await render();
  await press("Sign in to Taskilo");
  expect(input("Email")).not.toBeNull();
  await press("Back");
  expect(button("Sign in to Taskilo")).toBeDefined();
  expect(host.querySelector('[data-moving="false"]')).not.toBeNull();
  expect(motion.repeat).not.toHaveBeenCalled();
});

it.each(["in", "up"])(
  "shows one primary SSO action without credentials in SSO-only %s mode",
  async (mode) => {
    route.mode = mode;
    vi.mocked(passwordResetCapabilities).mockResolvedValue({
      ...capabilities,
      passwordAuth: false,
      sso: exampleSso,
    });
    await render();
    expect(ssoButtons()).toHaveLength(1);
    expect(ssoButtons()[0]!.disabled).toBe(false);
    expect(host.querySelector('button[data-prominence="quiet"]')).toBeNull();
    expect(host.querySelector("input")).toBeNull();
  },
);

it("offers native provider controls and uses browser OAuth for sign-in", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    ...capabilities,
    sso: null,
    providers: [
      { id: "oidc", name: "Company" },
      { id: "google", name: "Google" },
      { id: "apple", name: "Apple" },
    ],
  });
  vi.mocked(continueWithSso).mockResolvedValue(false);
  await render();
  expect(input("Email")).not.toBeNull();
  expect(button("Continue with Google")).toBeDefined();
  expect(button("Continue with Apple")).toBeDefined();
  expect(host.querySelector("[data-native-provider]")).not.toBeNull();
  expect(button("Continue with email")).toBeUndefined();
  expect(
    input("Email")!.compareDocumentPosition(button("Continue with Company")!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await press("Continue with Company");
  expect(continueWithSso).toHaveBeenCalledWith("sign-in", "oidc");
  await press("Continue with Google");
  expect(continueWithSso).toHaveBeenCalledWith("sign-in", "google");
  await press("Continue with Apple");
  expect(continueWithSso).toHaveBeenCalledWith("sign-in", "apple");

  expect(input("Email")).not.toBeNull();
});

it("hides social buttons when the server configures none", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: null });
  await render();
  expect(button("Continue with Example")).toBeUndefined();
  expect(button("Continue with Google")).toBeUndefined();
  expect(button("Continue with Apple")).toBeUndefined();
  expect(input("Email")).not.toBeNull();
});

it("hides SSO when switching to password recovery", async () => {
  await render();
  const forgot = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Forgot password?",
  )!;
  act(() => forgot.click());
  expect(ssoButtons()).toHaveLength(0);
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector('button[data-prominence="primary"]')?.textContent).toBe(
    "Send reset link",
  );
});

it("drops the code step when the server changes", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(sendSignInCode).mockResolvedValue();
  await render();
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  expect(input("Code")).not.toBeNull();
  server.base = "https://other.invalid";
  await act(async () => server.refocus());
  expect(input("Code")).toBeNull();
  expect(button("Continue")).toBeDefined();
});

it("ignores a code sent by the previous server", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(sendSignInCode).mockImplementation(async () => {
    server.base = "https://other.invalid";
  });
  await render();
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  expect(input("Code")).toBeNull();
});

it.each(["in", "up"])("signs in with an emailed code by default in %s mode", async (mode) => {
  route.mode = mode;
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(sendSignInCode).mockResolvedValue();
  vi.mocked(signInWithCode).mockResolvedValue();
  vi.mocked(rpc).mockResolvedValue({ needsSetup: false } as never);
  await render();
  expect(Boolean(button("Use password"))).toBe(mode === "in");
  if (mode === "up") await type(input("Name")!, "Ada");
  await type(input("Email")!, " ada@example.test ");
  await press("Continue");
  expect(sendSignInCode).toHaveBeenCalledWith("ada@example.test");
  expect(host.textContent).toContain("Check your email");
  const code = input("Code")!;
  expect(code.dataset.textContentType).toBe("oneTimeCode");
  expect(code.autocomplete).toBe("one-time-code");
  expect(code.inputMode).toBe("numeric");
  expect(code.maxLength).toBe(6);
  await type(code, "123 45");
  expect(signInWithCode).not.toHaveBeenCalled();
  await type(code, "123456");
  expect(signInWithCode).toHaveBeenCalledOnce();
  expect(signInWithCode).toHaveBeenCalledWith(
    "ada@example.test",
    "123456",
    mode === "up" ? "Ada" : undefined,
  );
  expect(router.replace).toHaveBeenCalledWith("/");
});

it("returns from the code step with the email kept", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(sendSignInCode).mockResolvedValue();
  await render();
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  await press("Back");
  expect(input("Code")).toBeNull();
  expect(input("Email")!.value).toBe("ada@example.test");
  await press("Continue");
  expect(sendSignInCode).toHaveBeenCalledTimes(2);
});

it("asks before a sign-in deletes the queue a rejected session kept", async () => {
  vi.mocked(confirmUnsentSendLoss).mockResolvedValue(false);
  vi.mocked(signIn).mockResolvedValue({ verificationRequired: false });
  await render();
  await type(input("Email")!, "ada@example.test");
  await type(input("Password")!, "example-password");
  await press("Sign in");
  expect(confirmUnsentSendLoss).toHaveBeenCalledExactlyOnceWith("sign-in");
  expect(signIn).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  vi.mocked(confirmUnsentSendLoss).mockResolvedValue(true);
  vi.mocked(rpc).mockResolvedValue({ needsSetup: false } as never);
  await press("Sign in");
  expect(signIn).toHaveBeenCalledExactlyOnceWith("ada@example.test", "example-password");
  expect(router.replace).toHaveBeenCalledWith("/");
});

it("asks an external sign-in before it deletes the kept queue", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: exampleSso });
  vi.mocked(confirmUnsentSendLoss).mockResolvedValue(false);
  await render();
  await press("Continue with Example");
  expect(confirmUnsentSendLoss).toHaveBeenCalledExactlyOnceWith("sign-in");
  expect(continueWithSso).not.toHaveBeenCalled();
});

it("ignores a second tap while an external sign-in waits on the queue check", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: exampleSso });
  const decide = deferred<boolean>();
  vi.mocked(confirmUnsentSendLoss).mockReturnValue(decide.promise);
  await render();
  const sso = ssoButtons()[0]!;
  await act(async () => sso.click());
  await act(async () => sso.click());
  expect(confirmUnsentSendLoss).toHaveBeenCalledOnce();
  await act(async () => decide.resolve(false));
  expect(continueWithSso).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  // Cancelling released the button, so a later attempt asks again.
  await press("Continue with Example");
  expect(confirmUnsentSendLoss).toHaveBeenCalledTimes(2);
});

it("signs in with a typed password and emails a code when it is blank", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(signIn).mockResolvedValue({ verificationRequired: false });
  vi.mocked(rpc).mockResolvedValue({ needsSetup: false } as never);
  await render();
  expect(input("Password")).toBeNull();
  await press("Use password");
  expect(button("Forgot password?")).toBeDefined();
  const primary = () => host.querySelector('button[data-prominence="primary"]')?.textContent;
  expect(primary()).toBe("Continue");
  await type(input("Email")!, "ada@example.test");
  await type(input("Password")!, "example-password");
  expect(primary()).toBe("Sign in");
  await press("Sign in");
  expect(signIn).toHaveBeenCalledWith("ada@example.test", "example-password");
  expect(sendSignInCode).not.toHaveBeenCalled();
});

it("verifies the code even if a password was typed while it was sent", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  const sent = deferred();
  vi.mocked(sendSignInCode).mockReturnValueOnce(sent.promise);
  vi.mocked(signInWithCode).mockResolvedValue();
  vi.mocked(rpc).mockResolvedValue({ needsSetup: false } as never);
  await render();
  await press("Use password");
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  await type(input("Password")!, "example-password");
  await act(async () => sent.resolve());
  await type(input("Code")!, "123456");
  expect(signInWithCode).toHaveBeenCalledWith("ada@example.test", "123456", undefined);
  expect(signIn).not.toHaveBeenCalled();
});

it("keeps the password form without code sign-in", async () => {
  await render();
  expect(host.querySelector('input[type="password"]')).not.toBeNull();
  expect(button("Use password")).toBeUndefined();
  expect(button("Use email code")).toBeUndefined();
});

it("sends the code on the first Continue but never submits an unfinished code", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  await render();
  expect(button("Continue")!.disabled).toBe(true);
  await type(input("Email")!, "ada@example.test");
  expect(button("Continue")!.disabled).toBe(false);
  await press("Continue");
  expect(sendSignInCode).toHaveBeenCalledTimes(1);
  const code = input("Code")!;
  await type(code, "12345");
  expect(button("Continue")!.disabled).toBe(true);
  await act(async () => {
    code.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(signInWithCode).not.toHaveBeenCalled();
  expect(sendSignInCode).toHaveBeenCalledTimes(1);
});

it("opens the app after code sign-in without server setup", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(rpc).mockResolvedValue({ needsSetup: true } as never);
  await render();
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  await type(input("Code")!, "123456");
  expect(signInWithCode).toHaveBeenCalledWith("ada@example.test", "123456", undefined);
  expect(rpc).not.toHaveBeenCalledWith("integrationSetup/get");
  expect(router.replace).toHaveBeenCalledWith("/");
});

it("asks the signup survey before opening the app", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, emailCode: true });
  vi.mocked(rpc).mockResolvedValue({ needsSignupSurvey: true } as never);
  await render();
  await type(input("Email")!, "ada@example.test");
  await press("Continue");
  await type(input("Code")!, "123456");
  expect(rpc).toHaveBeenCalledWith("me", undefined, expect.anything());
  expect(router.replace).toHaveBeenCalledWith("/signup-survey");
});

it("offers passkeys beside email even without a social provider", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    ...capabilities,
    passkeyRpId: "example.invalid",
  });
  vi.mocked(passkeySignInAvailable).mockResolvedValue(true);
  vi.mocked(signInWithPasskey).mockResolvedValue(false);
  await render();
  expectBefore(input("Email")!, button("Continue with passkey")!);
  await press("Continue with passkey");
  expect(passkeySignInAvailable).toHaveBeenLastCalledWith(
    expect.objectContaining({ passkeyRpId: "example.invalid" }),
  );
  expect(signInWithPasskey).toHaveBeenCalledOnce();

  await press("Create an account");
  expect(button("Continue with passkey")).toBeUndefined();
});

it.each(["in", "up"])("offers passkey sign-in in the provider chooser in %s mode", async (mode) => {
  route.mode = mode;
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    ...capabilities,
    sso: exampleSso,
    passkeyRpId: "example.invalid",
  });
  vi.mocked(passkeySignInAvailable).mockResolvedValue(true);
  vi.mocked(signInWithPasskey).mockResolvedValue(false);
  await render();
  if (mode === "up") {
    expect(button("Continue with passkey")).toBeUndefined();
    await press("Sign in");
  }
  expectBefore(input("Email")!, button("Continue with passkey")!);
  await press("Continue with passkey");
  expect(signInWithPasskey).toHaveBeenCalledOnce();

  expect(button("Sign in with passkey")).toBeUndefined();
  await press("Back");
  expect(button("Continue with passkey")).toBeUndefined();
  await press("Sign in to Taskilo");
  expect(button("Continue with passkey")).toBeDefined();
});

it("asks the signup survey after an external sign-in creates the account", async () => {
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    ...capabilities,
    passkeyRpId: "example.invalid",
  });
  vi.mocked(passkeySignInAvailable).mockResolvedValue(true);
  vi.mocked(signInWithPasskey).mockResolvedValue(true);
  vi.mocked(rpc).mockResolvedValue({ needsSignupSurvey: true } as never);
  await render();
  await press("Continue with passkey");
  expect(router.replace).toHaveBeenCalledWith("/signup-survey");
});

it("keeps passkey visible on sign-in and explains when it is unavailable", async () => {
  await render();
  await press("Continue with passkey");
  expect(host.textContent).toContain("Passkey sign-in is unavailable");
  expect(confirmUnsentSendLoss).not.toHaveBeenCalled();
  expect(signInWithPasskey).not.toHaveBeenCalled();
  expect(input("Email")).not.toBeNull();
});

it("can use newly enabled passkeys without reopening the welcome screen", async () => {
  route.mode = "";
  await render();
  await press("Sign in to Taskilo");
  const updated = {
    ...capabilities,
    passkeyRpId: "example.invalid",
    passkeySignInUrl: "https://example.invalid/api/auth/mobile-passkey",
  };
  vi.mocked(passwordResetCapabilities).mockResolvedValueOnce(updated);
  vi.mocked(passkeySignInAvailable).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  vi.mocked(signInWithPasskey).mockResolvedValueOnce(true);
  vi.mocked(rpc).mockResolvedValueOnce({ needsSignupSurvey: false } as never);
  await press("Continue with passkey");
  expect(signInWithPasskey).toHaveBeenCalledWith(updated);
  expect(router.replace).toHaveBeenCalledWith("/");
});

it.each(["in", "up"])(
  "reveals and hides the password in %s mode without changing it",
  async (mode) => {
    route.mode = mode;
    await render();
    const password = input("Password")!;
    await type(password, "example-password");
    expect(password.type).toBe("password");
    expect(password.autocomplete).toBe(mode === "in" ? "current-password" : "new-password");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Show password"]')!.click(),
    );
    expect(password.type).toBe("text");
    expect(password.value).toBe("example-password");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Hide password"]')!.click(),
    );
    expect(password.type).toBe("password");
    expect(password.value).toBe("example-password");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Show password"]')!.click(),
    );
    // The last matching action switches modes rather than submitting the form.
    await act(async () =>
      [...host.querySelectorAll("button")]
        .findLast(
          (button) => button.textContent === (mode === "in" ? "Create an account" : "Sign in"),
        )!
        .click(),
    );
    expect(input("Password")!.type).toBe("password");
  },
);

it("requires matching passwords and updates feedback when the original changes", async () => {
  route.mode = "up";
  await render();
  await type(input("Email")!, "reader@example.test");
  await type(input("Password")!, "Fog&Maple7");
  expect(host.textContent).toContain("Medium");
  await type(input("Confirm password")!, "Fog&Maple7");
  expect(host.textContent).toContain("Passwords match");
  await type(input("Password")!, "jasmine velvet orchard");
  expect(host.textContent).toContain("Strong");
  expect(host.textContent).toContain("Passwords do not match");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[data-prominence="primary"]')!.click(),
  );
  expect(signUp).not.toHaveBeenCalled();
});

it("clears a revealed password after switching servers", async () => {
  await render();
  await type(input("Password")!, "example-password");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Show password"]')!.click(),
  );
  expect(input("Password")!.type).toBe("text");
  server.base = "https://other.invalid";
  await act(async () => server.refocus());
  expect(input("Password")!.type).toBe("password");
  expect(input("Password")!.value).toBe("");
});

it.each(["in", "up"])(
  "returns to the pending share after password authentication (%s)",
  async (mode) => {
    route.mode = mode;
    route.waiting = true;
    vi.mocked(signUp).mockResolvedValue({ verificationRequired: false });
    await render();
    await type(input("Email")!, "share@example.test");
    await type(input("Password")!, "test-password-123");
    if (mode === "up") await type(input("Confirm password")!, "test-password-123");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[data-prominence="primary"]')!.click(),
    );
    expect(router.replace).toHaveBeenCalledWith("/share");
  },
);

it("returns to the pending share after SSO", async () => {
  route.waiting = true;
  vi.mocked(passwordResetCapabilities).mockResolvedValue({ ...capabilities, sso: exampleSso });
  vi.mocked(continueWithSso).mockResolvedValue(true);
  await render();
  await press("Continue with Example");
  expect(continueWithSso).toHaveBeenCalledWith("sign-in", "oidc");
  expect(router.replace).toHaveBeenCalledWith("/share");
});

it("returns an existing session to the pending share", async () => {
  route.waiting = true;
  vi.mocked(loadSessionToken).mockResolvedValueOnce("fake-session");
  await render();
  expect(route.redirect).toHaveBeenCalledWith("/share");
});

it("keeps the Taskilo language picker, pairing and custom server on the welcome screen", async () => {
  route.mode = "";
  vi.mocked(passwordResetCapabilities).mockResolvedValue({
    ...capabilities,
    registrationOpen: false,
  });
  await render();
  expect(host.textContent).toContain("or use a custom server");
  expect(host.textContent).toContain("Welcome to Taskilo");
  expect(host.textContent).toContain("Give a bot a task and follow its progress.");
  expect(button("Continue with passkey")).toBeUndefined();
  expect(button("Create an account")).toBeUndefined();
  expect(host.querySelector('select[aria-label="Language"]')).toBeTruthy();
  const pair = host.querySelector<HTMLButtonElement>('button[aria-label="Pair with computer"]');
  await act(async () => pair!.click());
  expect(router.push).toHaveBeenCalledWith("/pair");
  expect(button("Use a custom server")).toBeUndefined();
  await press("Sign in to Taskilo");
  expect(button("Continue with passkey")).toBeDefined();
  expect(button("Create an account")).toBeUndefined();
  expect(input("Name")).toBeNull();
  expect(button("Sign up")).toBeUndefined();
});
