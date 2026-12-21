import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  procedures: [] as string[],
  read: vi.fn(async (_input?: unknown, _options?: unknown) => ({ spaceOverride: false })),
  save: vi.fn(async (input: { enabled: boolean }, _options?: unknown) => ({
    spaceOverride: input.enabled,
  })),
  me: vi.fn(async () => ({ userId: "user", spaceId: "space-a" })),
  capture: vi.fn(async (_spaceId?: string) => ({
    apiBase: "https://one.example.test",
    headers: { "x-rakazo-space-id": "space-a" },
    sessionGeneration: 1,
  })),
}));
vi.mock("./api/session", () => ({
  currentSessionGeneration: () => 1,
  subscribeSessionGeneration: () => () => {},
}));

vi.mock("./api/api", () => ({
  currentApiBase: () => "https://one.example.test",
  selectedSpaceId: () => "other-space",
  currentApiEndpointGeneration: () => 1,
  currentSpaceSelectionGeneration: () => 1,
  subscribeSpaceSelection: () => () => {},
  subscribeApiBase: () => () => {},
  captureApiRequestContext: api.capture,
  rpc: async (path: string, input: unknown, options: unknown) => {
    api.procedures.push(path);
    if (path === "me") return api.me();
    if (path === "spaceSettings/overrides")
      return (await api.read(input, options)).spaceOverride ? ["models", "voice"] : [];
    if (path === "spaceSettings/setOverride") {
      const body = input as { setting: string; enabled: boolean };
      return (await api.save(body, options)).spaceOverride ? [body.setting] : [];
    }
    throw new Error("Unexpected procedure");
  },
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("./api/user-error", () => ({ errorText: (_cause: unknown, fallback: string) => fallback }));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <div>
      {children}
      {footer}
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
    onChange: (value: boolean) => void;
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

import { ModelSettingsScope } from "../components/model-settings-scope";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.procedures.length = 0;
  api.read.mockReset().mockResolvedValue({ spaceOverride: false });
  api.save.mockReset().mockImplementation(async ({ enabled }) => ({ spaceOverride: enabled }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function render(spaceId: string, onChange = vi.fn(async () => {})) {
  api.me.mockResolvedValue({ userId: "user", spaceId });
  api.capture.mockResolvedValue({
    apiBase: "https://one.example.test",
    headers: { "x-rakazo-space-id": spaceId },
    sessionGeneration: 1,
  });
  return act(async () =>
    root.render(<ModelSettingsScope userId="user" spaceId={spaceId} onChange={onChange} />),
  );
}
function checkbox() {
  return host.querySelector("input")!;
}
describe("model settings inheritance", () => {
  it("writes only the bound Space, then refreshes its models", async () => {
    const changed = vi.fn(async () => {});
    await render("space-a", changed);
    expect(checkbox().disabled).toBe(false);
    await act(async () => checkbox().click());
    expect(api.save).toHaveBeenCalledWith(
      { setting: "models", enabled: true },
      {
        skipSpaceAuthRecovery: true,
        requestContext: {
          apiBase: "https://one.example.test",
          headers: { "x-rakazo-space-id": "space-a" },
          sessionGeneration: 1,
        },
      },
    );
    expect(api.capture).toHaveBeenLastCalledWith("space-a");
    expect(checkbox().checked).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
  });
  it("ignores a previous Space's delayed read", async () => {
    let resolve!: (value: { spaceOverride: boolean }) => void;
    api.read.mockImplementationOnce(() => {
      const pendingResult = deferred<{ spaceOverride: boolean }>();
      resolve = pendingResult.resolve;
      return pendingResult.promise;
    });
    await render("space-a");
    expect(checkbox().disabled).toBe(true);
    await render("space-b");
    await act(async () => resolve({ spaceOverride: true }));
    expect(checkbox().checked).toBe(false);
  });
  it("does not refresh a new Space after an old save finishes", async () => {
    let resolve!: (value: { spaceOverride: boolean }) => void;
    api.save.mockImplementationOnce(() => {
      const pendingResult = deferred<{ spaceOverride: boolean }>();
      resolve = pendingResult.resolve;
      return pendingResult.promise;
    });
    const changed = vi.fn(async () => {});
    await render("space-a", changed);
    await act(async () => checkbox().click());
    expect(checkbox().disabled).toBe(true);
    await render("space-b", changed);
    await act(async () => resolve({ spaceOverride: true }));
    expect(checkbox().checked).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });
  it("keeps the control disabled when its settings could not be loaded", async () => {
    api.read.mockRejectedValueOnce(new Error("offline"));
    await render("space-a");
    expect(checkbox().disabled).toBe(true);
    expect(host.textContent).toContain("Could not load settings");
    expect(api.save).not.toHaveBeenCalled();
  });
});

it("binds voice overrides to the captured session and Space", async () => {
  const changed = vi.fn(async () => {});
  api.me.mockResolvedValue({ userId: "user", spaceId: "space-a" });
  api.capture.mockResolvedValue({
    apiBase: "https://one.example.test",
    headers: { "x-rakazo-space-id": "space-a" },
    sessionGeneration: 1,
  });
  await act(async () =>
    root.render(
      <ModelSettingsScope setting="voice" userId="user" spaceId="space-a" onChange={changed} />,
    ),
  );
  expect(host.textContent).toContain("Use different voice settings in this Space");
  await act(async () => checkbox().click());
  expect(api.procedures).toEqual(["me", "spaceSettings/overrides", "spaceSettings/setOverride"]);
  expect(api.save).toHaveBeenCalledWith(
    { setting: "voice", enabled: true },
    {
      skipSpaceAuthRecovery: true,
      requestContext: {
        apiBase: "https://one.example.test",
        headers: { "x-rakazo-space-id": "space-a" },
        sessionGeneration: 1,
      },
    },
  );
  expect(changed).toHaveBeenCalledOnce();
});
