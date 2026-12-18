import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileMe } from "./api/api";

const api = vi.hoisted(() => ({
  rpc: vi.fn(),
  capture: vi.fn(),
  owner: "owner:1",
  t: (text: string) => text,
}));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => {},
}));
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
  currentApiBase: () => "https://one.example.test",
  selectedSpaceId: () => activeSpace,
  rpc: api.rpc,
  captureApiRequestContext: api.capture,
}));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => api.owner,
  subscribeMobileRequestOwner: () => () => {},
}));
vi.mock("./native/native", () => ({ useMobileTokens: () => ({ foreground: "black" }) }));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPickerMenu: ({
    label,
    value,
    choices,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    choices: { key: string; label: string }[];
    onChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  ),
  MenuPicker: ({
    label,
    value,
    choices,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    choices: { key: string; label: string }[];
    onChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TextInput: ({
    accessibilityLabel,
    value,
    editable,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    editable?: boolean;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      disabled={!editable}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: api.t }) }));
vi.mock("./api/user-error", () => ({ errorText: (_error: unknown, fallback: string) => fallback }));
vi.mock("../components/model-settings-scope", () => ({
  ModelSettingsScope: ({ setting }: { setting: string }) => <div data-scope={setting} />,
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    label: string;
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <section>
      {children}
      {footer}
    </section>
  ),
  SettingsRow: ({
    title,
    detail,
    disabled,
    onPress,
    trailing,
  }: {
    title: string;
    detail?: string;
    disabled?: boolean;
    onPress?: () => void;
    trailing?: ReactNode;
  }) => (
    <div>
      {onPress ? (
        <button type="button" disabled={disabled} onClick={onPress}>
          {title}
        </button>
      ) : (
        title
      )}
      {detail}
      {trailing}
    </div>
  ),
  SettingsSwitch: ({
    label,
    value,
    disabled,
    onChange,
  }: {
    label: string;
    value: boolean;
    disabled: boolean;
    onChange: (next: boolean) => void;
  }) => (
    <label>
      {label}
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  ),
}));

import { ConfirmationSettings } from "../components/confirmation-settings";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let activeSpace: string;
let enabled: boolean;
let mode: "ask" | "auto" | "never";
let rules: Array<{ id: string; effect: string; matchKind: string; matchValue: string }>;
const requestContext = {
  apiBase: "https://one.example.test",
  sessionGeneration: 1,
  headers: { "x-rakazo-space-id": "space-a" },
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  activeSpace = "space-a";
  api.owner = "owner:1";
  enabled = false;
  mode = "ask";
  rules = [];
  api.capture.mockReset().mockResolvedValue(requestContext);
  api.rpc.mockReset().mockImplementation(
    async (
      procedure: string,
      input: {
        mode?: "ask" | "auto" | "never";
        enabled?: boolean;
        id?: string;
        effect?: string;
        matchKind?: string;
        matchValue?: string;
      } = {},
    ) => {
      if (procedure === "me") return { userId: "user", spaceId: activeSpace };
      if (procedure === "autoReview/get") return { enabled, mode, checkerAvailable: false };
      if (procedure === "autoReview/set") {
        mode = input.mode!;
        enabled = mode === "auto";
        return { enabled, mode, checkerAvailable: false };
      }
      if (procedure === "approvalRules/list") return rules;
      if (procedure === "approvalRules/set") {
        rules = [
          {
            id: "rule",
            effect: input.effect!,
            matchKind: input.matchKind!,
            matchValue: input.matchValue!,
          },
        ];
        return rules[0];
      }
      if (procedure === "approvalRules/remove") {
        rules = rules.filter((rule) => rule.id !== input.id);
        return { ok: true };
      }
      throw new Error("Unexpected procedure");
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function render(spaceId = "space-a") {
  return act(async () =>
    root.render(<ConfirmationSettings me={{ userId: "user", spaceId } as MobileMe} />),
  );
}
function button(label: string) {
  return [...host.querySelectorAll("button")].find((entry) => entry.textContent === label)!;
}
it("saves review and rules with the captured server/session/Space, and refreshes after removal", async () => {
  await render();
  expect(host.querySelector('[data-scope="confirmations"]')).toBeTruthy();
  await act(async () => selectMode("auto"));
  expect(api.rpc).toHaveBeenCalledWith(
    "autoReview/set",
    { mode: "auto" },
    { requestContext, skipSpaceAuthRecovery: true },
  );
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.value).toBe(
    "auto",
  );
  expect(host.textContent).toContain("Add a model in Settings to use this.");
  await act(async () => button("Ask before sending external email").click());
  expect(api.rpc).toHaveBeenCalledWith(
    "approvalRules/set",
    { effect: "require_approval", matchKind: "category", matchValue: "email" },
    { requestContext, skipSpaceAuthRecovery: true },
  );
  await act(async () => button("Remove").click());
  expect(api.rpc).toHaveBeenCalledWith(
    "approvalRules/remove",
    { id: "rule" },
    { requestContext, skipSpaceAuthRecovery: true },
  );
  expect(button("Remove")).toBeUndefined();
});
it("disables writes when the captured identity does not match the screen", async () => {
  activeSpace = "other";
  await render();
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.disabled).toBe(
    true,
  );
  expect(button("Ask before purchases").disabled).toBe(true);
  expect(api.rpc.mock.calls.map((call) => call[0])).toEqual(["me"]);
});
it("ignores an old Space's delayed rule read", async () => {
  let resolve!: (value: unknown[]) => void;
  const original = api.rpc.getMockImplementation()!;
  api.rpc.mockImplementationOnce(original);
  api.rpc.mockImplementationOnce(() => {
    const pendingResult = deferred<unknown[]>();
    resolve = pendingResult.resolve;
    return pendingResult.promise;
  });
  await render();
  activeSpace = "space-b";
  await render("space-b");
  await act(async () => resolve([{ id: "old", matchValue: "old-space-rule" }]));
  expect(host.textContent).not.toContain("old-space-rule");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.disabled).toBe(
    false,
  );
});
it("keeps failed saves retryable without showing an unsaved review choice", async () => {
  await render();
  api.rpc.mockRejectedValueOnce(new Error("offline"));
  await act(async () => selectMode("auto"));
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.value).toBe(
    "ask",
  );
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.disabled).toBe(
    false,
  );
  expect(host.textContent).toContain("Could not save approval rules");
});

