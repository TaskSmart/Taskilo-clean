import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { HostComputerRequest } from "./host-computer-protocol.js";

type Command = Extract<HostComputerRequest, { method: "execute" }>["command"];
const windows = process.platform === "win32";
const comparable = (name: string) => (windows ? name.toLowerCase() : name);

// Paired devices authorize command execution, including shells. Only the host chooses
// the launch path. Never discover programs in a request's working directory or PATH.
export async function pairedExecutable(command: Command): Promise<string | undefined> {
  const [name] = command.argv;
  if (!name || name.includes("\0") || name.length > 4096) return;
  for (const key of Object.keys(command.env ?? {})) {
    if (
      !key ||
      /[=\0]/.test(key) ||
      /^(?:PATH$|PATHEXT$|COMSPEC$|NODE_OPTIONS$|BASH_ENV$|ENV$|LD_|DYLD_)/i.test(key)
    )
      return;
  }
  const requested = comparable(name);
  if (requested === comparable(process.execPath)) return process.execPath;
  const absolute = path.isAbsolute(name);
  if (!absolute && path.basename(name) !== name) return;
  const names = new Set([comparable(path.basename(name))]);
  if (windows && !absolute && !path.extname(name)) {
    names.add(`${requested}.exe`);
    names.add(`${requested}.com`);
  }
  const dirs = (process.env.PATH ?? (windows ? "" : "/usr/bin:/bin")).split(path.delimiter);
  for (const dir of new Set(dirs)) {
    if (!path.isAbsolute(dir) || (windows && !/^[a-z]:[\\/]/i.test(dir))) continue;
    if (absolute && comparable(path.resolve(dir)) !== comparable(path.dirname(name))) continue;
    try {
      const entries = await readdir(dir);
      for (const entry of entries) {
        if (!names.has(comparable(entry)) || (windows && !/\.(exe|com)$/i.test(entry))) continue;
        const file = path.join(dir, entry);
        if (absolute && comparable(file) !== requested) continue;
        if (!(await stat(file)).isFile()) continue;
        await access(file, constants.X_OK);
        return file;
      }
    } catch (error) {
      // Missing or inaccessible search directories are common on developer machines.
      if (
        !["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        return;
    }
  }
  return;
}
