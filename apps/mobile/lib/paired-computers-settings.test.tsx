// @vitest-environment jsdom

import { UserDevicesController } from "@rakazo/core";
import type { ReactNode } from "react";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  owner: "session-a",
  listeners: new Set<() => void>(),
  confirms: [] as (() => void)[],
  request: vi.fn(),
}));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect]),
}));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => mocks.owner,
  subscribeMobileRequestOwner: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));
vi.mock("./user-devices", () => ({
  createMobileUserDevices: (owner: string) =>
    new UserDevicesController({ current: () => mocks.owner === owner, request: mocks.request }),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("./native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
  ActivityIndicator: () => <span>Loading</span>,
  Alert: {
    alert: (_title: string, _message: string, actions: { onPress?: () => void }[]) => {
      mocks.confirms.push(actions.at(-1)!.onPress!);
    },
  },
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled: boolean;
    onPress(): void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ label, children }: { label: string; children: ReactNode }) => (
    <section>
      {label}
      {children}
    </section>
  ),
  SettingsRow: ({
    title,
    detail,
    trailing,
    disabled,
    onPress,
  }: {
    title: string;
    detail?: string;
    trailing?: ReactNode;
    disabled?: boolean;
    onPress?(): void;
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
}));

import { PairedComputersSettings } from "../components/paired-computers-settings";

const device = { deviceId: "device_1", name: "Test computer", connected: false };
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!button) throw new Error(`Missing ${text}`);
  await act(async () => button.click());
}
async function render(userId = "owner_1") {
  await act(async () => root.render(<PairedComputersSettings userId={userId} />));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.owner = "session-a";
  mocks.confirms = [];
  mocks.request
    .mockReset()
    .mockImplementation(async (_path, init) =>
      init.method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ devices: [device] }),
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
it("shows paired computers and waits for native confirmation", async () => {
  await render();
  expect(host.textContent).toContain(device.name);
  expect(host.textContent).toContain("Offline");
  await click("Remove");
  expect(mocks.request.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
  await act(async () => mocks.confirms[0]!());
  expect(mocks.request.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(1);
});
it("ignores a removal confirmation opened for a previous account", async () => {
  await render();
  await click("Remove");
  mocks.owner = "session-b";
  await act(async () => {
    for (const listener of mocks.listeners) listener();
  });
  await act(async () => mocks.confirms[0]!());
  expect(mocks.request.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
});
it("requires Reload after a confirmed removal cannot refresh", async () => {
  await render();
  mocks.request.mockImplementation(
    async (_path, init) => new Response(null, { status: init.method === "DELETE" ? 204 : 503 }),
  );
  await click("Remove");
  await act(async () => mocks.confirms[0]!());
  expect(host.textContent).toContain("Could not load computers");
  expect(
    [...host.querySelectorAll("button")].find((node) => node.textContent === "Remove")!.disabled,
  ).toBe(true);
  mocks.request.mockImplementation(async () => Response.json({ devices: [] }));
  await click("Reload");
  expect(host.textContent).toContain("No paired computers");
});
it("does not load until an account is known", async () => {
  await render("");
  expect(mocks.request).not.toHaveBeenCalled();
});
