import type { DesktopDeviceAccessState, UserDevicePairRequest } from "@rakazo/contracts";
import {
  USER_DEVICE_PAIR_PATH,
  USER_DEVICE_PATH,
  USER_DEVICE_SESSION_PATH,
  UserDevicePairRequestSchema,
  UserDevicePairResponseSchema,
  userDeviceOrigin,
} from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { DeviceTokenCipher, PairedDevice } from "./user-device-store.js";
import {
  deleteDeviceConsent,
  deletePairedDevice,
  readDeviceConsent,
  readPairedDevice,
  saveDeviceConsent,
  savePairedDevice,
} from "./user-device-store.js";

export interface DeviceAccessSession {
  userId: string;
  sessionId: string;
  accountLabel: string;
}
interface DeviceClient {
  close(): void;
  cancelAll(): void;
}
export interface UserDeviceAccessOptions {
  origin: string;
  userDataDir: string;
  cipher: DeviceTokenCipher;
  device(): Promise<UserDevicePairRequest>;
  nativeAvailable(): boolean;
  confirm(
    input: { host: string; userId: string; accountLabel: string },
    signal: AbortSignal,
  ): Promise<boolean>;
  /** The main process binds this to one verified Electron Session and origin. */
  request(path: string, init: RequestInit): Promise<Response>;
  connect(
    device: PairedDevice,
    events: {
      authorize(request: unknown, signal: AbortSignal): Promise<boolean>;
      onRevoked(reason?: "session-ended" | "removed"): void;
    },
  ): DeviceClient;
  onSessionEnded?(): void;
}
async function responseJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing response");
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16_384) throw new Error("Invalid response");
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    await bestEffort("user device access cancel", reader.cancel());
    reader.releaseLock();
  }
}
async function promptAnswer(work: Promise<boolean>, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    void bestEffort("user device access prompt answer", work);
    return false;
  }
  let aborted!: () => void;
  try {
    return await Promise.race([
      bestEffort("user device access prompt answer", work).then((value) => value ?? false),
      new Promise<boolean>((resolve) => {
        aborted = () => resolve(false);
        signal.addEventListener("abort", aborted, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", aborted);
  }
}

/** Main-process only. A renderer can request a prompt; it cannot provide identity or consent. */
export function createUserDeviceAccess(options: UserDeviceAccessOptions) {
  const parsedOrigin = userDeviceOrigin(options.origin);
  if (!parsedOrigin) throw new Error("Secure computer origin required");
  const origin = parsedOrigin;
  let context: DeviceAccessSession | null = null;
  let generation = 0,
    closed = false,
    loaded = false,
    allowed = false;
  let control = new AbortController();
  let paired: PairedDevice | null = null;
  let client: DeviceClient | null = null;
  let message: DesktopDeviceAccessState["message"] = "signed_out";
  let writes: Promise<unknown> = Promise.resolve();
  let initializing: { generation: number; task: Promise<void> } | null = null;
  let enabling: { generation: number; task: Promise<DesktopDeviceAccessState> } | null = null;
  let pairing: { generation: number; task: Promise<PairedDevice | null> } | null = null;
  const valid = (ctx: DeviceAccessSession, seen: number) =>
    !closed && context === ctx && generation === seen;
  function state(): DesktopDeviceAccessState {
    const available = !closed && options.nativeAvailable();
    return {
      available,
      deviceId: context ? (paired?.deviceId ?? null) : null,
      allowed: !!context && allowed && available,
      message: !available ? "unsupported" : message,
    };
  }
  async function secureStorageAvailable() {
    try {
      return await options.cipher.available();
    } catch {
      return false;
    }
  }
  function stop() {
    const previous = client;
    client = null;
    previous?.close();
  }
  function bump() {
    ++generation;
    control.abort();
    control = new AbortController();
    stop();
    enabling = null;
    initializing = null;
    pairing = null;
  }
  async function write(
    ctx: DeviceAccessSession,
    seen: number,
    action: () => Promise<void>,
    undo: () => Promise<void>,
  ): Promise<boolean> {
    const task = bestEffort("user device access writes", writes).then(async () => {
      if (!valid(ctx, seen)) return false;
      await action();
      if (!valid(ctx, seen)) {
        await undo();
        return false;
      }
      return true;
    });
    writes = bestEffort("user device access write", task);
    return task;
  }
  function revoke(device: PairedDevice) {
    void bestEffort(
      "user device access revoke",
      Promise.resolve()
        .then(() =>
          options.request(`${USER_DEVICE_PATH}/self`, {
            method: "DELETE",
            credentials: "omit",
            redirect: "error",
            headers: { authorization: `Bearer ${device.token}` },
            signal: AbortSignal.timeout(10_000),
          }),
        )
        .then((response) => response.body?.cancel()),
    );
  }
  async function remove(ctx: DeviceAccessSession, seen: number) {
    await bestEffort(
      "user device access write",
      write(
        ctx,
        seen,
        () => deletePairedDevice(options.userDataDir, origin),
        async () => undefined,
      ),
    );
  }
  async function consent(ctx: DeviceAccessSession, seen: number, choice: "allowed" | "declined") {
    return write(
      ctx,
      seen,
      () =>
        saveDeviceConsent(
          options.userDataDir,
          origin,
          { userId: ctx.userId, consent: choice },
          options.cipher,
        ),
      () => deleteDeviceConsent(options.userDataDir, origin),
    );
  }
  async function proof(device: PairedDevice, signal: AbortSignal): Promise<boolean> {
    const response = await options.request(USER_DEVICE_SESSION_PATH, {
      method: "POST",
      credentials: "include",
      redirect: "error",
      headers: { authorization: `Bearer ${device.token}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    await response.body?.cancel();
    return response.status === 204;
  }
  function start(ctx: DeviceAccessSession, seen: number, device: PairedDevice) {
    if (!valid(ctx, seen) || !allowed || !options.nativeAvailable()) return;
    stop();
    let connection: DeviceClient | undefined;
    const active: DeviceClient = {
      close: () => connection?.close(),
      cancelAll: () => connection?.cancelAll(),
    };
    client = active;
    try {
      connection = options.connect(device, {
        authorize: async (_request, signal) =>
          valid(ctx, seen) &&
          client === active &&
          !!paired &&
          paired.deviceId === device.deviceId &&
          paired.userId === ctx.userId &&
          allowed &&
          options.nativeAvailable() &&
          !signal.aborted,
        onRevoked: (reason) => {
          if (!valid(ctx, seen) || client !== active) return;
          bump();
          allowed = false;
          paired = null;
          loaded = true;
          const next = generation;
          void remove(ctx, next);
          if (reason !== "session-ended")
            void consent(ctx, next, "declined").catch(() => {
              if (valid(ctx, next)) message = "secure_storage";
            });
          else options.onSessionEnded?.();
        },
      });
      if (client !== active || !valid(ctx, seen)) connection.close();
    } catch {
      if (client === active) client = null;
      if (valid(ctx, seen)) message = "pairing_failed";
    }
  }
  function ensurePair(ctx: DeviceAccessSession, seen: number): Promise<PairedDevice | null> {
    if (pairing?.generation === seen) return pairing.task;
    const task = (async () => {
      let device: PairedDevice | null = null;
      try {
        const existing = paired;
        if (existing?.userId === ctx.userId && (await proof(existing, control.signal)))
          return valid(ctx, seen) && paired === existing ? existing : null;
        if (!valid(ctx, seen)) return null;
        if (paired) {
          revoke(paired);
          paired = null;
          await remove(ctx, seen);
        }
        const input = UserDevicePairRequestSchema.parse(await options.device());
        if (!valid(ctx, seen)) return null;
        const response = await options.request(USER_DEVICE_PAIR_PATH, {
          method: "POST",
          credentials: "include",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
          signal: AbortSignal.any([control.signal, AbortSignal.timeout(15_000)]),
        });
        if (!response.ok) {
          await response.body?.cancel();
          return null;
        }
        const result = UserDevicePairResponseSchema.safeParse(await responseJson(response));
        if (!result.success) return null;
        device = result.data;
        if (
          device.userId !== ctx.userId ||
          !valid(ctx, seen) ||
          !(await proof(device, control.signal))
        ) {
          revoke(device);
          return null;
        }
        if (
          !(await write(
            ctx,
            seen,
            () => savePairedDevice(options.userDataDir, origin, device!, options.cipher),
            () => deletePairedDevice(options.userDataDir, origin),
          ))
        ) {
          revoke(device);
          return null;
        }
        if (!valid(ctx, seen)) {
          revoke(device);
          return null;
        }
        paired = device;
        return device;
      } catch {
        if (device) revoke(device);
        return null;
      }
    })();
    const active = { generation: seen, task };
    pairing = active;
    void task.finally(() => {
      if (pairing === active) pairing = null;
    });
    return task;
  }
  async function initialize(ctx: DeviceAccessSession, seen: number): Promise<void> {
    if (!options.nativeAvailable()) {
      message = "unsupported";
      return;
    }
    if (!(await secureStorageAvailable())) {
      if (valid(ctx, seen)) message = "secure_storage";
      return;
    }
    await writes;
    const [saved, choice] = await Promise.all([
      readPairedDevice(options.userDataDir, origin, options.cipher),
      readDeviceConsent(options.userDataDir, origin, ctx.userId, options.cipher),
    ]);
    if (!valid(ctx, seen)) return;
    loaded = true;
    message = null;
    if (saved && saved.userId !== ctx.userId) {
      revoke(saved);
      await remove(ctx, seen);
    }
    if (!valid(ctx, seen)) return;
    paired = saved?.userId === ctx.userId ? saved : null;
    allowed = choice?.consent === "allowed";
    if (!allowed) return;
    const savedPair = paired;
    if (savedPair && !(await proof(savedPair, control.signal))) {
      if (!valid(ctx, seen)) return;
      revoke(savedPair);
      paired = null;
      allowed = false;
      await remove(ctx, seen);
      await consent(ctx, seen, "declined");
      return;
    }
    const device = paired ?? (await ensurePair(ctx, seen));
    if (!valid(ctx, seen)) return;
    if (!device) {
      allowed = false;
      message = "pairing_failed";
      return;
    }
    start(ctx, seen, device);
  }
  async function select(next: DeviceAccessSession | null): Promise<void> {
    if (closed) return;
    if (next) {
      UserDevicePairResponseSchema.shape.userId.parse(next.userId);
      UserDevicePairResponseSchema.shape.deviceId.parse(next.sessionId);
      next = { ...next, accountLabel: next.accountLabel.slice(0, 200) };
    }
    if (context?.userId === next?.userId && context?.sessionId === next?.sessionId && context) {
      if (initializing?.generation === generation) return initializing.task;
      if (loaded) {
        if (allowed && paired && !client) start(context, generation, paired);
        return;
      }
      next = context;
    } else {
      const old = paired;
      bump();
      context = next;
      loaded = false;
      allowed = false;
      paired = null;
      message = next ? null : "signed_out";
      if (old && (!next || old.userId !== next.userId)) revoke(old);
    }
    if (!next) {
      const seen = generation;
      const task = bestEffort("user device access writes", writes).then(async () => {
        if (closed || generation !== seen || context) return;
        const device = await readPairedDevice(options.userDataDir, origin, options.cipher);
        if (device) revoke(device);
        if (!closed && generation === seen && !context)
          await deletePairedDevice(options.userDataDir, origin);
      });
      writes = bestEffort("user device access select", task);
      await task;
      return;
    }
    const ctx = next,
      seen = generation;
    const task = initialize(ctx, seen).catch(() => {
      if (valid(ctx, seen)) {
        allowed = false;
        message = "pairing_failed";
      }
    });
    const active = { generation: seen, task };
    initializing = active;
    await task;
    if (initializing === active) initializing = null;
  }
  function invalidate() {
    if (closed) return;
    bump();
    context = null;
    allowed = false;
    loaded = false;
    message = "signed_out";
  }
  async function setAllowed(value: boolean): Promise<DesktopDeviceAccessState> {
    const ctx = context;
    if (closed) return state();
    if (!value) {
      bump();
      const seen = generation;
      allowed = false;
      loaded = true;
      try {
        if (ctx) {
          await consent(ctx, seen, "declined");
          if (valid(ctx, seen)) message = null;
        } else {
          // Emergency Stop during a session refresh must also remove a saved Allow.
          const task = bestEffort("user device access writes", writes).then(async () => {
            if (!closed && generation === seen && !context)
              await deleteDeviceConsent(options.userDataDir, origin);
          });
          writes = bestEffort("user device access set allowed", task);
          await task;
        }
      } catch {
        if ((!ctx && generation === seen) || (ctx && valid(ctx, seen))) message = "secure_storage";
      }
      return state();
    }
    if (!ctx) return state();
    const seen = generation;
    if (enabling?.generation === seen) return enabling.task;
    const task = (async () => {
      if (!options.nativeAvailable()) {
        message = "unsupported";
        return state();
      }
      if (!(await secureStorageAvailable())) {
        if (valid(ctx, seen)) message = "secure_storage";
        return state();
      }
      if (!valid(ctx, seen)) return state();
      if (allowed && paired) {
        if (!client) start(ctx, seen, paired);
        return state();
      }
      const signal = control.signal;
      const answer = await promptAnswer(
        Promise.resolve().then(() =>
          options.confirm(
            { host: new URL(origin).host, userId: ctx.userId, accountLabel: ctx.accountLabel },
            signal,
          ),
        ),
        signal,
      );
      if (!valid(ctx, seen)) return state();
      if (!answer) return setAllowed(false);
      const device = await ensurePair(ctx, seen);
      if (!valid(ctx, seen)) return state();
      if (!device) {
        message = "pairing_failed";
        return state();
      }
      try {
        if (!(await consent(ctx, seen, "allowed")) || !valid(ctx, seen)) return state();
        allowed = true;
        message = null;
        start(ctx, seen, device);
      } catch {
        if (valid(ctx, seen)) {
          allowed = false;
          message = "secure_storage";
        }
      }
      return state();
    })();
    const active = { generation: seen, task };
    enabling = active;
    try {
      return await task;
    } finally {
      if (enabling === active) enabling = null;
    }
  }
  return {
    select,
    invalidate,
    state,
    setAllowed,
    async close() {
      if (closed) return;
      closed = true;
      bump();
      context = null;
      allowed = false;
      paired = null;
      await bestEffort("user device access writes", writes);
    },
  };
}
export type UserDeviceAccess = ReturnType<typeof createUserDeviceAccess>;
