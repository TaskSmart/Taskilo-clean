// @vitest-environment jsdom

import type { Deferred } from "@rakazo/core/test-async";
import { deferred } from "@rakazo/core/test-async";
import type * as ReactModule from "react";

import type { ComponentProps, ReactNode } from "react";

import { act } from "react";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { authClient } from "../../lib/auth/auth";

import type * as Passkeys from "../../lib/auth/passkeys";

import { usePasskeysVersion } from "../../lib/auth/passkeys";

import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";

import { PasskeySettings } from "./PasskeySettings";

const mocks = vi.hoisted(() => ({
  t: (strings: TemplateStringsArray) => strings.join(""),
  supported: true,
}));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: mocks.t }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@rakazo/ui-web", async () => {
  const { createContext, useContext } = await vi.importActual<typeof ReactModule>("react");
  const Dialog = createContext<(open: boolean) => void>(() => {});
  const Plain = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Button: ({
      variant: _variant,
      ...props
    }: ComponentProps<"button"> & {
      variant?: string;
    }) => <button {...props} />,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Label: ({ htmlFor, children, ...props }: ComponentProps<"label">) => (
      <label htmlFor={htmlFor} {...props}>
        {children}
      </label>
    ),

    AlertDialog: ({
      children,
      onOpenChange,
    }: {
      children: ReactNode;
      onOpenChange: (open: boolean) => void;
    }) => (
      <Dialog.Provider value={onOpenChange}>
        <div role="alertdialog">{children}</div>
      </Dialog.Provider>
    ),
    AlertDialogAction: ({ children, disabled, onClick }: ComponentProps<"button">) => (
      <button type="button" disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    AlertDialogCancel: function Cancel({ children, disabled }: ComponentProps<"button">) {
      const change = useContext(Dialog);
      return (
        <button type="button" disabled={disabled} onClick={() => change(false)}>
          {children}
        </button>
      );
    },
    AlertDialogContent: Plain,
    AlertDialogDescription: Plain,
    AlertDialogFooter: Plain,
    AlertDialogHeader: Plain,
    AlertDialogTitle: Plain,
  };
});

vi.mock("../../lib/auth/auth", () => ({
  authClient: {
    passkey: {
      listUserPasskeys: vi.fn(),
      addPasskey: vi.fn(),
      updatePasskey: vi.fn(),
      deletePasskey: vi.fn(),
    },
  },
}));

vi.mock("../../lib/auth/passkeys", async (importActual) => ({
  ...(await importActual<typeof Passkeys>()),
  usePasskeysSupported: () => mocks.supported,
}));

let host: HTMLDivElement;

let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.supported = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function button(text: string, container: ParentNode = host) {
  const found = [...container.querySelectorAll("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === text,
  );
  expect(found).toBeDefined();
  return found!;
}

it("waits for the list, then requires confirmation before removing a key", async () => {
  vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
    data: [{ id: "key-1", name: "Laptop", createdAt: new Date().toISOString() }],
    error: null,
  } as never);
  vi.mocked(authClient.passkey.deletePasskey).mockResolvedValue({
    data: { status: true },
    error: null,
  } as never);
  await act(async () => root.render(<PasskeySettings />));
  expect(host.textContent).toContain("Laptop");
  expect(host.textContent).not.toContain("Retry");
  await act(async () => button("Delete").click());
  expect(authClient.passkey.deletePasskey).not.toHaveBeenCalled();
  await act(async () => button("Cancel").click());
  expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  await act(async () => button("Delete").click());
  await act(async () => button("Delete", host.querySelector('[role="alertdialog"]')!).click());
  expect(authClient.passkey.deletePasskey).toHaveBeenCalledWith({ id: "key-1" });
  expect(authClient.passkey.listUserPasskeys).toHaveBeenCalledTimes(2);
});

it("keeps adding disabled until a failed list is successfully retried", async () => {
  vi.mocked(authClient.passkey.listUserPasskeys).mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<PasskeySettings />));
  expect(button("Add passkey").disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
    data: [],
    error: null,
  } as never);
  await act(async () => button("Retry").click());
  expect(button("Add passkey").disabled).toBe(false);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("does not request metadata on unsupported clients", async () => {
  mocks.supported = false;
  await act(async () => root.render(<PasskeySettings />));
  expect(host.childElementCount).toBe(0);
  expect(authClient.passkey.listUserPasskeys).not.toHaveBeenCalled();
});

function buttonNamed(label: string) {
  return [...host.querySelectorAll("button")].find((button) => button.textContent === label);
}

it("reports a failed load with a retry instead of an empty list", async () => {
  vi.mocked(authClient.passkey.listUserPasskeys)
    .mockResolvedValueOnce({ data: null, error: { status: 500 } } as never)
    .mockResolvedValueOnce({
      data: [{ id: "passkey-1", name: "Laptop", createdAt: new Date().toISOString() }],
      error: null,
    } as never);
  await act(async () => root.render(<PasskeySettings />));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  await act(async () => buttonNamed("Retry")?.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector("li")?.textContent).toContain("Laptop");
});

it("reloads after adding a passkey", async () => {
  vi.mocked(authClient.passkey.listUserPasskeys)
    .mockResolvedValueOnce({ data: [], error: null } as never)
    .mockResolvedValueOnce({
      data: [{ id: "passkey-1", name: null, createdAt: new Date().toISOString() }],
      error: null,
    } as never);
  vi.mocked(authClient.passkey.addPasskey).mockResolvedValue({
    data: { id: "passkey-1" },
    error: null,
  } as never);
  await act(async () => root.render(<PasskeySettings />));
  expect(host.querySelectorAll("li")).toHaveLength(0);
  await act(async () => buttonNamed("Add passkey")?.click());
  expect(host.querySelectorAll("li")).toHaveLength(1);
});

it("tells other passkey views about a passkey added after leaving the list", async () => {
  vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
    data: [],
    error: null,
  } as never);
  let added!: Deferred<{
    data: {
      id: string;
    };
    error: null;
  }>;
  vi.mocked(authClient.passkey.addPasskey).mockImplementation(() => {
    added = deferred();
    return added.promise as never;
  });
  const versions: number[] = [];
  function Offer() {
    versions.push(usePasskeysVersion());
    return null;
  }
  await act(async () =>
    root.render(
      <>
        <Offer />
        <PasskeySettings />
      </>,
    ),
  );
  await act(async () => buttonNamed("Add passkey")?.click());
  await act(async () => root.render(<Offer />));
  const before = versions.at(-1);
  await act(async () => added.resolve({ data: { id: "passkey-1" }, error: null }));
  expect(versions.at(-1)).toBe((before ?? 0) + 1);
});

it.each([{ isComposing: true }, { keyCode: 229 }])(
  "keeps a passkey rename open on the Escape that ends an IME composition (%o)",
  async (composition) => {
    vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
      data: [{ id: "passkey-1", name: "Laptop", createdAt: new Date().toISOString() }],
      error: null,
    } as never);
    await act(async () => root.render(<PasskeySettings />));
    await act(async () => button("Rename").click());
    const pressEscape = (init: KeyboardEventInit) =>
      act(async () => {
        host
          .querySelector("input")
          ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...init }));
      });
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    await pressEscape(composition);
    window.removeEventListener("keydown", onWindowKey);
    expect(host.querySelector("input")?.value).toBe("Laptop");
    // A composing Escape must not reach page-level Escape listeners such as the reply chip.
    expect(onWindowKey).not.toHaveBeenCalled();
    await pressEscape({});
    expect(host.querySelector("input")).toBeNull();
  },
);
