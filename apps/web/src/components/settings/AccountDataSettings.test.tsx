// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";

import type { ComponentProps, ReactNode } from "react";

import { act, StrictMode } from "react";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  token: vi.fn(),
  list: vi.fn(),
  security: vi.fn(),
  confirm: vi.fn(),
  code: vi.fn(),
  sso: vi.fn(),
  session: { data: { user: { id: "user-a" }, session: { id: "session-a" } }, isPending: false },
}));

vi.mock("../../lib/auth/auth", () => ({
  authClient: { useSession: () => mocks.session, signIn: { social: mocks.sso } },
}));

vi.mock("../../lib/auth/account-security", () => ({
  fetchAccountSecurity: mocks.security,
  confirmIdentity: mocks.confirm,
  requestIdentityCode: mocks.code,
}));

vi.mock("../../lib/auth/sso-flow", () => ({
  runSsoFlow: (begin: (redirect: boolean, url: (s: string) => string) => Promise<unknown>) =>
    begin(true, (s) => s),
}));

import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";

const reportClientError = vi.hoisted(() => vi.fn());

vi.mock("../../lib/platform/monitoring", () => ({ reportClientError }));

vi.mock("../../lib/query/rpc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/query/rpc")>();
  const rpc = { export: { accountToken: mocks.token }, spaces: { list: mocks.list } };
  return {
    ...actual,
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    recheckSessionOnUnauthorized: () => undefined,
  };
});

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & {
    variant?: string;
    size?: string;
  }) => <button type="button" {...props} />,
  Spinner: () => null,
  Dialog: ({
    children,
    onOpenChange,
  }: {
    children: ReactNode;
    onOpenChange: (open: boolean) => void;
  }) => (
    <div role="dialog">
      {children}
      <button type="button" onClick={() => onOpenChange(false)}>
        Dismiss
      </button>
    </div>
  ),
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Label: ({ htmlFor, children }: ComponentProps<"label">) => (
    <label htmlFor={htmlFor}>{children}</label>
  ),
}));

import { selectSpace } from "../../lib/query/rpc";

vi.mock("../ai/primitives", () => ({
  SuccessPop: ({ label }: { label: string }) => <span data-testid="success">{label}</span>,
}));

import { AccountDataSettings } from "./AccountDataSettings";

let container: HTMLDivElement;

let root: ReturnType<typeof createRoot>;

const fetchMock = vi.fn();

const downloaded: string[] = [];

const security = {
  hasPassword: true,
  passwordChangeEnabled: true,
  freshOidcAuth: false,
  ssoLinked: false,
  emailDeletion: false,
  sso: null,
};

const required = () =>
  Object.assign(new Error("Confirm it's you"), { code: "IDENTITY_CONFIRMATION_REQUIRED" });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  mocks.session = {
    data: { user: { id: "user-a" }, session: { id: "session-a" } },
    isPending: false,
  };
  mocks.security.mockResolvedValue(security);
  mocks.confirm.mockResolvedValue(undefined);
  mocks.code.mockResolvedValue(undefined);
  mocks.token.mockResolvedValue({ token: "tok/en+1" });
  mocks.list.mockResolvedValue({ spaces: [{ id: "new-space" }] });
  selectSpace("space-a");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloaded.push(this.getAttribute("href")!);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  downloaded.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetchMock.mockReset();
});

async function render(onImported?: () => Promise<void>) {
  await act(async () =>
    root.render(
      <StrictMode>
        <AccountDataSettings onImported={onImported} />
      </StrictMode>,
    ),
  );
}

