import { createHash } from "node:crypto";
import { lstat, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { UserDeviceConsent, UserDevicePairResponse } from "@rakazo/contracts";
import {
  UserDeviceConsentSchema,
  UserDevicePairResponseSchema,
  userDeviceOrigin,
} from "@rakazo/contracts";
import { readPrivateFile, writePrivateFile } from "./main/setup/setup-store.js";

/** Compatible with the existing OS-backed local-agent encryption adapter. */
export interface DeviceTokenCipher {
  available(): boolean | Promise<boolean>;
  encrypt(value: string): Uint8Array | Promise<Uint8Array>;
  decrypt(value: Uint8Array): string | Promise<string>;
}
export type PairedDevice = UserDevicePairResponse;
export interface SavedDeviceConsent {
  consent: UserDeviceConsent;
  userId: string;
}
const MAX_DEVICE_FILE_BYTES = 16 * 1024;

function location(root: string, server: string, consent: boolean) {
  const origin = userDeviceOrigin(server);
  if (!origin) throw new Error("Local computer access requires a secure server origin.");
  const key = createHash("sha256").update(origin).digest("hex");
  const directory = path.join(root, "devices");
  return {
    origin,
    directory,
    file: path.join(directory, `${key}${consent ? ".consent" : ""}.json`),
  };
}

async function directoryReady(directory: string, create: boolean): Promise<boolean> {
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    const info = await lstat(directory);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

async function read(
  root: string,
  server: string,
  cipher: DeviceTokenCipher,
  consent: boolean,
): Promise<unknown> {
  try {
    const { origin, directory, file } = location(root, server, consent);
    if (!(await cipher.available()) || !(await directoryReady(directory, false))) return null;
    const raw = await readPrivateFile(file, MAX_DEVICE_FILE_BYTES);
    if (!raw) return null;
    const wrapper = JSON.parse(raw);
    if (
      wrapper?.version !== 1 ||
      typeof wrapper.encrypted !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(wrapper.encrypted)
    )
      return null;
    const decoded = await cipher.decrypt(Buffer.from(wrapper.encrypted, "base64"));
    if (decoded.length > MAX_DEVICE_FILE_BYTES) return null;
    const envelope = JSON.parse(decoded);
    // Bind all metadata inside encryption; editing a plaintext account must not transfer consent.
    return envelope?.version === 1 &&
      envelope.origin === origin &&
      envelope.kind === (consent ? "consent" : "credential")
      ? envelope.value
      : null;
  } catch {
    return null;
  }
}

async function write(
  root: string,
  server: string,
  cipher: DeviceTokenCipher,
  consent: boolean,
  value: unknown,
): Promise<void> {
  const { origin, directory, file } = location(root, server, consent);
  if (!(await cipher.available())) throw new Error("Secure storage is unavailable.");
  const encrypted = Buffer.from(
    await cipher.encrypt(
      JSON.stringify({
        version: 1,
        origin,
        kind: consent ? "consent" : "credential",
        value,
      }),
    ),
  );
  const serialized = JSON.stringify({ version: 1, encrypted: encrypted.toString("base64") });
  if (!encrypted.length || Buffer.byteLength(serialized) > MAX_DEVICE_FILE_BYTES)
    throw new Error("The encrypted computer credential exceeds its limit.");
  if (!(await directoryReady(directory, true)))
    throw new Error("Invalid computer credential directory.");
  await writePrivateFile(file, serialized);
}

export async function readPairedDevice(
  root: string,
  server: string,
  cipher: DeviceTokenCipher,
  expectedUserId?: string,
): Promise<PairedDevice | null> {
  const result = UserDevicePairResponseSchema.safeParse(await read(root, server, cipher, false));
  return result.success && (!expectedUserId || result.data.userId === expectedUserId)
    ? result.data
    : null;
}

export async function savePairedDevice(
  root: string,
  server: string,
  device: PairedDevice,
  cipher: DeviceTokenCipher,
): Promise<void> {
  await write(root, server, cipher, false, UserDevicePairResponseSchema.parse(device));
}

export async function deletePairedDevice(root: string, server: string): Promise<void> {
  const { directory, file } = location(root, server, false);
  if (await directoryReady(directory, false)) await rm(file, { force: true });
}

export async function readDeviceConsent(
  root: string,
  server: string,
  userId: string,
  cipher: DeviceTokenCipher,
): Promise<SavedDeviceConsent | null> {
  const value = await read(root, server, cipher, true);
  if (
    !value ||
    typeof value !== "object" ||
    !("userId" in value) ||
    value.userId !== userId ||
    !("consent" in value)
  )
    return null;
  const result = UserDeviceConsentSchema.safeParse(value.consent);
  return result.success ? { consent: result.data, userId } : null;
}

export async function saveDeviceConsent(
  root: string,
  server: string,
  value: SavedDeviceConsent,
  cipher: DeviceTokenCipher,
): Promise<void> {
  // Reuse the account identifier contract without introducing a second spelling of it.
  const userId = UserDevicePairResponseSchema.shape.userId.parse(value.userId);
  const consent = UserDeviceConsentSchema.parse(value.consent);
  // A failed decline must not leave an older Allow decision for the next launch.
  if (consent === "declined") await deleteDeviceConsent(root, server);
  await write(root, server, cipher, true, { consent, userId });
}

export async function deleteDeviceConsent(root: string, server: string): Promise<void> {
  const { directory, file } = location(root, server, true);
  if (await directoryReady(directory, false)) await rm(file, { force: true });
}
