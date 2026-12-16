import { UserDevicePairResponseSchema } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { DeviceAccessSession, UserDeviceAccess } from "./user-device-access.js";

/** Bounded auth responses are read in the main process, never supplied through IPC. */
async function verifiedSession(response: Response): Promise<DeviceAccessSession | null> {
  if (response.status === 401) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok || !response.body) throw new Error("Session unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let data: unknown;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65_536) throw new Error("Invalid session response");
      chunks.push(value);
    }
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    await bestEffort("user device session cancel", reader.cancel());
    reader.releaseLock();
  }
  if (data === null) return null;
  if (!data || typeof data !== "object" || !("user" in data) || !("session" in data))
    throw new Error("Invalid session response");
  const user = data.user,
    session = data.session;
  if (
    !user ||
    typeof user !== "object" ||
    !session ||
    typeof session !== "object" ||
    !("id" in user) ||
    !("id" in session) ||
    !("userId" in session) ||
    !("expiresAt" in session)
  )
    throw new Error("Invalid session response");
  const userId = UserDevicePairResponseSchema.shape.userId.parse(user.id);
  const sessionId = UserDevicePairResponseSchema.shape.deviceId.parse(session.id);
  if (
    session.userId !== userId ||
    typeof session.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(session.expiresAt))
  )
    throw new Error("Invalid session response");
  if (Date.parse(session.expiresAt) <= Date.now()) return null;
  const label =
    "email" in user && typeof user.email === "string"
      ? user.email
      : "name" in user && typeof user.name === "string"
        ? user.name
        : userId;
  return { userId, sessionId, accountLabel: label.slice(0, 200).replace(/[\p{Cc}\p{Cf}]/gu, "") };
}

export function isDeviceSessionCookie(name: string): boolean {
  return /(?:^|\.)session_token(?:\.\d+)?$/.test(name);
}

export function createDeviceSessionMonitor(options: {
  access: UserDeviceAccess;
  request(signal: AbortSignal): Promise<Response>;
}) {
  let generation = 0;
  let closed = false;
  let pending: AbortController | null = null;
  function invalidate() {
    ++generation;
    pending?.abort();
    pending = null;
    options.access.invalidate();
  }
  async function refresh(): Promise<boolean> {
    if (closed) return false;
    const seen = ++generation;
    pending?.abort();
    const abort = new AbortController();
    pending = abort;
    try {
      const session = await verifiedSession(
        await options.request(AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)])),
      );
      if (closed || generation !== seen || abort.signal.aborted) return false;
      await options.access.select(session);
      return !closed && generation === seen && !abort.signal.aborted && session !== null;
    } catch {
      if (!closed && generation === seen) options.access.invalidate();
      return false;
    } finally {
      if (pending === abort) pending = null;
    }
  }
  return {
    refresh,
    changed() {
      if (closed) return Promise.resolve(false);
      invalidate();
      return refresh();
    },
    invalidate,
    close() {
      if (closed) return;
      closed = true;
      invalidate();
    },
  };
}
