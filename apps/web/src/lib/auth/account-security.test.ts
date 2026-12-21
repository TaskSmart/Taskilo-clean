import { afterEach, expect, it, vi } from "vitest";
import {
  confirmIdentity,
  fetchAccountSecurity,
  requestAccountDeletionCode,
  requestIdentityCode,
} from "./account-security";

afterEach(() => vi.unstubAllGlobals());
it("falls back to password account controls on an older server's 404", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("Not found", { status: 404 })),
  );
  await expect(fetchAccountSecurity()).resolves.toEqual({
    hasPassword: true,
    passwordChangeEnabled: true,
    freshOidcAuth: false,
    ssoLinked: false,
    emailDeletion: false,
    sso: null,
  });
});
it.each([401, 500])("refuses account-security HTTP %s", async (status) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}, { status })),
  );
  await expect(fetchAccountSecurity()).rejects.toThrow();
});
it("rejects malformed successful account-security responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ hasPassword: true })),
  );
  await expect(fetchAccountSecurity()).rejects.toThrow();
});

it.each([502, 429])("localizes non-JSON deletion-code HTTP %s", async (status) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("<html>Gateway error</html>", { status })),
  );
  await expect(requestAccountDeletionCode()).rejects.toThrow("Could not continue");
});
it("preserves structured deletion-code errors", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ code: "REAUTHENTICATION_REQUIRED" }, { status: 403 })),
  );
  await expect(requestAccountDeletionCode()).rejects.toThrow("Sign in again");
});

it("localizes non-JSON successful account-security responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("<html>Gateway error</html>")),
  );
  await expect(fetchAccountSecurity()).rejects.toThrow("Could not load sign-in options");
});

it("posts identity proof with bounded cancellation and refuses redirects", async () => {
  const request = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  const controller = new AbortController();
  await confirmIdentity({ password: "synthetic-password" }, controller.signal);
  const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/auth/confirm-identity");
  expect(init).toMatchObject({
    method: "POST",
    credentials: "include",
    redirect: "error",
    body: JSON.stringify({ password: "synthetic-password" }),
  });
  controller.abort();
  expect(init.signal?.aborted).toBe(true);
});
it("requests an identity code without sending proof", async () => {
  const request = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  await requestIdentityCode(new AbortController().signal);
  expect(request).toHaveBeenCalledWith(
    "/api/auth/request-identity-code",
    expect.objectContaining({ body: "{}" }),
  );
});
it.each(["<html>gateway</html>", "x".repeat(70 * 1024)])(
  "bounds identity error responses",
  async (body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 502 })),
    );
    await expect(confirmIdentity({ code: "123456" }, new AbortController().signal)).rejects.toThrow(
      "Could not continue",
    );
  },
);
it("localizes structured identity errors", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ code: "REAUTHENTICATION_REQUIRED" }, { status: 403 })),
  );
  await expect(requestIdentityCode(new AbortController().signal)).rejects.toThrow("Sign in again");
});
it("preserves caller cancellation while loading confirmation methods", async () => {
  const request = vi.fn(async () =>
    Response.json({
      hasPassword: true,
      freshOidcAuth: false,
      ssoLinked: false,
      emailDeletion: false,
      sso: null,
    }),
  );
  vi.stubGlobal("fetch", request);
  const controller = new AbortController();
  await fetchAccountSecurity(controller.signal);
  controller.abort();
  const [, init] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(init.signal?.aborted).toBe(true);
});

it("posts an identity proof and surfaces the server's error", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ code: "INVALID_PASSWORD", message: "Invalid password" }, { status: 400 }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(
    confirmIdentity({ password: "secret-value" }, new AbortController().signal),
  ).rejects.toThrow("Invalid password");
  expect(fetch).toHaveBeenCalledWith(
    "/api/auth/confirm-identity",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ password: "secret-value" }) }),
  );
});
