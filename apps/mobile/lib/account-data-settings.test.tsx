import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountDataSettings } from "../components/account-data-settings";

const state = vi.hoisted(() => ({
  endpoint: 1,
  base: "https://one.example.test",
  session: 1,
  space: 1,
  available: true,
  listeners: new Set<() => void>(),
  appListeners: new Set<(next: string) => void>(),
  t: (text: string) => text,
  capture: vi.fn(),
  rpc: vi.fn(),
  security: vi.fn(),
  confirm: vi.fn(),
  code: vi.fn(),
  sso: vi.fn(),
  download: vi.fn(),
  upload: vi.fn(),
  release: vi.fn(),
  pickedRelease: vi.fn(),
  picker: vi.fn(),
  sharing: vi.fn(),
  shareAvailable: vi.fn(),
}));
vi.mock("./api/api", () => {
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  };
  return {
    currentApiBase: () => state.base,
    currentApiEndpointGeneration: () => state.endpoint,
    currentSpaceSelectionGeneration: () => state.space,
    subscribeApiBase: subscribe,
    subscribeSpaceSelection: subscribe,
    captureApiRequestContext: state.capture,
    rpc: state.rpc,
    fetchAccountSecurity: state.security,
    confirmIdentity: state.confirm,
    requestIdentityCode: state.code,
  };
});
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => state.session,
  subscribeSessionGeneration: (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
}));
vi.mock("./i18n/i18n", () => ({ t: state.t, useI18n: () => ({ t: state.t }) }));
vi.mock("./native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("./auth/sso", () => ({ continueWithSso: state.sso }));
vi.mock("./account-archive", () => ({
  ACCOUNT_ARCHIVE_MAX_BYTES: 4 * 1024 ** 3,
  accountArchiveAvailable: () => state.available,
  downloadAccountArchive: state.download,
  uploadAccountArchive: state.upload,
  releasePickedAccountArchive: state.pickedRelease,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: state.picker }));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: state.shareAvailable,
  shareAsync: state.sharing,
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({
    children,
    accessibilityRole,
    accessibilityLiveRegion,
  }: {
    children: ReactNode;
    accessibilityRole?: string;
    accessibilityLiveRegion?: string;
  }) => (
    <span
      role={
        accessibilityRole === "alert" ? "alert" : accessibilityLiveRegion ? "status" : undefined
      }
    >
      {children}
    </span>
  ),
  Modal: ({ children }: { children: ReactNode }) => <section role="dialog">{children}</section>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
    secureTextEntry,
    editable,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (next: string) => void;
    secureTextEntry?: boolean;
    editable?: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      type={secureTextEntry ? "password" : "text"}
      value={value}
      disabled={editable === false}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (next: string) => void) => {
      state.appListeners.add(listener);
      return { remove: () => state.appListeners.delete(listener) };
    },
  },
}));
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
  }) => (
    <button type="button" disabled={disabled || busy} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({
    children,
    label,
    footer,
  }: {
    children: ReactNode;
    label: string;
    footer?: string;
  }) => (
    <section aria-label={label}>
      {children}
      {footer ? <p>{footer}</p> : null}
    </section>
  ),
}));

