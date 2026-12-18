import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/** Host-only grant. Persist it in account/space-scoped storage, never in renderer input. */
export interface FolderGrant {
  id: string;
  canonicalPath: string;
  device: number;
  inode: number;
}

export async function createFolderGrant(id: string, selectedPath: string): Promise<FolderGrant> {
  if (!id || !path.isAbsolute(selectedPath)) throw new Error("Invalid folder grant");
  const canonicalPath = await realpath(selectedPath);
  if (
    canonicalPath === path.parse(canonicalPath).root ||
    canonicalPath === (await realpath(homedir()))
  ) {
    throw new Error("Select a narrower working folder");
  }
  const info = await stat(canonicalPath);
  if (!info.isDirectory()) throw new Error("Working folder must be a directory");
  return { id, canonicalPath, device: info.dev, inode: info.ino };
}

export async function validateFolderGrant(grant: FolderGrant): Promise<string> {
  const current = await createFolderGrant(grant.id, grant.canonicalPath);
  if (
    current.canonicalPath !== grant.canonicalPath ||
    current.device !== grant.device ||
    current.inode !== grant.inode
  ) {
    throw new Error("Working folder changed; select it again");
  }
  return current.canonicalPath;
}
