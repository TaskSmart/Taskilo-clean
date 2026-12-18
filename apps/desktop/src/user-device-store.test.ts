import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceTokenCipher } from "./user-device-store.js";
import {
  deleteDeviceConsent,
  deletePairedDevice,
  readDeviceConsent,
  readPairedDevice,
  saveDeviceConsent,
  savePairedDevice,
} from "./user-device-store.js";

const server = "https://app.example.test";
const device = { deviceId: "device_1", userId: "user_1", token: "a".repeat(64) };
function cipher(): DeviceTokenCipher {
  const key = randomBytes(32);
  return {
    available: () => true,
    encrypt: (text) => {
      const nonce = randomBytes(12);
      const crypto = createCipheriv("aes-256-gcm", key, nonce);
      const data = Buffer.concat([crypto.update(text, "utf8"), crypto.final()]);
      return Buffer.concat([nonce, crypto.getAuthTag(), data]);
    },
    decrypt: (bytes) => {
      const data = Buffer.from(bytes);
      const crypto = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      crypto.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([crypto.update(data.subarray(28)), crypto.final()]).toString("utf8");
    },
  };
}
let root: string;
let crypto: DeviceTokenCipher;
async function files() {
  return (await readdir(path.join(root, "devices"))).map((name) =>
    path.join(root, "devices", name),
  );
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "taskilo-device-store-"));
  crypto = cipher();
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("paired computer private storage", () => {
  it("round trips encrypted account-bound credentials with private atomic files", async () => {
    await savePairedDevice(root, server, device, crypto);
    expect(await readPairedDevice(root, server, crypto, device.userId)).toEqual(device);
    expect(await readPairedDevice(root, server, crypto, "another-user")).toBeNull();
    const saved = await files();
    expect(saved).toHaveLength(1);
    const raw = await readFile(saved[0]!, "utf8");
    for (const privateValue of [device.token, device.userId, device.deviceId, server])
      expect(raw).not.toContain(privateValue);
    if (process.platform !== "win32") {
      expect((await stat(saved[0]!)).mode & 0o777).toBe(0o600);
      expect((await stat(path.join(root, "devices"))).mode & 0o777).toBe(0o700);
    }
  });
  it("binds ciphertext to server origin and kind instead of plaintext metadata", async () => {
    await savePairedDevice(root, server, device, crypto);
    const credential = (await files())[0]!;
    await savePairedDevice(root, "https://other.example.test", device, crypto);
    const other = (await files()).find((file) => file !== credential)!;
    await writeFile(other, await readFile(credential));
    expect(await readPairedDevice(root, "https://other.example.test", crypto)).toBeNull();
    await saveDeviceConsent(root, server, { consent: "allowed", userId: device.userId }, crypto);
    const consent = (await files()).find((file) => file.includes(".consent."))!;
    await writeFile(consent, await readFile(credential));
    expect(await readDeviceConsent(root, server, device.userId, crypto)).toBeNull();
  });
  it("requires current account consent and forgets a deleted credential independently", async () => {
    await savePairedDevice(root, server, device, crypto);
    await saveDeviceConsent(root, server, { consent: "allowed", userId: device.userId }, crypto);
    expect(await readDeviceConsent(root, server, device.userId, crypto)).toEqual({
      consent: "allowed",
      userId: device.userId,
    });
    expect(await readDeviceConsent(root, server, "another-user", crypto)).toBeNull();
    await saveDeviceConsent(root, server, { consent: "declined", userId: device.userId }, crypto);
    await deletePairedDevice(root, server);
    expect(await readPairedDevice(root, server, crypto)).toBeNull();
    expect((await readDeviceConsent(root, server, device.userId, crypto))?.consent).toBe(
      "declined",
    );
    await deleteDeviceConsent(root, server);
    expect(await readDeviceConsent(root, server, device.userId, crypto)).toBeNull();
  });
  it("removes an older Allow decision before a failed decline write", async () => {
    await saveDeviceConsent(root, server, { consent: "allowed", userId: device.userId }, crypto);
    await expect(
      saveDeviceConsent(
        root,
        server,
        { consent: "declined", userId: device.userId },
        {
          ...crypto,
          encrypt: () => {
            throw new Error("key store locked");
          },
        },
      ),
    ).rejects.toThrow("key store locked");
    expect(await readDeviceConsent(root, server, device.userId, crypto)).toBeNull();
  });
  it("does not read or persist credentials when secure storage is unavailable", async () => {
    await savePairedDevice(root, server, device, crypto);
    const unavailable = {
      ...crypto,
      available: () => false,
      encrypt: vi.fn(crypto.encrypt),
      decrypt: vi.fn(crypto.decrypt),
    };
    expect(await readPairedDevice(root, server, unavailable)).toBeNull();
    await expect(savePairedDevice(root, server, device, unavailable)).rejects.toThrow(
      "Secure storage",
    );
    expect(unavailable.encrypt).not.toHaveBeenCalled();
    expect(unavailable.decrypt).not.toHaveBeenCalled();
    expect(await readPairedDevice(root, server, cipher())).toBeNull();
  });
  it("rejects corrupted, oversized, legacy plaintext and malformed encrypted files", async () => {
    await savePairedDevice(root, server, device, crypto);
    const file = (await files())[0]!;
    const original = await readFile(file, "utf8");
    for (const raw of [
      "invalid",
      "x".repeat(17 * 1024),
      JSON.stringify({ origin: server, ...device }),
      JSON.stringify({ version: 1, encrypted: "!bad!" }),
      JSON.stringify({ version: 2, encrypted: "YQ==" }),
    ]) {
      await writeFile(file, raw);
      expect(await readPairedDevice(root, server, crypto)).toBeNull();
    }
    const wrapper = JSON.parse(original);
    const bytes = Buffer.from(wrapper.encrypted, "base64");
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    await writeFile(file, JSON.stringify({ version: 1, encrypted: bytes.toString("base64") }));
    expect(await readPairedDevice(root, server, crypto)).toBeNull();
  });
  it("refuses a symlinked credential or directory", async () => {
    await savePairedDevice(root, server, device, crypto);
    const file = (await files())[0]!;
    const outside = path.join(root, "outside.json");
    await writeFile(outside, await readFile(file));
    await rm(file);
    await symlink(outside, file);
    expect(await readPairedDevice(root, server, crypto)).toBeNull();
    await savePairedDevice(root, server, device, crypto);
    expect((await stat(file)).isFile()).toBe(true); // Atomic replacement does not follow the symlink.
    await rm(path.join(root, "devices"), { recursive: true });
    const outsideDirectory = path.join(root, "outside");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, path.join(root, "devices"));
    expect(await readPairedDevice(root, server, crypto)).toBeNull();
    await expect(savePairedDevice(root, server, device, crypto)).rejects.toThrow(
      "Invalid computer credential directory",
    );
    await deletePairedDevice(root, server);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });
  it("validates before writing and rejects oversized cipher results", async () => {
    await expect(
      savePairedDevice(root, server, { ...device, userId: "../other" }, crypto),
    ).rejects.toThrow();
    await expect(
      savePairedDevice(root, "http://remote.example.test", device, crypto),
    ).rejects.toThrow("secure server origin");
    await expect(
      savePairedDevice(root, server, device, { ...crypto, encrypt: () => Buffer.alloc(17 * 1024) }),
    ).rejects.toThrow("exceeds its limit");
    await expect(
      saveDeviceConsent(root, server, { consent: "allowed", userId: "" }, crypto),
    ).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
  });
  it("treats missing files and inaccessible key stores as unpaired", async () => {
    expect(await readPairedDevice(root, server, crypto)).toBeNull();
    expect(await readDeviceConsent(root, server, device.userId, crypto)).toBeNull();
    expect(
      await readPairedDevice(root, server, {
        ...crypto,
        available: () => {
          throw new Error("locked");
        },
      }),
    ).toBeNull();
    await deletePairedDevice(root, server);
    await deleteDeviceConsent(root, server);
  });
});
