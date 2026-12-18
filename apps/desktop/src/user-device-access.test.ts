import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { USER_DEVICE_PAIR_PATH, USER_DEVICE_SESSION_PATH } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserDeviceAccess, UserDeviceAccessOptions } from "./user-device-access.js";
import { createUserDeviceAccess } from "./user-device-access.js";
import type { DeviceTokenCipher } from "./user-device-store.js";
import {
  readDeviceConsent,
  readPairedDevice,
  saveDeviceConsent,
  savePairedDevice,
} from "./user-device-store.js";

const origin = "https://app.example.test";
const owner = { userId: "owner_1", sessionId: "session_1", accountLabel: "Owner" };
const device = { deviceId: "device_1", userId: owner.userId, token: "a".repeat(64) };

let root: string;
let cipher: DeviceTokenCipher;
let access: UserDeviceAccess;
let options: UserDeviceAccessOptions;
let events: Parameters<UserDeviceAccessOptions["connect"]>[1];
let close: ReturnType<typeof vi.fn<() => void>>;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "taskilo-device-access-"));
  const key = randomBytes(32);
  cipher = {
    available: () => true,
    encrypt: (text) => {
      const nonce = randomBytes(12),
        crypto = createCipheriv("aes-256-gcm", key, nonce);
      const bytes = Buffer.concat([crypto.update(text), crypto.final()]);
      return Buffer.concat([nonce, crypto.getAuthTag(), bytes]);
    },
    decrypt: (input) => {
      const bytes = Buffer.from(input),
        crypto = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      crypto.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([crypto.update(bytes.subarray(28)), crypto.final()]).toString();
    },
  };
  close = vi.fn();
  options = {
    origin,
    userDataDir: root,
    cipher,
    device: async () => ({ name: "Test computer", platform: "darwin" }),
    nativeAvailable: () => true,
    confirm: vi.fn(async () => true),
    request: vi.fn(async (pathname) =>
      pathname === USER_DEVICE_PAIR_PATH
        ? Response.json(device)
        : new Response(null, { status: 204 }),
    ),
    connect: vi.fn((_device, callbacks) => {
      events = callbacks;
      return { close, cancelAll: vi.fn() };
    }),
  };
  access = createUserDeviceAccess(options);
});
afterEach(async () => {
  await access.close();
  await rm(root, { recursive: true, force: true });
});
async function saved(consent: "allowed" | "declined" = "allowed") {
  await savePairedDevice(root, origin, device, cipher);
  await saveDeviceConsent(root, origin, { userId: owner.userId, consent }, cipher);
}
async function settle() {
  await vi.waitFor(async () => expect(await readPairedDevice(root, origin, cipher)).toBeNull());
}