async function textInput(value: string) {
  const input = host.querySelector<HTMLInputElement>('[aria-label="Match value"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it.each(["connector", "site"] as const)(
  "creates and removes a blocked %s with the captured owner",
  async (kind) => {
    await render();
    const select = host.querySelector<HTMLSelectElement>('[aria-label="Rule target"]')!;
    await act(async () => {
      select.value = kind;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await textInput("  demo  ");
    await act(async () => button("Block action").click());
    expect(api.rpc).toHaveBeenCalledWith(
      "approvalRules/set",
      { effect: "deny", matchKind: kind, matchValue: "demo" },
      { requestContext, skipSpaceAuthRecovery: true },
    );
    expect(host.textContent).toContain("Blocked");
    expect(host.querySelector<HTMLInputElement>('[aria-label="Match value"]')!.value).toBe("");
    await act(async () => button("Remove").click());
    expect(host.textContent).not.toContain("demo");
  },
);
it("suppresses double taps and preserves a failed block for retry", async () => {
  await render();
  await textInput("shell");
  const original = api.rpc.getMockImplementation()!;
  let reject!: (error: Error) => void;
  api.rpc.mockImplementation((method: string, input?: unknown, options?: unknown) => {
    const rejectGate = deferred<never>();
    reject = rejectGate.reject;
    return method === "approvalRules/set" ? rejectGate.promise : original(method, input, options);
  });
  const block = button("Block action");
  await act(async () => {
    block.click();
    block.click();
  });
  expect(api.rpc.mock.calls.filter(([method]) => method === "approvalRules/set")).toHaveLength(1);
  await act(async () => reject(new Error("offline")));
  expect(host.querySelector<HTMLInputElement>('[aria-label="Match value"]')!.value).toBe("shell");
  expect(block.disabled).toBe(false);
});
it("rejects a block tap after the endpoint owner changes", async () => {
  await render();
  await textInput("shell");
  api.owner = "owner:2";
  await act(async () => button("Block action").click());
  expect(api.rpc.mock.calls.some(([method]) => method === "approvalRules/set")).toBe(false);
});

function selectMode(mode: string) {
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!;
  select.value = mode;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}
it("saves every explicit confirmation mode without dropping rules", async () => {
  await render();
  await act(async () => button("Ask before purchases").click());
  for (const mode of ["never", "auto", "ask"]) {
    await act(async () => selectMode(mode));
    expect(api.rpc).toHaveBeenCalledWith(
      "autoReview/set",
      { mode },
      { requestContext, skipSpaceAuthRecovery: true },
    );
    expect(host.querySelector<HTMLSelectElement>('[aria-label="Confirmation mode"]')!.value).toBe(
      mode,
    );
    expect(host.textContent).toContain("Ask first");
  }
});

function changeRule(value: string) {
  const select = host.querySelector<HTMLSelectElement>('[aria-label="shell"]')!;
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}
it("edits each saved rule effect using its captured owner", async () => {
  rules = [{ id: "rule", effect: "deny", matchKind: "tool", matchValue: "shell" }];
  await render();
  for (const effect of ["always_allow", "require_approval", "deny"]) {
    await act(async () => changeRule(effect));
    expect(api.rpc).toHaveBeenCalledWith(
      "approvalRules/set",
      { effect, matchKind: "tool", matchValue: "shell" },
      { requestContext, skipSpaceAuthRecovery: true },
    );
    expect(host.querySelector<HTMLSelectElement>('[aria-label="shell"]')!.value).toBe(effect);
  }
});
it("does not display unsaved rule effects when the request fails", async () => {
  rules = [{ id: "rule", effect: "deny", matchKind: "tool", matchValue: "shell" }];
  await render();
  api.rpc.mockRejectedValueOnce(new Error("offline"));
  await act(async () => changeRule("always_allow"));
  expect(host.querySelector<HTMLSelectElement>('[aria-label="shell"]')!.value).toBe("deny");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="shell"]')!.disabled).toBe(false);
});
it("keeps mandatory tools and old category rules from offering Always allow", async () => {
  rules = [
    { id: "rule", effect: "deny", matchKind: "tool", matchValue: "create_space" },
    { id: "category", effect: "require_approval", matchKind: "category", matchValue: "purchase" },
  ];
  await render();
  const select = host.querySelector<HTMLSelectElement>('[aria-label="create_space"]')!;
  expect([...select.options].map((option) => option.value)).toEqual(["require_approval", "deny"]);
  expect(host.querySelector('select[aria-label="purchase"]')).toBeNull();
});
it("refuses to change a rule after the endpoint owner changes", async () => {
  rules = [{ id: "rule", effect: "deny", matchKind: "tool", matchValue: "shell" }];
  await render();
  api.owner = "owner:2";
  await act(async () => changeRule("always_allow"));
  expect(api.rpc.mock.calls.some(([method]) => method === "approvalRules/set")).toBe(false);
});
