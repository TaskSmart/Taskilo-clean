import { constants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { AccountImportError } from "./account-import-archive.js";

const invalid = () => new AccountImportError("The export contains an unsafe workspace file.");

/** The private staging directory is owned by this import; checkout contents are still untrusted. */
async function targetIn(
  root: string,
  relativePath: string,
  create: boolean,
  seen?: Set<string>,
): Promise<string> {
  const parts = relativePath.split("/");
  if (/[\\\0]/.test(relativePath) || parts.some((part) => !part || part === "." || part === ".."))
    throw invalid();
  let directory = root;
  for (const part of ["", ...parts.slice(0, -1)]) {
    directory = path.join(directory, part);
    if (seen) {
      const folded = `directory:${directory.normalize("NFC").toLowerCase()}`;
      const exact = `exact-directory:${directory}`;
      if (seen.has(folded) && !seen.has(exact)) throw invalid();
      seen.add(folded);
      seen.add(exact);
    }
    if (create && part) {
      try {
        await mkdir(directory, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw invalid();
  }
  return path.join(directory, parts.at(-1)!);
}

export async function writeImportedHome(
  root: string,
  relativePath: string,
  bytes: Uint8Array,
  seen: Set<string>,
): Promise<void> {
  const target = await targetIn(root, relativePath, true, seen);
  // Reject aliases before truncating: macOS commonly folds case and Unicode names.
  const nameKey = `name:${path.join(root, relativePath).normalize("NFC").toLowerCase()}`;
  if (seen.has(nameKey)) throw invalid();
  const handle = await open(
    target,
    constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const info = await handle.stat();
    const inodeKey = `inode:${info.dev}:${info.ino}`;
    if (!info.isFile() || info.nlink !== 1 || seen.has(inodeKey)) throw invalid();
    seen.add(nameKey);
    seen.add(inodeKey);
    await handle.truncate(0);
    for (let offset = 0; offset < bytes.byteLength; ) {
      const { bytesWritten } = await handle.write(bytes, offset, bytes.byteLength - offset);
      if (bytesWritten <= 0) throw new Error("Workspace write made no progress");
      offset += bytesWritten;
    }
  } finally {
    await handle.close();
  }
}

export async function markImportedExecutable(root: string, relativePath: string): Promise<void> {
  const target = await targetIn(root, relativePath, false);
  const handle = await open(
    target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) throw invalid();
    await handle.chmod(0o755);
  } finally {
    await handle.close();
  }
}
