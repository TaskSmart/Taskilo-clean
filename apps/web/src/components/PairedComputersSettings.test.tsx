// @vitest-environment jsdom

import { USER_DEVICE_ACCOUNT_HEADER, USER_DEVICE_OWNER_SESSION_HEADER } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: { data: { user: { id: "owner_1" }, session: { id: "session_1" } } },
  bridge: undefined as unknown,
}));
vi.mock("../lib/auth/auth", () => ({ authClient: { useSession: () => mocks.session } }));
vi.mock("../lib/platform/desktop", () => ({ desktopBridge: () => mocks.bridge }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button type="button" {...props} />
  ),
  Label: ({ htmlFor, children, ...props }: ComponentProps<"label">) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: { checked: boolean; onCheckedChange(value: boolean): void } & ComponentProps<"button">) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      {...props}
    />
  ),
}));

import { PairedComputersSettings } from "./PairedComputersSettings";

const device = { deviceId: "device_1", name: "Test computer", connected: true };
const fetchMock = vi.fn<typeof fetch>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const available = { available: true, deviceId: null, allowed: false, message: null };
async function render() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <StrictMode>
          <PairedComputersSettings />
        </StrictMode>
      </QueryClientProvider>,
    ),
  );
}
async function click(text: string, last = false) {
  const buttons = [...host.querySelectorAll("button")].filter((node) => node.textContent === text);
  const button = last ? buttons.at(-1) : buttons[0];
  if (!button) throw new Error(`Missing ${text}`);
  await act(async () => button.click());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  mocks.session.data = { user: { id: "owner_1" }, session: { id: "session_1" } };
  mocks.bridge = undefined;
  fetchMock
    .mockReset()
    .mockImplementation(async (_url, init) =>
      init?.method === "DELETE"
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
it("renders the account list and binds cookie requests to its expected owner", async () => {
  await render();
  expect(host.textContent).toContain("Test computer");
  expect(host.textContent).toContain("Connected");
  expect(host.querySelector('[role="switch"]')).toBeNull();
  for (const [url, init] of fetchMock.mock.calls) {
    expect(new URL(String(url)).origin).toBe(window.location.origin);
    expect(init?.credentials).toBe("include");
    const headers = new Headers(init?.headers);
    expect(headers.get(USER_DEVICE_ACCOUNT_HEADER)).toBe("owner_1");
    expect(headers.get(USER_DEVICE_OWNER_SESSION_HEADER)).toBe("session_1");
  }
});
it("asks before removing and supports cancellation", async () => {
  await render();
  await click("Remove");
  expect(host.textContent).toContain("Remove computer?");
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
  await click("Cancel");
  expect(host.textContent).not.toContain("Remove computer?");
  await click("Remove");
  await click("Remove", true);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
});
it("disables further mutations until Reload after a committed removal cannot refresh", async () => {
  await render();
  fetchMock.mockImplementation(
    async (_url, init) => new Response(null, { status: init?.method === "DELETE" ? 204 : 503 }),
  );
  await click("Remove");
  await click("Remove", true);
  expect(host.textContent).toContain("Could not load computers");
  const remove = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "Remove",
  )!;
  expect(remove.disabled).toBe(true);
  fetchMock.mockImplementation(async () => Response.json({ devices: [] }));
  await click("Reload");
  expect(host.textContent).toContain("No paired computers");
});
it("hides old account names immediately and ignores its late response", async () => {
  const held = deferred<Response>();
  fetchMock.mockImplementation(() => held.promise);
  await render();
  mocks.session.data = { user: { id: "owner_2" }, session: { id: "session_2" } };
  fetchMock.mockImplementation(async () => Response.json({ devices: [] }));
  await render();
  await act(async () => held.resolve(Response.json({ devices: [device] })));
  expect(host.textContent).not.toContain(device.name);
  expect(host.textContent).toContain("No paired computers");
});
it("enables this Mac only through native consent intent", async () => {
  const setAllowed = vi.fn(async (allowed: boolean) => ({
    ...available,
    allowed,
    deviceId: "device_1",
  }));
  mocks.bridge = { deviceAccess: { state: async () => available, setAllowed } };
  await render();
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  await act(async () => toggle.click());
  expect(setAllowed).toHaveBeenCalledExactlyOnceWith(true);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});
it("ignores late native state after a newer toggle result", async () => {
  const held = deferred<typeof available>();
  let calls = 0;
  mocks.bridge = {
    deviceAccess: {
      state: () => (++calls <= 2 ? Promise.resolve(available) : held.promise),
      setAllowed: async () => ({ ...available, allowed: true }),
    },
  };
  await render();
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => host.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
  await act(async () => held.resolve(available));
  expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
});
it("keeps native access hidden on unsupported desktop builds", async () => {
  mocks.bridge = {
    deviceAccess: { state: async () => ({ ...available, available: false }), setAllowed: vi.fn() },
  };
  await render();
  expect(host.querySelector('[role="switch"]')).toBeNull();
});

it("uses the current native device bridge for consent", async () => {
  const setAllowed = vi.fn(async (allowed: boolean) => ({
    deviceId: "device_1",
    name: "This computer",
    allowed,
  }));
  mocks.bridge = {
    device: {
      state: async () => ({ deviceId: null, name: "This computer", allowed: false }),
      setAllowed,
    },
  };
  await render();
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  await act(async () => toggle.click());
  expect(setAllowed).toHaveBeenCalledExactlyOnceWith(true);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});
