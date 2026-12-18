import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpStdioFilesSchema } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";

/** A private directory belongs to exactly one MCP process and never to the package cache. */
export async function createMcpCredentialFiles(
  files: Record<string, string>,
  root = tmpdir(),
): Promise<{ env: Record<string, string>; cleanup: () => Promise<void> }> {
  const parsed = McpStdioFilesSchema.safeParse(files);
  if (!parsed.success) throw new Error("Invalid MCP credential files");
  const env: Record<string, string> = {};
  if (!Object.keys(files).length) return { env, cleanup: async () => undefined };
  const directory = await mkdtemp(join(root, "taskilo-mcp-")).catch(() => {
    throw new Error("Could not prepare MCP credential files");
  });
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    for (const [key, content] of Object.entries(parsed.data)) {
      const path = join(directory, key);
      await writeFile(path, content, { mode: 0o600, flag: "wx" });
      env[key] = path;
    }
    return { env, cleanup };
  } catch {
    await bestEffort("mcp credential files create mcp credential files", cleanup());
    throw new Error("Could not prepare MCP credential files");
  }
}

/** A child may echo an entire document or individual fields from it. */
export function mcpCredentialFileSecrets(files: Record<string, string>): string[] {
  const secrets = new Set<string>();
  for (const content of Object.values(files)) {
    if (content) secrets.add(content);
    try {
      const pending: [string, unknown][] = [["", JSON.parse(content)]];
      while (pending.length) {
        const [key, value] = pending.pop()!;
        if (
          (typeof value === "number" || typeof value === "boolean") &&
          /secret|token|key|password|private|credential|pin/i.test(key)
        )
          secrets.add(String(value));
        else if (
          typeof value === "string" &&
          value &&
          (value.length >= 8 || /secret|token|key|password|private|credential|pin/i.test(key))
        )
          secrets.add(value);
        else if (value && typeof value === "object") pending.push(...Object.entries(value));
      }
    } catch {
      for (const line of content.split(/\r?\n/)) {
        const pair = line.match(/^\s*[^=:]+\s*[=:]\s*(.+?)\s*$/);
        if (pair?.[1]) secrets.add(pair[1]);
        else if (line.trim().length >= 8) secrets.add(line.trim());
      }
    }
  }
  // A server may echo the original JSON spelling instead of the decoded field.
  for (const secret of [...secrets]) secrets.add(JSON.stringify(secret).slice(1, -1));
  return [...secrets];
}
