import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CredentialsEditor } from "../app/credentials";
import { rpc } from "./api/api";

const state = vi.hoisted(() => ({
  endpoint: "https://one.example.test",
  listeners: new Set<() => void>(),
}));
vi.mock("./api/api", () => ({
  selectedSpaceId: () => "space-1",
  currentApiBase: () => state.endpoint,
  currentSpaceSelectionGeneration: () => 0,
  subscribeSpaceSelection: () => () => undefined,
  subscribeApiBase: (fn: () => void) => {
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  },
  captureApiRequestContext: async () => ({
    apiBase: state.endpoint,
    sessionGeneration: 1,
    headers: { authorization: "Bearer fixture", "x-rakazo-space-id": "space-1" },
  }),
  rpc: vi.fn(),
}));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => undefined,
}));
vi.mock("./i18n/i18n", () => {
  const t = (text: string) => text;
  return { useI18n: () => ({ t }) };
});
vi.mock("./native/native", () => ({
  useMobileTokens: () => ({}),
  useThemedStyles: () => ({ placeholder: {} }),
}));
vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("expo-router", () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({}) }));
vi.mock("../components/native/glass-title", () => ({ glassHeaderOptions: () => ({}) }));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPicker: ({
    value,
    choices,
    onChange,
  }: {
    value: string;
    choices: { key: string; label: string }[];
    onChange: (key: string) => void;
  }) => (
    <select aria-label="Type" value={value} onChange={(event) => onChange(event.target.value)}>
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  ),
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
vi.mock("../components/native/native-switch", () => ({
  NativeSwitch: ({
    value,
    disabled,
    onValueChange,
    accessibilityLabel,
  }: {
    value: boolean;
    disabled: boolean;
    onValueChange: (value: boolean) => void;
    accessibilityLabel: string;
  }) => (
    <input
      type="checkbox"
      checked={value}
      disabled={disabled}
      aria-label={accessibilityLabel}
      onChange={(event) => onValueChange(event.target.checked)}
    />
  ),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
    secureTextEntry,
    editable,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
    secureTextEntry: boolean;
    editable?: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      type={secureTextEntry ? "password" : "text"}
      disabled={editable === false}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
  Alert: { alert: vi.fn() },
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === label);
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => button.click());
}
async function input(label: string, value: string) {
  const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  if (!field) throw new Error(`Missing ${label}`);
  const select = field instanceof HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      select ? HTMLSelectElement.prototype : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.endpoint = "https://one.example.test";
  vi.mocked(rpc).mockReset().mockResolvedValue([]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it("saves a structured card to the captured Vault and clears its protected fields before completion", async () => {
  let complete: (value: unknown) => void = () => undefined;
  vi.mocked(rpc).mockImplementation(async (path) => {
    const completeGate = deferred<unknown>();
    complete = completeGate.resolve;
    return path === "vault/put" ? completeGate.promise : [];
  });
  await act(async () => root.render(<CredentialsEditor vaultScope="account" />));
  await click("Add credential");
  await input("Title", "Travel");
  await input("Type", "card");
  await input("Card number", "4242 4242 4242 4242");
  await input("Expiry", "08/30");
  await input("Security code", "123");
  await click("Save");
  expect(rpc).toHaveBeenCalledWith(
    "vault/put",
    expect.objectContaining({
      scope: "account",
      destination: { name: undefined, origin: "", auth: { type: "card" } },
      title: "Travel",
      value: JSON.stringify({ number: "4242424242424242", expMonth: 8, expYear: 2030, cvc: "123" }),
    }),
    expect.objectContaining({
      requestContext: expect.objectContaining({ apiBase: "https://one.example.test" }),
    }),
  );
  expect(host.querySelector<HTMLInputElement>('[aria-label="Card number"]')!.value).toBe("");
  await act(async () => complete({}));
  expect(host.querySelector('[aria-label="Card number"]')).toBeNull();
});
it("edits metadata without sending or requesting a protected value", async () => {
  vi.mocked(rpc).mockResolvedValue([
    {
      name: "work",
      origin: "",
      auth: { type: "card" },
      title: "Work",
      note: "Business",
      preview: { card: { brand: "Visa", last4: "4242", expMonth: 8, expYear: 2030 } },
    },
  ]);
  await act(async () => root.render(<CredentialsEditor vaultScope="account" />));
  expect(host.textContent).toContain("Expires");
  await click("Edit details");
  await input("Title", "Travel");
  await click("Save");
  expect(rpc).toHaveBeenCalledWith(
    "vault/put",
    {
      scope: "account",
      destination: { name: "work", origin: "", auth: { type: "card" } },
      title: "Travel",
      note: "Business",
    },
    expect.anything(),
  );
  expect(vi.mocked(rpc).mock.calls.some(([path]) => path === "vault/reveal")).toBe(false);
});
it("clears contact and card draft values when the server changes", async () => {
  await act(async () => root.render(<CredentialsEditor vaultScope="account" />));
  await click("Add credential");
  await input("Type", "card");
  await input("Card number", "4242424242424242");
  await act(async () => {
    state.endpoint = "https://two.example.test";
    for (const listener of state.listeners) listener();
  });
  expect(host.querySelector('[aria-label="Card number"]')).toBeNull();
  expect(host.innerHTML).not.toContain("4242424242424242");
});

it("saves named native fields only when the selected server advertises them", async () => {
  vi.mocked(rpc).mockImplementation(async (path) =>
    path === "me" ? { vaultLoginFieldsAvailable: true } : [],
  );
  await act(async () => root.render(<CredentialsEditor vaultScope="account" />));
  await click("Add credential");
  await input("Site", "https://members.example.test");
  await input("Username", "member-123");
  await input("Password", "fixture-password");
  await click("Add field");
  const labels = host.querySelectorAll<HTMLInputElement>('[aria-label="Label"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      labels[2],
      "PIN",
    );
    labels[2]!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await input("PIN", "1234");
  await input("Authenticator key", "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  expect(host.querySelector<HTMLInputElement>('[aria-label="PIN"]')!.type).toBe("password");
  await click("Save");
  const saved = vi.mocked(rpc).mock.calls.find(([path]) => path === "vault/put")![1] as {
    value: string;
  };
  expect(JSON.parse(saved.value)).toMatchObject({
    fields: expect.arrayContaining([{ label: "PIN", value: "1234", hidden: true }]),
    otp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  });
  expect(host.querySelector('[aria-label="PIN"]')).toBeNull();
});
it("keeps username/password wire compatibility with an older server", async () => {
  await act(async () => root.render(<CredentialsEditor vaultScope="account" />));
  await click("Add credential");
  await input("Site", "https://members.example.test");
  await input("Username", "member-123");
  await input("Password", "fixture-password");
  expect(host.querySelector('[aria-label="Authenticator key"]')).toBeNull();
  await click("Save");
  const saved = vi.mocked(rpc).mock.calls.find(([path]) => path === "vault/put")![1] as {
    value: string;
  };
  expect(JSON.parse(saved.value)).toEqual({ username: "member-123", password: "fixture-password" });
});
