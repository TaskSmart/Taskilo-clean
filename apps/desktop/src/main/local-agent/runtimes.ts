import { stat } from "node:fs/promises";
import path from "node:path";
import type { LocalAgentStartRequest } from "@rakazo/contracts/local-agent";
import type { Detection, RuntimeId } from "./discovery.js";

export interface Invocation {
  args: string[];
  input: string;
}

export class HostPolicyError extends Error {
  constructor(readonly code: "cli_incompatible" | "policy_denied" | "session_missing") {
    super(code);
  }
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function isNativeSessionId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

/** --ignore-user-config does not promise to ignore project/system config layers. */
export async function assertIsolatedCodexConfiguration(cwd: string): Promise<void> {
  const candidates = ["/etc/codex/config.toml", "/etc/codex/managed_config.toml"];
  let directory = cwd;
  while (true) {
    candidates.push(path.join(directory, ".codex", "config.toml"));
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  for (const candidate of candidates) {
    try {
      await stat(candidate);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new HostPolicyError("policy_denied");
    }
    // Do not read config content or discover/copy any credentials it may contain.
    throw new HostPolicyError("policy_denied");
  }
}

export const HOST_RUNTIME_DEFINITIONS = {
  codex: {
    displayName: "Codex CLI",
    versionArgs: ["--version"],
    authenticationProbe: ["login", "status"],
    capabilityProbe: ["app-server", "--help"],
    supportsResume: true,
    streamFormat: "codex-jsonl",
    requiredFlags: ["--stdio", "--strict-config"],
    parseVersion: (output: string) =>
      output.match(/^codex(?:-cli)? (\d+\.\d+\.\d+[^\s]*)/m)?.[1] ?? null,
  },
  claude: {
    displayName: "Claude Code",
    versionArgs: ["--version"],
    authenticationProbe: ["auth", "status", "--json"],
    capabilityProbe: ["--help"],
    supportsResume: true,
    streamFormat: "claude-stream-json",
    requiredFlags: [
      "--input-format",
      "--output-format",
      "--permission-mode",
      "--permission-prompts",
      "--permission-prompt-tool",
      "--restricted",
      "--tools",
      "--setting-sources",
      "--settings",
      "--strict-mcp-config",
      "--mcp-config",
      "--bare",
    ],
    parseVersion: (output: string) =>
      output.match(/^(\d+\.\d+\.\d+[^\s]*) \(Claude Code\)/m)?.[1] ?? null,
  },
} as const;

/**
 * Conservative bootstrap adapter. No CLI tool is preapproved. A wider policy needs
 * a native permission broker, rather than a flag that silently accepts edits or Bash.
 * Native model traffic is inherent to these CLIs; network policy governs agent tools.
 */
export function buildInvocation(
  runtime: RuntimeId,
  request: LocalAgentStartRequest,
  detection: Detection,
  nativeSessionId: string | null,
  platform: NodeJS.Platform = process.platform,
  claudeMcpConfigPath?: string,
): Invocation {
  if (nativeSessionId !== null && !isNativeSessionId(nativeSessionId))
    throw new HostPolicyError("session_missing");
  const requireFlags = (flags: string[]) => {
    if (!flags.every((flag) => detection.capabilities.includes(flag)))
      throw new HostPolicyError("cli_incompatible");
  };
  if (runtime === "codex") {
    // Windows sandbox guarantees are not established for host-dispatched tasks yet.
    if (platform === "win32") throw new HostPolicyError("policy_denied");
    requireFlags([...HOST_RUNTIME_DEFINITIONS.codex.requiredFlags]);
    const args = [
      "exec",
      "--json",
      "--ignore-user-config",
      "--ignore-rules",
      "--strict-config",
      "--sandbox",
      "read-only",
      "--config",
      'approval_policy="never"',
      "--config",
      'web_search="disabled"',
      "--config",
      "sandbox_workspace_write.network_access=false",
      "--config",
      'shell_environment_policy.inherit="none"',
      "--config",
      "shell_environment_policy.set={}",
      "--config",
      "features.shell_tool=false",
      "--config",
      "features.apply_patch_freeform=false",
      "--config",
      "features.view_image=false",
      "--config",
      "features.image_generation=false",
      "--config",
      "features.hooks=false",
      "--config",
      "features.plugins=false",
      "--config",
      "features.apps=false",
      "--config",
      "features.multi_agent=false",
      "--config",
      "features.multi_agent_v2=false",
    ];
    if (request.model) args.push("--model", request.model);
    if (nativeSessionId) args.push("resume", nativeSessionId);
    args.push("-");
    return { args, input: request.prompt };
  }
  requireFlags([...HOST_RUNTIME_DEFINITIONS.claude.requiredFlags]);
  if (!claudeMcpConfigPath || !path.isAbsolute(claudeMcpConfigPath))
    throw new HostPolicyError("policy_denied");
  const args = [
    "--print",
    "--verbose",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--permission-mode",
    "manual",
    "--permission-prompts",
    "host",
    "--permission-prompt-tool",
    "mcp__taskilo_approval__approval_prompt",
    "--restricted",
    "--tools",
    "Bash,Edit,Read,Write,Glob,Grep",
    "--allowedTools",
    "mcp__taskilo_approval__approval_prompt",
    "--setting-sources",
    "",
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
    "--strict-mcp-config",
    "--mcp-config",
    claudeMcpConfigPath,
    "--bare",
  ];
  if (detection.capabilities.includes("--include-partial-messages"))
    args.push("--include-partial-messages");
  if (detection.capabilities.includes("--disable-slash-commands"))
    args.push("--disable-slash-commands");
  if (request.model) args.push("--model", request.model);
  if (nativeSessionId) args.push("--resume", nativeSessionId);
  return {
    args,
    input: `${JSON.stringify({ type: "user", message: { role: "user", content: request.prompt } })}\n`,
  };
}
