import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { UserDeviceAccess } from "./user-device-access.js";
import { createDeviceSessionMonitor, isDeviceSessionCookie } from "./user-device-session.js";

function session(userId = "owner_1", sessionId = "session_1") {
  return {
    user: { id: userId, email: "owner@example.test\n\u202e" },
    session: { id: sessionId, userId, expiresAt: new Date(Date.now() + 60_000).toISOString() },
  };
}
function setup() {
  const select = vi.fn(async () => undefined),
    invalidate = vi.fn();
  const request = vi.fn(async (_signal: AbortSignal) => Response.json(session()));
  const monitor = createDeviceSessionMonitor({
    access: { select, invalidate } as unknown as UserDeviceAccess,
    request,
  });
  return { select, invalidate, request, monitor };
}

describe("main-process verified computer session", () => {
  it("selects identity from the auth response and sanitizes native dialog labels", async () => {
    const { monitor, select } = setup();
    expect(await monitor.refresh()).toBe(true);
    expect(select).toHaveBeenCalledWith({
      userId: "owner_1",
      sessionId: "session_1",
      accountLabel: "owner@example.test",
    });
    monitor.close();
  });
  it.each([null, "unauthorized", "expired"])("recognizes confirmed sign-out: %s", async (kind) => {
    const { monitor, request, select } = setup();
    request.mockImplementation(async () => {
      if (kind === "unauthorized") return new Response(null, { status: 401 });
      const value = session();
      value.session.expiresAt = new Date(0).toISOString();
      return Response.json(kind === null ? null : value);
    });
    expect(await monitor.refresh()).toBe(false);
    expect(select).toHaveBeenCalledWith(null);
    monitor.close();
  });
  it.each(["network", "status", "oversized", "malformed", "mismatch", "missing-id"])(
    "invalidates without treating %s as sign-out",
    async (kind) => {
      const { monitor, request, select, invalidate } = setup();
      request.mockImplementation(async () => {
        if (kind === "network") throw new Error("offline");
        if (kind === "status") return new Response(null, { status: 500 });
        if (kind === "oversized") return new Response(" ".repeat(65_537));
        if (kind === "malformed") return new Response("{");
        const value = session();
        if (kind === "mismatch") value.session.userId = "another_owner";
        if (kind === "missing-id") value.user.id = "";
        return Response.json(value);
      });
      expect(await monitor.refresh()).toBe(false);
      expect(select).not.toHaveBeenCalled();
      expect(invalidate).toHaveBeenCalledOnce();
      monitor.close();
    },
  );
  it("aborts and ignores an old auth response after cookies change", async () => {
    const { monitor, request, select, invalidate } = setup();
    const old = deferred<Response>();
    request.mockImplementationOnce(() => old.promise);
    const first = monitor.refresh();
    const signal = request.mock.calls[0]![0];
    const changed = monitor.changed();
    expect(signal.aborted).toBe(true);
    expect(invalidate).toHaveBeenCalledOnce();
    await changed;
    old.resolve(Response.json(session("old_owner", "old_session")));
    await first;
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner_1" }));
    monitor.close();
  });
  it("does not apply a pending response after its window closes", async () => {
    const { monitor, request, select } = setup();
    const pending = deferred<Response>();
    request.mockImplementation(() => pending.promise);
    const refresh = monitor.refresh();
    monitor.close();
    pending.resolve(Response.json(session()));
    expect(await refresh).toBe(false);
    expect(select).not.toHaveBeenCalled();
    expect(await monitor.refresh()).toBe(false);
  });
  it("identifies secure, prefixed and chunked session cookies", () => {
    for (const name of [
      "better-auth.session_token",
      "__Secure-better-auth.session_token",
      "custom.session_token.0",
      "session_token",
    ])
      expect(isDeviceSessionCookie(name)).toBe(true);
    for (const name of ["better-auth.session_data", "session_token_backup", "unrelated"])
      expect(isDeviceSessionCookie(name)).toBe(false);
  });
});