function button(label: string) {
  const el = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (e) => e.textContent === label,
  );
  if (!el) throw new Error(`Missing button ${label}`);
  return el;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function input(selector: string, value: string) {
  await act(async () => {
    const el = container.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(file = new File(["zip"], "account.zip", { type: "application/zip" })) {
  await act(async () => {
    const el = container.querySelector<HTMLInputElement>('[data-testid="account-import-file"]')!;
    Object.defineProperty(el, "files", { configurable: true, value: [file] });
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return file;
}

it("uses a native browser download and captures the Space for the confirmed token", async () => {
  await render();
  await click("Export");
  expect(downloaded).toEqual(["/api/account/export?token=tok%2Fen%2B1"]);
  expect(mocks.token).toHaveBeenCalledWith(
    undefined,
    expect.objectContaining({ context: { spaceId: "space-a" }, signal: expect.any(AbortSignal) }),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it("confirms a password once, clears the proof and retries the token once", async () => {
  const confirmation = deferred<void>();
  mocks.confirm.mockReturnValue(confirmation.promise);
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  await input('input[type="password"]', "synthetic-password");
  await click("Continue");
  expect(mocks.confirm).toHaveBeenCalledWith(
    { password: "synthetic-password" },
    expect.any(AbortSignal),
  );
  expect(container.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
  expect(downloaded).toEqual([]);
  await act(async () => confirmation.resolve());
  expect(mocks.token).toHaveBeenCalledTimes(2);
  expect(downloaded).toHaveLength(1);
});

it("does not loop when confirmation is still required after the retry", async () => {
  mocks.token.mockRejectedValue(required());
  await render();
  await click("Export");
  await input('input[type="password"]', "synthetic-password");
  await click("Continue");
  expect(mocks.token).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(downloaded).toEqual([]);
});

it("dismisses identity confirmation without retrying or showing an action error", async () => {
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  await click("Dismiss");
  expect(mocks.token).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("uses email confirmation when password authentication is disabled", async () => {
  mocks.security.mockResolvedValue({
    ...security,
    passwordChangeEnabled: false,
    emailDeletion: true,
  });
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  expect(container.querySelector('input[type="password"]')).toBeNull();
  await click("Send confirmation code");
  await input('input[inputmode="numeric"]', "12x3456");
  await click("Continue");
  expect(mocks.code).toHaveBeenCalledTimes(1);
  expect(mocks.confirm).toHaveBeenCalledWith({ code: "123456" }, expect.any(AbortSignal));
  expect(downloaded).toHaveLength(1);
});

it("rechecks the protected action after linked SSO succeeds", async () => {
  mocks.security.mockResolvedValue({ ...security, hasPassword: false, sso: { name: "Company" } });
  mocks.sso.mockResolvedValue({ error: null });
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  await click("Sign in again");
  expect(mocks.sso).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "oidc", additionalData: { reauthenticate: true } }),
  );
  expect(downloaded).toHaveLength(1);
});

it("renders an unavailable confirmation method as an error", async () => {
  mocks.security.mockResolvedValue({ ...security, hasPassword: false });
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not continue");
});

it("uploads the file directly once, then refreshes Spaces without changing selection", async () => {
  fetchMock.mockResolvedValue(Response.json({ spaces: [] }));
  const onImported = vi.fn();
  await render(onImported);
  const file = await choose();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/account/import");
  expect(init).toMatchObject({
    method: "POST",
    credentials: "include",
    redirect: "error",
    body: file,
  });
  expect(init.headers.get("content-type")).toBe("application/zip");
  expect(init.headers.get("x-rakazo-space-id")).toBe("space-a");
  expect(onImported).toHaveBeenCalledWith([{ id: "new-space" }]);
  expect(container.querySelector('[data-testid="success"]')).not.toBeNull();
  expect(localStorage.getItem("rakazo:space-id")).toBe("space-a");
  expect(container.querySelector<HTMLInputElement>('input[type="file"]')!.value).toBe("");
});

it("retains import success after a list refresh fails and offers reload without replaying it", async () => {
  fetchMock.mockResolvedValue(Response.json({}));
  mocks.list.mockRejectedValueOnce(new Error("offline"));
  await render(vi.fn());
  await choose();
  expect(container.querySelector('[data-testid="success"]')).not.toBeNull();
  expect(button("Reload")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([401, 503])(
  "shows an HTTP %s import failure without replaying the mutation",
  async (status) => {
    fetchMock.mockResolvedValue(Response.json({ error: "Cleanup is pending." }, { status }));
    await render();
    await choose();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Cleanup is pending.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.list).not.toHaveBeenCalled();
  },
);

it("bounds malformed error responses", async () => {
  fetchMock.mockResolvedValue(new Response("x".repeat(70 * 1024), { status: 500 }));
  await render();
  await choose();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not continue");
});

it.each([0, 4 * 1024 ** 3 + 1])("rejects invalid archive size %s before upload", async (size) => {
  const file = new File(["zip"], "account.zip");
  Object.defineProperty(file, "size", { value: size });
  await render();
  await choose(file);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Invalid account archive");
});

it("serializes repeated file events while upload is pending", async () => {
  const pending = deferred<Response>();
  fetchMock.mockReturnValue(pending.promise);
  await render();
  await choose();
  await choose();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(Response.json({})));
});

it.each(["Space", "session", "account", "unmount"])(
  "ignores a token returned after an ownership change: %s",
  async (change) => {
    const pending = deferred<{
      token: string;
    }>();
    mocks.token.mockReturnValue(pending.promise);
    await render();
    await click("Export");
    const signal = mocks.token.mock.calls[0]![1].signal;
    if (change === "Space")
      await act(async () => {
        selectSpace("space-b");
        selectSpace("space-a");
      });
    else if (change === "unmount") await act(async () => root.render(null));
    else {
      if (change === "session") mocks.session.data.session.id = "session-b";
      else mocks.session.data.user.id = "user-b";
      await render();
    }
    await act(async () => pending.resolve({ token: "stale" }));
    expect(signal.aborted).toBe(true);
    expect(downloaded).toEqual([]);
  },
);

it("cancels a pending confirmation before Space changes and never retries it", async () => {
  const pending = deferred<void>();
  mocks.confirm.mockReturnValue(pending.promise);
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  await input('input[type="password"]', "synthetic-password");
  await click("Continue");
  const signal = mocks.confirm.mock.calls[0]![1];
  await act(async () => {
    selectSpace("space-b");
  });
  await act(async () => pending.resolve());
  expect(signal.aborted).toBe(true);
  expect(mocks.token).toHaveBeenCalledTimes(1);
  expect(downloaded).toEqual([]);
});

it("ignores an upload result and cancels its body after a session change", async () => {
  const pending = deferred<Response>();
  fetchMock.mockReturnValue(pending.promise);
  const cancel = vi.fn();
  await render(vi.fn());
  await choose();
  mocks.session.data.session.id = "session-b";
  await render();
  await act(async () => pending.resolve({ ok: true, body: { cancel } } as unknown as Response));
  expect(fetchMock.mock.calls[0]![1].signal.aborted).toBe(true);
  expect(cancel).toHaveBeenCalled();
  expect(mocks.list).not.toHaveBeenCalled();
  expect(container.querySelector('[data-testid="success"]')).toBeNull();
});

it("does not deliver a navigation refresh to the next account", async () => {
  const pending = deferred<{
    spaces: never[];
  }>();
  mocks.list.mockReturnValue(pending.promise);
  fetchMock.mockResolvedValue(Response.json({}));
  const onImported = vi.fn();
  await render(onImported);
  await choose();
  mocks.session.data.user.id = "user-b";
  await render(onImported);
  await act(async () => pending.resolve({ spaces: [] }));
  expect(onImported).not.toHaveBeenCalled();
});

it("closes a confirmation when the page is hidden", async () => {
  mocks.token.mockRejectedValueOnce(required());
  await render();
  await click("Export");
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(mocks.token).toHaveBeenCalledTimes(1);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

it("keeps the successful import committed when disposing of the response fails", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    body: { cancel: vi.fn().mockRejectedValue(new Error("already closed")) },
  });
  const onImported = vi.fn();
  await render(onImported);
  await choose();
  expect(onImported).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-testid="success"]')).not.toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("cancels a download attempt after a cross-tab Space change", async () => {
  const pending = deferred<{
    token: string;
  }>();
  mocks.token.mockReturnValue(pending.promise);
  await render();
  await click("Export");
  await act(async () => {
    localStorage.setItem("rakazo:space-id", "space-b");
    window.dispatchEvent(new StorageEvent("storage", { key: "rakazo:space-id" }));
  });
  await act(async () => pending.resolve({ token: "stale" }));
  expect(downloaded).toEqual([]);
  expect(mocks.token.mock.calls[0]![1].signal.aborted).toBe(true);
});

it("preserves a pending operation when the same Space is selected again", async () => {
  const pending = deferred<{
    token: string;
  }>();
  mocks.token.mockReturnValue(pending.promise);
  await render();
  await click("Export");
  await act(async () => {
    selectSpace("space-a");
  });
  await act(async () => pending.resolve({ token: "current" }));
  expect(downloaded).toEqual(["/api/account/export?token=current"]);
});

it("expires a confirmation after one minute without retrying it", async () => {
  vi.useFakeTimers();
  try {
    mocks.token.mockRejectedValueOnce(required());
    await render();
    await click("Export");
    await act(async () => {
      vi.advanceTimersByTime(60000);
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.token).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

async function chooseFile(file: File) {
  const input = container.querySelector<HTMLInputElement>('[data-testid="account-import-file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("confirms identity before minting the export token, then downloads it by link", async () => {
  const clicked: HTMLAnchorElement[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this);
  });
  mocks.token
    .mockRejectedValueOnce(
      Object.assign(new Error("Confirm it's you"), { code: "IDENTITY_CONFIRMATION_REQUIRED" }),
    )
    .mockResolvedValueOnce({ token: "tok/en+1" });
  await render();
  await act(async () => button("Export").click());
  expect(clicked).toHaveLength(0);
  await input('input[type="password"]', "synthetic-password");
  await click("Continue");
  expect(mocks.token).toHaveBeenCalledTimes(2);
  expect(clicked).toHaveLength(1);
  const link = new URL(clicked[0]!.href);
  expect(link.pathname).toBe("/api/account/export");
  expect(link.searchParams.get("token")).toBe("tok/en+1");
  expect(clicked[0]!.hasAttribute("download")).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("uploads the chosen archive and refreshes spaces", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ spaces: [{ id: "space_1", name: "Imported" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const onImported = vi.fn(async () => undefined);
  await render(onImported);
  const file = new File(["zip"], "rakazo-export.zip", { type: "application/zip" });
  await chooseFile(file);
  expect(fetchMock).toHaveBeenCalledWith("/api/account/import", {
    method: "POST",
    headers: new Headers({ "content-type": "application/zip", "x-rakazo-space-id": "space-a" }),
    credentials: "include",
    redirect: "error",
    signal: expect.any(AbortSignal),
    body: file,
  });
  expect(onImported).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-testid="success"]')).not.toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("reports a failed refresh after a successful import without failing it", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ spaces: [{ id: "space_1", name: "Imported" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const refreshError = new Error("refresh failed");
  await render(vi.fn(async () => Promise.reject(refreshError)));
  await chooseFile(new File(["zip"], "rakazo-export.zip", { type: "application/zip" }));
  expect(reportClientError).toHaveBeenCalledWith(refreshError, "account.import.refresh");
  expect(container.querySelector('[data-testid="success"]')).not.toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("shows the server's message when the import is rejected", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ error: "This archive is from a newer version." }), {
      status: 400,
      headers: { "content-type": "application/json" },
    }),
  );
  const onImported = vi.fn(async () => undefined);
  await render(onImported);
  await chooseFile(new File(["zip"], "rakazo-export.zip"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "This archive is from a newer version.",
  );
  expect(onImported).not.toHaveBeenCalled();
  expect(button("Import").disabled).toBe(false);
});
