import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { DesktopSetup } from "@rakazo/contracts";
import { parseSetupInput, SETUP_FILE_NAME } from "./setup-config.js";

export interface SetupEncryption {
  available(): boolean;
  encrypt(value: string): Uint8Array;
  decrypt(value: Uint8Array): string;
}

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const MAX_SETUP_BYTES = 64 * 1024;

export function setupFilePath(userDataDir: string): string {
  return path.join(userDataDir, SETUP_FILE_NAME);
}

/** Returns null when setup has not run yet, or when the saved file is unusable. */
export async function readSetup(
  userDataDir: string,
  encryption?: SetupEncryption,
): Promise<DesktopSetup | null> {
  const raw = await readPrivateFile(setupFilePath(userDataDir), MAX_SETUP_BYTES);
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    // Credentials are never accepted from a plaintext setup file.
    if (value.headers !== undefined) return null;
    if (value.encryptedHeaders !== undefined) {
      if (typeof value.encryptedHeaders !== "string" || !encryption?.available()) return null;
      const headers = JSON.parse(encryption.decrypt(Buffer.from(value.encryptedHeaders, "base64")));
      // Bind the encrypted envelope to the origin as well as the OS account.
      if (headers.serverUrl !== value.serverUrl) return null;
      value.headers = headers.headers;
    }
    return parseSetupInput(value);
  } catch {
    return null;
  }
}

/** Reads a bounded regular file without accepting a final symlink. */
export async function readPrivateFile(file: string, maxBytes: number): Promise<string | null> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const before = await lstat(file);
    if (!before.isFile() || before.isSymbolicLink()) return null;
    handle = await open(file, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const after = await handle.stat();
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino) return null;

    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.byteLength) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.byteLength - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return offset > maxBytes ? null : buffer.subarray(0, offset).toString("utf8");
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function writeSetup(
  userDataDir: string,
  setup: DesktopSetup,
  encryption?: SetupEncryption,
): Promise<void> {
  const parsed = parseSetupInput(setup);
  if (!parsed) throw new Error("Invalid server settings.");
  const value: Record<string, unknown> = { mode: parsed.mode, serverUrl: parsed.serverUrl };
  if (Object.keys(parsed.headers ?? {}).length) {
    try {
      if (!encryption?.available()) throw new Error();
      value.encryptedHeaders = Buffer.from(
        encryption.encrypt(
          JSON.stringify({ serverUrl: parsed.serverUrl, headers: parsed.headers }),
        ),
      ).toString("base64");
    } catch {
      throw new Error("Secure credential storage is unavailable.");
    }
  }
  await mkdir(userDataDir, { recursive: true });
  await writePrivateFile(setupFilePath(userDataDir), `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Writes a file only its owner can read, atomically. Replacing the complete file
 * avoids following a malicious final symlink and leaves either the old or new
 * contents after an interrupted write.
 */
export async function writePrivateFile(destination: string, contents: string): Promise<void> {
  const temporary = `${destination}.${process.pid}.${randomUUID()}.tmp`;
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(temporary, "wx", 0o600);
    await file.writeFile(contents, "utf8");
    await file.sync();
    await file.close();
    file = undefined;
    await rename(temporary, destination);
  } finally {
    await file?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

/** The language the app window last reported, so the next launch starts in it before any page loads. */
const UI_LOCALE_FILE_NAME = "ui-locale.txt";

/** Null before the app window ever reported one; callers validate the tag. */
export async function readUiLocale(userDataDir: string): Promise<string | null> {
  const raw = await readPrivateFile(path.join(userDataDir, UI_LOCALE_FILE_NAME), 64);
  return raw?.trim() || null;
}

export async function writeUiLocale(userDataDir: string, locale: string): Promise<void> {
  await mkdir(userDataDir, { recursive: true });
  await writePrivateFile(path.join(userDataDir, UI_LOCALE_FILE_NAME), `${locale}\n`);
}

/** Removes saved setup so the next launch runs first-run again. */
export async function clearSetup(userDataDir: string): Promise<void> {
  await rm(setupFilePath(userDataDir), { force: true });
}
