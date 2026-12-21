import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizeWorkspacePath } from "@rakazo/adapters";
import {
  ACCOUNT_EXPORT_MANIFEST_PATH,
  ACCOUNT_EXPORT_MAX_HOME_FILE_BYTES,
  attachmentSizeLabel,
} from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import {
  inflateEntry,
  parseZipArchive,
  readExact,
  ZipFormatError,
} from "./account/account-zip-reader.js";

export const ACCOUNT_IMPORT_LIMITS = {
  /** The uploaded zip as sent. */
  bodyBytes: 4 * 1024 ** 3,
  /** Everything the zip inflates to, so a bomb stops early. */
  unpackedBytes: 16 * 1024 ** 3,
  manifestBytes: 1024 * 1024,
  /** Room for about a million executable paths, more than a space's workspace files could hold. */
  executablesBytes: 64 * 1024 * 1024,
  recordLineBytes: 64 * 1024 * 1024,
  homeFileBytes: ACCOUNT_EXPORT_MAX_HOME_FILE_BYTES,
};
export type ArchiveLimits = typeof ACCOUNT_IMPORT_LIMITS & { artifactBytes: number };

/** Prefix of the private spool files, exposed so tests can assert cleanup. */
export const SPOOL_PREFIX = "taskilo-account-import-archive-";

/** Slice size for streaming a spilled entry back to its sink. */
const READ_SPILL_BYTES = 16 * 1024;

export class AccountImportError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 = 400,
  ) {
    super(message);
    this.name = "AccountImportError";
  }
}

const unreadable = () => new AccountImportError("The file is not a readable Taskilo export.");
const invalidEntry = () => new AccountImportError("The export contains an unexpected file.");
const tooLarge = () => new AccountImportError("The export is too large.", 413);

export type ArchiveEntry =
  | { kind: "manifest" }
  | { kind: "records"; spaceId: string }
  | { kind: "artifact"; spaceId: string; artifactId: string }
  | { kind: "home"; spaceId: string; botId: string; path: string }
  | { kind: "executables"; spaceId: string };

/** Only the documented layout is accepted; anything else, including `..` or absolute paths, fails. */
export function parseEntryName(name: string, index: number): ArchiveEntry {
  if (index === 0) {
    if (name !== ACCOUNT_EXPORT_MANIFEST_PATH) throw unreadable();
    return { kind: "manifest" };
  }
  if (/[\\\0]/.test(name)) throw invalidEntry();
  const segments = name.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".."))
    throw invalidEntry();
  const [root, spaceId, section, id, ...rest] = segments;
  if (root !== "spaces" || !spaceId) throw invalidEntry();
  if (section === "records.jsonl" && id === undefined) return { kind: "records", spaceId };
  if (section === "executables.json" && id === undefined) return { kind: "executables", spaceId };
  if (section === "artifacts" && id && rest.length === 0)
    return { kind: "artifact", spaceId, artifactId: id };
  if (section === "homes" && id && rest.length > 0)
    return { kind: "home", spaceId, botId: id, path: normalizeWorkspacePath(rest.join("/")) };
  throw invalidEntry();
}

function entryLimit(entry: ArchiveEntry, limits: ArchiveLimits): number {
  switch (entry.kind) {
    case "manifest":
      return limits.manifestBytes;
    case "executables":
      return limits.executablesBytes;
    case "records":
      return limits.unpackedBytes;
    case "artifact":
      return limits.artifactBytes;
    case "home":
      return limits.homeFileBytes;
  }
}

export interface ArchiveSink {
  open(entry: ArchiveEntry): Promise<void>;
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/**
 * Spools the upload to a private temp file, enforcing the body limit as it
 * arrives. The spool is deleted on every failure here — a body error, a
 * limit breach, or a write failure — and the original error is rethrown.
 */
/** Regular-file writes can complete partially, including under disk pressure. */
async function writeAll(handle: FileHandle, data: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(data.subarray(offset));
    if (bytesWritten <= 0 || bytesWritten > data.length - offset)
      throw new Error("Unable to write import archive");
    offset += bytesWritten;
  }
}