describe("desktop paired-computer consent", () => {
  it("requires native consent before pairing and exposes only a public state", async () => {
    await access.select(owner);
    expect(options.request).not.toHaveBeenCalled();
    expect(access.state()).toEqual({
      available: true,
      deviceId: null,
      allowed: false,
      message: null,
    });
    await access.setAllowed(true);
    expect(options.confirm).toHaveBeenCalledWith(
      { host: "app.example.test", userId: owner.userId, accountLabel: "Owner" },
      expect.any(AbortSignal),
    );
    expect(options.connect).toHaveBeenCalledWith(device, expect.any(Object));
    expect(await readDeviceConsent(root, origin, owner.userId, cipher)).toEqual({
      userId: owner.userId,
      consent: "allowed",
    });
    expect(await events.authorize({}, new AbortController().signal)).toBe(true);
    expect(JSON.stringify(access.state())).not.toContain(device.token);
  });
  it("reuses only exact-account encrypted consent after live session proof", async () => {
    await saved();
    await access.select(owner);
    expect(options.confirm).not.toHaveBeenCalled();
    expect(options.request).toHaveBeenCalledWith(
      USER_DEVICE_SESSION_PATH,
      expect.objectContaining({ method: "POST", credentials: "include", redirect: "error" }),
    );
    expect(access.state().allowed).toBe(true);
  });
  it("keeps a declined saved credential disconnected", async () => {
    await saved("declined");
    await access.select(owner);
    expect(options.connect).not.toHaveBeenCalled();
    expect(options.request).not.toHaveBeenCalled();
  });
  it("does not automatically replace a removed credential", async () => {
    await saved();
    options.request = vi.fn(async () => new Response(null, { status: 401 }));
    await access.select(owner);
    expect(access.state().allowed).toBe(false);
    expect(options.connect).not.toHaveBeenCalled();
    expect(options.request).not.toHaveBeenCalledWith(USER_DEVICE_PAIR_PATH, expect.anything());
    expect((await readDeviceConsent(root, origin, owner.userId, cipher))?.consent).toBe("declined");
    expect(await readPairedDevice(root, origin, cipher)).toBeNull();
  });
  it("denies late Allow after a disable and aborts the native prompt", async () => {
    await access.select(owner);
    const prompt = deferred<boolean>();
    let signal!: AbortSignal;
    options.confirm = vi.fn((_input, incoming) => {
      signal = incoming;
      return prompt.promise;
    });
    const enabling = access.setAllowed(true);
    await vi.waitFor(() => expect(options.confirm).toHaveBeenCalled());
    await access.setAllowed(false);
    expect(signal.aborted).toBe(true);
    prompt.resolve(true);
    await enabling;
    expect(access.state().allowed).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });
  it("denies late consent after an account switch", async () => {
    await access.select(owner);
    const prompt = deferred<boolean>();
    options.confirm = () => prompt.promise;
    const enabling = access.setAllowed(true);
    await Promise.resolve();
    await access.select({ userId: "owner_2", sessionId: "session_2", accountLabel: "Other" });
    prompt.resolve(true);
    await enabling;
    expect(options.connect).not.toHaveBeenCalled();
    expect(options.request).not.toHaveBeenCalled();
    expect(await readDeviceConsent(root, origin, "owner_2", cipher)).toBeNull();
  });
  it("revokes a late pair response without saving or connecting it", async () => {
    await access.select(owner);
    const reply = deferred<Response>();
    options.request = vi.fn((pathname) =>
      pathname === USER_DEVICE_PAIR_PATH
        ? reply.promise
        : Promise.resolve(new Response(null, { status: 204 })),
    );
    const enabling = access.setAllowed(true);
    await vi.waitFor(() =>
      expect(options.request).toHaveBeenCalledWith(USER_DEVICE_PAIR_PATH, expect.anything()),
    );
    await access.select(null);
    reply.resolve(Response.json(device));
    await enabling;
    expect(options.connect).not.toHaveBeenCalled();
    expect(await readPairedDevice(root, origin, cipher)).toBeNull();
    await vi.waitFor(() =>
      expect(options.request).toHaveBeenCalledWith(
        "/api/devices/self",
        expect.objectContaining({ method: "DELETE", credentials: "omit" }),
      ),
    );
  });
  it("rejects a mismatched account in a valid pairing reply", async () => {
    await access.select(owner);
    options.request = vi.fn(async (pathname) =>
      pathname === USER_DEVICE_PAIR_PATH
        ? Response.json({ ...device, userId: "owner_2" })
        : new Response(null, { status: 204 }),
    );
    await access.setAllowed(true);
    expect(options.connect).not.toHaveBeenCalled();
    expect(await readPairedDevice(root, origin, cipher)).toBeNull();
  });
  it("closes active access immediately on invalidation but retains encrypted recovery state", async () => {
    await saved();
    await access.select(owner);
    const previous = events;
    access.invalidate();
    expect(close).toHaveBeenCalledOnce();
    expect(await previous.authorize({}, new AbortController().signal)).toBe(false);
    expect(await readPairedDevice(root, origin, cipher)).toEqual(device);
    await access.select(owner);
    expect(access.state().allowed).toBe(true);
  });
  it("sign-out deletes the credential while preserving account consent", async () => {
    await saved();
    await access.select(owner);
    await access.select(null);
    expect(close).toHaveBeenCalledOnce();
    expect(await readPairedDevice(root, origin, cipher)).toBeNull();
    expect((await readDeviceConsent(root, origin, owner.userId, cipher))?.consent).toBe("allowed");
  });
  it("remote removal persists Decline and ignores callbacks from an older connection", async () => {
    await saved();
    await access.select(owner);
    const previous = events;
    access.invalidate();
    await access.select(owner);
    previous.onRevoked("removed");
    expect(access.state().allowed).toBe(true);
    events.onRevoked("removed");
    expect(access.state().allowed).toBe(false);
    await settle();
    await vi.waitFor(async () =>
      expect((await readDeviceConsent(root, origin, owner.userId, cipher))?.consent).toBe(
        "declined",
      ),
    );
  });
  it("handles synchronous revocation during connection without leaking a client", async () => {
    await saved();
    options.connect = (_device, callbacks) => {
      callbacks.onRevoked("removed");
      return { close, cancelAll: vi.fn() };
    };
    await access.select(owner);
    expect(close).toHaveBeenCalledOnce();
    expect(access.state().allowed).toBe(false);
    await settle();
  });
  it("fails closed when storage or a native prompt throws synchronously", async () => {
    await access.select(owner);
    options.confirm = () => {
      throw new Error("dialog closed");
    };
    await access.setAllowed(true);
    expect(access.state().allowed).toBe(false);
    expect(options.connect).not.toHaveBeenCalled();
    cipher.available = () => {
      throw new Error("locked");
    };
    await access.setAllowed(true);
    expect(access.state().message).toBe("secure_storage");
  });
  it("deduplicates concurrent enables and closes without waiting for a hung prompt", async () => {
    await access.select(owner);
    const prompt = deferred<boolean>();
    options.confirm = vi.fn(() => prompt.promise);
    const one = access.setAllowed(true),
      two = access.setAllowed(true);
    await vi.waitFor(() => expect(options.confirm).toHaveBeenCalledOnce());
    await access.close();
    await Promise.all([one, two]);
    prompt.resolve(true);
    expect(options.connect).not.toHaveBeenCalled();
  });
  it("does not let a failed disable write preserve an older Allow", async () => {
    await saved();
    await access.select(owner);
    cipher.encrypt = () => {
      throw new Error("locked");
    };
    await access.setAllowed(false);
    expect(close).toHaveBeenCalledOnce();
    expect(access.state().allowed).toBe(false);
    expect(await readDeviceConsent(root, origin, owner.userId, cipher)).toBeNull();
  });
  it("rolls back an old encrypted write before a new account can save", async () => {
    await access.select(owner);
    const held = deferred<Uint8Array>();
    const encrypt = cipher.encrypt;
    cipher.encrypt = vi.fn((_text: string) => held.promise);
    const enabling = access.setAllowed(true);
    await vi.waitFor(() => expect(cipher.encrypt).toHaveBeenCalled());
    const clear = (cipher.encrypt as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    access.invalidate();
    const switching = access.select({
      userId: "owner_2",
      sessionId: "session_2",
      accountLabel: "Other",
    });
    cipher.encrypt = encrypt;
    held.resolve(await encrypt(clear));
    await Promise.all([enabling, switching]);
    expect(options.connect).not.toHaveBeenCalled();
    expect(await readPairedDevice(root, origin, cipher)).toBeNull();
    expect(await readDeviceConsent(root, origin, owner.userId, cipher)).toBeNull();
  });
  it("removes saved Allow when emergency stop occurs during a session refresh", async () => {
    await saved();
    await access.select(owner);
    access.invalidate();
    await access.setAllowed(false);
    expect(await readDeviceConsent(root, origin, owner.userId, cipher)).toBeNull();
    await access.select(owner);
    expect(access.state().allowed).toBe(false);
    expect(options.connect).toHaveBeenCalledTimes(1);
  });
});