let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
const token = "t".repeat(43);
const required = { code: "IDENTITY_CONFIRMATION_REQUIRED" };
function context() {
  return {
    apiBase: state.base,
    endpointGeneration: state.endpoint,
    sessionGeneration: state.session,
    headers: {
      authorization: "Bearer fixture",
      "x-rakazo-space-id": "space-a",
      "X-Access": "proxy-secret",
    },
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  state.endpoint = state.session = state.space = 1;
  state.base = "https://one.example.test";
  state.available = true;
  state.listeners.clear();
  state.appListeners.clear();
  state.capture.mockImplementation(async () => context());
  state.rpc.mockResolvedValue({ token });
  state.security.mockResolvedValue({
    hasPassword: true,
    passwordChangeEnabled: true,
    ssoLinked: false,
    freshOidcAuth: false,
    emailDeletion: false,
    sso: null,
  });
  state.confirm.mockResolvedValue(undefined);
  state.code.mockResolvedValue(undefined);
  state.download.mockResolvedValue({ uri: "file:///cache/account.zip", release: state.release });
  state.upload.mockResolvedValue(undefined);
  state.picker.mockResolvedValue({
    canceled: false,
    assets: [{ name: "account.zip", uri: "file:///cache/picked.zip", size: 4096 }],
  });
  state.shareAvailable.mockResolvedValue(true);
  state.sharing.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  expect(state.listeners.size).toBe(0);
  expect(state.appListeners.size).toBe(0);
});
async function render(strict = false) {
  await act(async () =>
    root.render(
      strict ? (
        <StrictMode>
          <AccountDataSettings />
        </StrictMode>
      ) : (
        <AccountDataSettings />
      ),
    ),
  );
}
function button(text: string) {
  return [...host.querySelectorAll("button")].find((node) => node.textContent === text)!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function type(label: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function changeOwner(kind: "endpoint" | "space" | "session") {
  await act(async () => {
    state[kind]++;
    for (const listener of state.listeners) listener();
  });
}
async function background() {
  await act(async () => {
    for (const listener of [...state.appListeners]) listener("background");
  });
}

it("exports a native file with captured headers and retains it until the share sheet completes", async () => {
  const shared = deferred<void>();
  state.sharing.mockReturnValue(shared.promise);
  await render();
  await click("Export data");
  expect(state.rpc).toHaveBeenCalledWith(
    "export/accountToken",
    {},
    expect.objectContaining({ requestContext: context(), signal: expect.any(AbortSignal) }),
  );
  expect(state.download).toHaveBeenCalledWith(
    context(),
    token,
    expect.objectContaining({ signal: expect.any(AbortSignal), isCurrent: expect.any(Function) }),
  );
  expect(state.sharing).toHaveBeenCalledWith(
    "file:///cache/account.zip",
    expect.objectContaining({ mimeType: "application/zip", UTI: "public.zip-archive" }),
  );
  expect(state.release).not.toHaveBeenCalled();
  const signal = state.download.mock.calls[0]![2].signal as AbortSignal;
  await background();
  expect(signal.aborted).toBe(false);
  await act(async () => shared.resolve());
  expect(state.release).toHaveBeenCalledOnce();
});
it("imports the picker's cached file and preserves the current Space", async () => {
  await render();
  await click("Import data");
  expect(state.picker).toHaveBeenCalledWith({
    type: "*/*",
    copyToCacheDirectory: true,
    multiple: false,
  });
  expect(state.upload).toHaveBeenCalledWith(
    context(),
    "file:///cache/picked.zip",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Done");
  expect(state.space).toBe(1);
  expect(state.pickedRelease).toHaveBeenCalledExactlyOnceWith("file:///cache/picked.zip");
  expect(state.rpc).not.toHaveBeenCalled();
});
it("confirms with the actual password dialog before retrying export once", async () => {
  state.rpc.mockRejectedValueOnce(required).mockResolvedValue({ token });
  await render();
  await click("Export data");
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  await type("Current password", "private-proof");
  await click("Confirm");
  expect(state.confirm).toHaveBeenCalledWith(
    { password: "private-proof" },
    expect.objectContaining({ requestContext: context(), signal: expect.any(AbortSignal) }),
  );
  expect(state.rpc).toHaveBeenCalledTimes(2);
  expect(state.download).toHaveBeenCalledOnce();
  expect(host.querySelector("input")).toBeNull();
  expect(host.textContent).not.toContain("private-proof");
});
it("uses email confirmation when password authentication is disabled", async () => {
  state.rpc.mockRejectedValueOnce(required).mockResolvedValue({ token });
  state.security.mockResolvedValue({
    hasPassword: true,
    passwordChangeEnabled: false,
    emailDeletion: true,
    sso: null,
  });
  await render();
  await click("Export data");
  expect(host.querySelector('input[aria-label="Current password"]')).toBeNull();
  await click("Send confirmation code");
  expect(state.code).toHaveBeenCalledWith(expect.objectContaining({ requestContext: context() }));
  await type("Confirmation code", "123456");
  await click("Confirm");
  expect(state.confirm).toHaveBeenCalledWith({ code: "123456" }, expect.anything());
  expect(state.download).toHaveBeenCalledOnce();
});
it("dismisses confirmation without repeating the token request", async () => {
  state.rpc.mockRejectedValue(required);
  await render();
  await click("Export data");
  const dialog = host.querySelector('[role="dialog"]')!;
  await act(async () =>
    [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Cancel")!.click(),
  );
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.download).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("clears a submitted proof while confirmation is pending and blocks duplicate submissions", async () => {
  state.rpc.mockRejectedValueOnce(required).mockResolvedValue({ token });
  const confirmed = deferred<void>();
  state.confirm.mockReturnValue(confirmed.promise);
  await render();
  await click("Export data");
  await type("Current password", "private-proof");
  await act(async () => {
    button("Confirm").click();
    button("Confirm").click();
  });
  expect(state.confirm).toHaveBeenCalledOnce();
  expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("");
  await act(async () => confirmed.resolve());
  expect(state.download).toHaveBeenCalledOnce();
});
it("shows a failed proof without replaying the export", async () => {
  state.rpc.mockRejectedValue(required);
  state.confirm.mockRejectedValue(new Error("Incorrect password"));
  await render();
  await click("Export data");
  await type("Current password", "wrong");
  await click("Confirm");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Incorrect password");
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.download).not.toHaveBeenCalled();
});

it("ignores a proof response arriving after cancellation", async () => {
  state.rpc.mockRejectedValueOnce(required).mockResolvedValue({ token });
  const confirmed = deferred<void>();
  state.confirm.mockReturnValue(confirmed.promise);
  await render();
  await click("Export data");
  await type("Current password", "private-proof");
  await click("Confirm");
  const signal = state.confirm.mock.calls[0]![1].signal as AbortSignal;
  await background();
  expect(signal.aborted).toBe(true);
  await act(async () => confirmed.resolve());
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.download).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

it("retries a protected token request at most once", async () => {
  state.rpc.mockRejectedValue(required);
  await render();
  await click("Export data");
  await type("Current password", "private-proof");
  await click("Confirm");
  expect(state.rpc).toHaveBeenCalledTimes(2);
  expect(state.download).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it.each(["endpoint", "space", "session"] as const)(
  "cancels a late download when its %s owner changes",
  async (kind) => {
    const result = deferred<{ uri: string; release: () => void }>();
    state.download.mockReturnValue(result.promise);
    await render();
    await click("Export data");
    const owner = state.download.mock.calls[0]![2];
    await changeOwner(kind);
    expect(owner.signal.aborted).toBe(true);
    expect(owner.isCurrent()).toBe(false);
    await act(async () =>
      result.resolve({ uri: "file:///cache/account.zip", release: state.release }),
    );
    expect(state.sharing).not.toHaveBeenCalled();
    expect(state.release).toHaveBeenCalledOnce();
  },
);
it("discards a picker selection after changing Space away and back", async () => {
  const picked = deferred<{ canceled: false; assets: { uri: string; size: number }[] }>();
  state.picker.mockReturnValue(picked.promise);
  await render();
  await click("Import data");
  await act(async () => {
    state.space += 2;
    for (const listener of state.listeners) listener();
  });
  await act(async () =>
    picked.resolve({ canceled: false, assets: [{ uri: "file:///cache/picked.zip", size: 20 }] }),
  );
  expect(state.upload).not.toHaveBeenCalled();
  expect(state.pickedRelease).toHaveBeenCalledExactlyOnceWith("file:///cache/picked.zip");
});
it("does not start a transfer if ownership changes while auth headers are loading", async () => {
  const old = context(),
    captured = deferred<ReturnType<typeof context>>();
  state.capture.mockReturnValue(captured.promise);
  await render();
  await click("Export data");
  await changeOwner("session");
  await act(async () => captured.resolve(old));
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.download).not.toHaveBeenCalled();
});
it("does not abort or delete a share sheet's file on unmount", async () => {
  const shared = deferred<void>();
  state.sharing.mockReturnValue(shared.promise);
  await render();
  await click("Export data");
  await act(async () => root.render(null));
  expect(state.release).not.toHaveBeenCalled();
  await act(async () => shared.resolve());
  expect(state.release).toHaveBeenCalledOnce();
});
it("releases a downloaded file when the system share sheet fails", async () => {
  state.sharing.mockRejectedValue(new Error("Could not share file"));
  await render();
  await click("Export data");
  expect(state.release).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not share file");
});
it("does not request a token when sharing is unavailable", async () => {
  state.shareAvailable.mockResolvedValue(false);
  await render();
  await click("Export data");
  expect(state.rpc).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Could not share file");
});
it("disables both controls in a binary without the native module", async () => {
  state.available = false;
  await render();
  expect(button("Export data").disabled).toBe(true);
  expect(button("Import data").disabled).toBe(true);
  expect(host.textContent).toContain("Update the app to export or import account data.");
});
it.each([0, 4 * 1024 ** 3 + 1, Number.NaN])(
  "rejects invalid picker size %s before uploading",
  async (size) => {
    state.picker.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///cache/file.zip", size }],
    });
    await render();
    await click("Import data");
    expect(state.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain("up to 4 GiB");
  },
);
it("leaves cancelled file selection idle", async () => {
  state.picker.mockResolvedValue({ canceled: true, assets: null });
  await render();
  await click("Import data");
  expect(state.upload).not.toHaveBeenCalled();
  expect(button("Import data").disabled).toBe(false);
});
it("does not automatically repeat an import after a cleanup-pending error", async () => {
  state.upload.mockRejectedValue(new Error("Cleanup is pending for imported Spaces."));
  await render();
  await click("Import data");
  expect(state.upload).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Cleanup is pending");
  expect(host.querySelector('[role="status"]')).toBeNull();
});
it("cancels active import IO on backgrounding", async () => {
  const uploaded = deferred<void>();
  state.upload.mockReturnValue(uploaded.promise);
  await render();
  await click("Import data");
  const owner = state.upload.mock.calls[0]![2];
  await background();
  expect(owner.signal.aborted).toBe(true);
  await act(async () => uploaded.resolve());
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(button("Import data").disabled).toBe(false);
});
it("expires a confirmation prompt without replaying an export", async () => {
  vi.useFakeTimers();
  state.rpc.mockRejectedValue(required);
  await render();
  await click("Export data");
  await act(async () => vi.advanceTimersByTime(60_000));
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.download).not.toHaveBeenCalled();
});
it("requires a new explicit export after SSO replaces the session", async () => {
  state.rpc.mockRejectedValue(required);
  state.security.mockResolvedValue({
    hasPassword: false,
    emailDeletion: false,
    sso: { name: "Company SSO" },
  });
  state.sso.mockImplementation(async () => {
    state.session++;
    for (const listener of state.listeners) listener();
  });
  await render();
  await click("Export data");
  await click("Sign in again");
  expect(state.sso).toHaveBeenCalledWith("reauthenticate");
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.download).not.toHaveBeenCalled();
});
it("supports Strict Mode remounts and suppresses duplicate export events", async () => {
  state.rpc.mockRejectedValueOnce(required).mockResolvedValue({ token });
  await render(true);
  await act(async () => {
    button("Export data").click();
    button("Export data").click();
  });
  expect(state.rpc).toHaveBeenCalledOnce();
  await type("Current password", "private-proof");
  await click("Confirm");
  expect(state.download).toHaveBeenCalledOnce();
  expect(state.release).toHaveBeenCalledOnce();
});