async function spoolBody(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number,
  spoolDir = tmpdir(),
): Promise<{ handle: FileHandle; path: string }> {
  const spoolPath = path.join(spoolDir, `${SPOOL_PREFIX}${randomUUID()}`);
  // Exclusive: the temp dir is shared, so a file or link already at the path is never reused.
  const handle = await open(spoolPath, "wx+", 0o600);
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw tooLarge();
      await writeAll(handle, chunk);
    }
  } catch (error) {
    await bestEffort("account import archive close", handle.close());
    await bestEffort("account import archive rm", rm(spoolPath, { force: true }));
    throw error;
  }
  return { handle, path: spoolPath };
}

/**
 * Reads the archive from its spooled file. Entries come from the central
 * directory in local-header order and are inflated incrementally, so a zip
 * stored inside the export is opaque data — its inner headers are never
 * mistaken for entries. Each entry inflates into a spill file first, so a
 * whole entry never sits in memory — and a failed entry never reaches the
 * sink. The spool and spill are deleted on every path.
 */
export async function readArchive(
  body: AsyncIterable<Uint8Array>,
  limits: ArchiveLimits,
  sink: ArchiveSink,
  options?: { spoolDir?: string },
): Promise<void> {
  const spool = await spoolBody(body, limits.bodyBytes, options?.spoolDir);
  try {
    const entries = await parseZipArchive(spool.handle);
    const seen = new Set<string>();
    const validated = entries.map((zipEntry, index) => {
      const entry = parseEntryName(zipEntry.name, index);
      if (seen.has(zipEntry.name)) throw invalidEntry();
      seen.add(zipEntry.name);
      return { zipEntry, entry };
    });
    let failure: unknown;
    let index = 0;
    let unpacked = 0;
    let entryOpen = false;
    for (const { zipEntry, entry } of validated) {
      index++;
      if (failure) break;
      // The spill holds this entry's inflated bytes until the whole entry
      // verifies, so a limit breach or corrupt stream discards it before
      // the sink ever sees the entry — and heap stays bounded no matter
      // how large the entry is.
      const spillPath = `${spool.path}.entry`;
      const spill = await open(spillPath, "wx+", 0o600);
      try {
        const maxBytes = entryLimit(entry, limits);
        let size = 0;
        const pending: Uint8Array[] = [];
        const flush = async () => {
          for (const chunk of pending.splice(0)) await writeAll(spill, chunk);
        };
        await inflateEntry(
          spool.handle,
          zipEntry,
          (data) => {
            size += data.byteLength;
            unpacked += data.byteLength;
            if (size > maxBytes || unpacked > limits.unpackedBytes) {
              // Thrown out of the inflation at once: a bomb stops inflating
              // here instead of running to the end of the entry.
              throw entry.kind === "artifact"
                ? new AccountImportError(
                    `An artifact in the export exceeds the ${attachmentSizeLabel(maxBytes)} limit.`,
                    413,
                  )
                : entry.kind === "home"
                  ? new AccountImportError(
                      `A workspace file in the export exceeds the ${attachmentSizeLabel(maxBytes)} limit.`,
                      413,
                    )
                  : tooLarge();
            }
            pending.push(data);
          },
          flush,
        );
        await flush();
        // The whole entry verified: hand it to the sink from the spill.
        await sink.open(entry);
        entryOpen = true;
        let position = 0;
        while (position < size) {
          const want = Math.min(READ_SPILL_BYTES, size - position);
          const chunk = new Uint8Array(want);
          await readExact(spill, position, chunk);
          position += want;
          if (chunk.byteLength) await sink.write(chunk);
        }
        entryOpen = false;
        await sink.close();
      } catch (error) {
        failure ??= error;
      } finally {
        await bestEffort("account import archive close", spill.close());
        await bestEffort("account import archive rm", rm(spillPath, { force: true }));
      }
      if (failure) throw failure;
    }
    if (index === 0 || entryOpen) throw unreadable();
  } catch (error) {
    if (error instanceof ZipFormatError) throw unreadable();
    throw error;
  } finally {
    await bestEffort("account import archive close", spool.handle.close());
    await bestEffort("account import archive rm", rm(spool.path, { force: true }));
  }
}
