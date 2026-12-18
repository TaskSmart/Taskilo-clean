import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bestEffort } from "@rakazo/logging";
import type { NativeApprovalRequest } from "./codex-app-server.js";

export interface ClaudeApprovalBroker {
  mcpConfigPath: string;
  close(): Promise<void>;
}

interface BrokerOptions {
  signal: AbortSignal;
  requestApproval(request: NativeApprovalRequest): Promise<"allow" | "deny">;
}

function approvalRequest(toolName: string, input: unknown): NativeApprovalRequest {
  const normalized = toolName.toLowerCase();
  const summary = `${toolName}: ${JSON.stringify(input)}`.slice(0, 256);
  if (/write|edit|notebook/.test(normalized)) return { action: "destructive_file", summary };
  if (/web|fetch|search/.test(normalized)) return { action: "external_communication", summary };
  if (/credential|secret|login|auth/.test(normalized)) return { action: "credentials", summary };
  return { action: "shell", summary };
}

/**
 * Creates a per-run, mode-0700 file channel used only by Claude's permission MCP
 * child. This works in packaged Electron without opening a listening network port.
 */
export async function createClaudeApprovalBroker(
  options: BrokerOptions,
): Promise<ClaudeApprovalBroker> {
  const token = randomBytes(32).toString("hex");
  const directory = await mkdtemp(path.join(tmpdir(), "taskilo-claude-approval-"));
  try {
    await chmod(directory, 0o700);
  } catch (error) {
    await bestEffort(
      "remove unusable approval directory",
      rm(directory, { recursive: true, force: true }),
    );
    throw error;
  }
  const processing = new Set<string>();
  let closed = false;
  const processRequest = async (name: string) => {
    if (closed || processing.has(name) || !/^req-[a-f0-9-]{36}\.json$/.test(name)) return;
    processing.add(name);
    const requestPath = path.join(directory, name);
    const responsePath = path.join(directory, name.replace(/^req-/, "res-"));
    let decision: "allow" | "deny" = "deny";
    try {
      const message = JSON.parse(await readFile(requestPath, "utf8")) as {
        token?: string;
        toolName?: string;
        input?: unknown;
      };
      const supplied = Buffer.from(message.token ?? "", "utf8");
      const expected = Buffer.from(token, "utf8");
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected) ||
        typeof message.toolName !== "string" ||
        !message.toolName
      )
        throw new Error("Unauthenticated approval request");
      decision = await options.requestApproval(
        approvalRequest(message.toolName, message.input ?? {}),
      );
    } catch {
      decision = "deny";
    }
    if (!closed)
      await bestEffort(
        "write approval response",
        writeFile(responsePath, JSON.stringify({ decision }), { mode: 0o600 }),
      );
    await bestEffort("claude approval unlink", unlink(requestPath));
    processing.delete(name);
  };
  const interval = setInterval(() => {
    void bestEffort(
      "claude approval interval",
      readdir(directory).then((names) => Promise.all(names.slice(0, 100).map(processRequest))),
    );
  }, 50);
  try {
    const helperPath = fileURLToPath(new URL("./claude-approval-mcp.cjs", import.meta.url));
    const mcpConfigPath = path.join(directory, "mcp.json");
    await writeFile(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          taskilo_approval: {
            type: "stdio",
            command: process.execPath,
            args: [helperPath],
            env: {
              ELECTRON_RUN_AS_NODE: "1",
              TASKILO_APPROVAL_DIRECTORY: directory,
              TASKILO_APPROVAL_TOKEN: token,
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    await chmod(mcpConfigPath, 0o600);
    const close = async () => {
      if (closed) return;
      closed = true;
      clearInterval(interval);
      options.signal.removeEventListener("abort", abort);
      await rm(directory, { recursive: true, force: true });
    };
    const abort = () => void close();
    options.signal.addEventListener("abort", abort, { once: true });
    if (options.signal.aborted) await close();
    return { mcpConfigPath, close };
  } catch (error) {
    clearInterval(interval);
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
