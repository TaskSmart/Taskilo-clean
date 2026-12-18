import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { LocalAgentRuntimeId, LocalAgentRuntimeRecord } from "@rakazo/contracts/local-agent";
import { localAgentEnvironment, runHostProcess } from "./process.js";
import { HOST_RUNTIME_DEFINITIONS } from "./runtimes.js";

export type RuntimeId = LocalAgentRuntimeId;
export type DetectionStatus = "ready" | "missing" | "not_executable" | "timed_out" | "incompatible";
export type AuthenticationStatus = "authenticated" | "unauthenticated" | "unknown";

export interface Executable {
  path: string;
  realPath: string;
  command: string;
  prefixArgs: string[];
  fingerprint: string;
  files: string[];
}

export interface Detection {
  runtimeId: RuntimeId;
  status: DetectionStatus;
  executable?: Executable;
  version?: string;
  authentication: AuthenticationStatus;
  capabilities: string[];
  checkedAt: string;
}

/** Public status excludes host executable paths and all auth probe text. */
export function runtimeRecord(detection: Detection): LocalAgentRuntimeRecord {
  const nativeApprovalBridge =
    (detection.runtimeId === "codex" &&
      ["--stdio", "--strict-config"].every((flag) => detection.capabilities.includes(flag))) ||
    (detection.runtimeId === "claude" &&
      detection.capabilities.includes("--permission-prompt-tool"));
  return {
    runtimeId: detection.runtimeId,
    availability: detection.status === "not_executable" ? "non_executable" : detection.status,
    version: detection.version ?? null,
    authentication: detection.authentication,
    checkedAt: detection.checkedAt,
    capabilities: {
      resume: true,
      cancellation: true,
      approvals: nativeApprovalBridge,
      modelDiscovery: false,
      plans: detection.runtimeId === "codex",
      fileChanges: nativeApprovalBridge,
      usage: true,
    },
  };
}

export function executableCandidates(
  runtime: RuntimeId,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  pinnedPath?: string,
): string[] {
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (pinnedPath !== undefined) return paths.isAbsolute(pinnedPath) ? [pinnedPath] : [];
  const home = env.HOME ?? env.USERPROFILE;
  const dirs = (env.PATH ?? env.Path ?? "")
    .split(platform === "win32" ? ";" : ":")
    .map((dir) => dir.replace(/^"(.*)"$/, "$1"))
    .filter((dir) => paths.isAbsolute(dir));
  if (home) {
    dirs.push(paths.join(home, ".local", "bin"), paths.join(home, ".npm-global", "bin"));
    dirs.push(paths.join(home, ".volta", "bin"), paths.join(home, ".cargo", "bin"));
  }
  if (platform === "win32") {
    if (env.APPDATA) dirs.push(paths.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) dirs.push(paths.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"));
    dirs.push(paths.join(env.ProgramFiles ?? "C:\\Program Files", "nodejs"));
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin");
    if (platform === "linux") dirs.push("/snap/bin");
  }
  const names =
    platform === "win32" ? [`${runtime}.exe`, `${runtime}.cmd`, `${runtime}.ps1`] : [runtime];
  return [...new Set(dirs.flatMap((dir) => names.map((name) => paths.join(dir, name))))];
}

export async function executableFingerprint(files: readonly string[]): Promise<string> {
  const hash = createHash("sha256");
  for (const file of files) {
    const canonical = await realpath(file);
    const info = await stat(canonical);
    if (!info.isFile()) throw new Error("Not a regular executable");
    hash.update(
      JSON.stringify([file, canonical, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]),
    );
  }
  return hash.digest("hex");
}

/** GUI launches often miss nvm/fnm's versioned directories. Never invoke a login shell. */
export async function hostExecutableCandidates(
  runtime: RuntimeId,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  pinnedPath?: string,
): Promise<string[]> {
  const candidates = executableCandidates(runtime, platform, env, pinnedPath);
  if (pinnedPath !== undefined || platform === "win32" || !env.HOME) return candidates;
  for (const base of [
    path.join(env.HOME, ".nvm", "versions", "node"),
    path.join(env.HOME, ".local", "share", "fnm", "node-versions"),
  ]) {
    try {
      const versions = (await readdir(base))
        .filter((name) => /^v?\d+\.\d+\.\d+$/.test(name))
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
        .slice(0, 32);
      for (const version of versions)
        candidates.push(
          path.join(
            base,
            version,
            ...(base.includes("fnm") ? ["installation", "bin", runtime] : ["bin", runtime]),
          ),
        );
    } catch {
      /* An optional toolchain is absent or inaccessible. */
    }
  }
  return [...new Set(candidates)];
}

/** Resolve standard npm wrappers as data; never execute cmd.exe or PowerShell. */
export async function resolveExecutable(
  candidate: string,
  runtime: RuntimeId,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<Executable> {
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (!paths.isAbsolute(candidate)) throw new Error("Executable must be absolute");
  const canonical = await realpath(candidate);
  const info = await stat(canonical);
  if (!info.isFile()) throw new Error("Not an executable file");
  const files = [candidate];
  let command = canonical;
  let prefixArgs: string[] = [];
  if (platform === "win32" && /\.(cmd|ps1)$/i.test(candidate)) {
    if (info.size > 16 * 1024) throw new Error("Unsupported executable wrapper");
    const wrapper = await readFile(canonical, "utf8");
    const relative =
      runtime === "codex"
        ? "node_modules/@openai/codex/bin/codex.js"
        : "node_modules/@anthropic-ai/claude-code/cli.js";
    if (!wrapper.replaceAll("\\", "/").includes(relative))
      throw new Error("Unsupported executable wrapper");
    const scriptPath = paths.join(paths.dirname(candidate), relative);
    const script = await realpath(scriptPath);
    const scriptInfo = await stat(script);
    if (!scriptInfo.isFile()) throw new Error("Invalid npm entry point");
    const nodeCandidates = [
      paths.join(paths.dirname(candidate), "node.exe"),
      ...executableCandidates(runtime, platform, env)
        .filter((file) => paths.extname(file) === ".exe")
        .map((file) => paths.join(paths.dirname(file), "node.exe")),
    ];
    let node: string | undefined;
    for (const nodeCandidate of nodeCandidates) {
      try {
        const nodeInfo = await stat(nodeCandidate);
        if (nodeInfo.isFile()) {
          node = await realpath(nodeCandidate);
          break;
        }
      } catch {
        /* Try the next known Node installation. */
      }
    }
    if (!node) throw new Error("Node executable for npm wrapper is missing");
    command = node;
    prefixArgs = [script];
    files.push(scriptPath, node);
  } else if (platform === "win32" && paths.extname(canonical).toLowerCase() !== ".exe") {
    throw new Error("Unsupported Windows executable");
  } else if (platform !== "win32") {
    await access(canonical, constants.X_OK);
    const normalized = canonical.replaceAll("\\", "/");
    const knownNodeEntry =
      (runtime === "codex" && normalized.endsWith("/node_modules/@openai/codex/bin/codex.js")) ||
      (runtime === "claude" &&
        normalized.endsWith("/node_modules/@anthropic-ai/claude-code/cli.js"));
    if (knownNodeEntry) {
      const header = (await readFile(canonical, "utf8")).slice(0, 128);
      if (!header.startsWith("#!/usr/bin/env node"))
        throw new Error("Unsupported executable entry point");
      const nodeCandidate = paths.join(paths.dirname(candidate), "node");
      const node = await realpath(nodeCandidate);
      const nodeInfo = await stat(node);
      if (!nodeInfo.isFile()) throw new Error("Node executable for npm entry point is missing");
      await access(node, constants.X_OK);
      command = node;
      prefixArgs = [canonical];
      files.push(nodeCandidate);
    }
  }
  return {
    path: candidate,
    realPath: canonical,
    command,
    prefixArgs,
    files,
    fingerprint: await executableFingerprint(files),
  };
}

export async function probe(
  executable: Executable,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 5000,
) {
  let stdout = "";
  let stderr = "";
  const result = await runHostProcess({
    command: executable.command,
    args: [...executable.prefixArgs, ...args],
    cwd: homedir(),
    env: localAgentEnvironment(env, executable.command),
    timeoutMs,
    startupMs: timeoutMs,
    inactivityMs: timeoutMs,
    maxOutputBytes: 128 * 1024,
    maxLineBytes: 128 * 1024,
    onLine: (stream, line) => {
      if (stream === "stdout") stdout += `${line}\n`;
      else stderr += `${line}\n`;
    },
  });
  return { ...result, stdout, stderr };
}

/** Discard the probe text: Codex's status output may contain an account/API-key description. */
export async function probeAuthentication(
  runtime: RuntimeId,
  executable: Executable,
  env: NodeJS.ProcessEnv,
) {
  const result = await probe(
    executable,
    [...HOST_RUNTIME_DEFINITIONS[runtime].authenticationProbe],
    env,
  );
  if (result.failure) return "unknown" as const;
  if (runtime === "codex") {
    if (/not logged in|not authenticated/i.test(result.stdout + result.stderr))
      return "unauthenticated" as const;
    if (result.code === 0 && /logged in/i.test(result.stdout + result.stderr))
      return "authenticated" as const;
    return "unknown" as const;
  }
  try {
    const data: unknown = JSON.parse(result.stdout);
    if (
      data &&
      typeof data === "object" &&
      "loggedIn" in data &&
      typeof data.loggedIn === "boolean"
    ) {
      return data.loggedIn && result.code === 0
        ? ("authenticated" as const)
        : ("unauthenticated" as const);
    }
  } catch {
    /* Older CLIs do not have a structured auth probe. */
  }
  return "unknown" as const;
}

export class LocalAgentDiscovery {
  private readonly cache = new Map<string, Detection>();

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly platform = process.platform,
  ) {}

  async detect(
    runtime: RuntimeId,
    options: { pinnedPath?: string; refresh?: boolean } = {},
  ): Promise<Detection> {
    if (runtime !== "codex" && runtime !== "claude") throw new Error("Unknown local-agent runtime");
    const candidates = await hostExecutableCandidates(
      runtime,
      this.platform,
      this.env,
      options.pinnedPath,
    );
    const key = JSON.stringify([runtime, this.platform, options.pinnedPath, candidates]);
    const cached = this.cache.get(key);
    if (!options.refresh && cached?.executable) {
      try {
        if (
          (await executableFingerprint(cached.executable.files)) === cached.executable.fingerprint
        ) {
          return structuredClone(cached);
        }
      } catch {
        /* Removed or changed executable: reprobe, retaining an explicit pin. */
      }
    }
    let status: DetectionStatus = "missing";
    for (const candidate of candidates) {
      let executable: Executable;
      try {
        executable = await resolveExecutable(candidate, runtime, this.platform, this.env);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") status = "not_executable";
        continue;
      }
      const definition = HOST_RUNTIME_DEFINITIONS[runtime];
      const version = await probe(executable, [...definition.versionArgs], this.env);
      const parsedVersion = definition.parseVersion(version.stdout);
      const help =
        version.code === 0 && parsedVersion
          ? await probe(executable, [...definition.capabilityProbe], this.env)
          : undefined;
      const flags = [...(help?.stdout ?? "").matchAll(/--[a-z][a-z-]+/g)].map((item) => item[0]);
      if (runtime === "claude" && version.code === 0 && parsedVersion) {
        // Claude supports this documented flag without listing it in --help.
        const permissionProbe = await probe(
          executable,
          ["--permission-prompt-tool", "mcp__taskilo_probe__approval", "--version"],
          this.env,
        );
        if (permissionProbe.code === 0 && !permissionProbe.failure)
          flags.push("--permission-prompt-tool");
      }
      const result: Detection = {
        runtimeId: runtime,
        status:
          version.failure?.includes("timeout") || help?.failure?.includes("timeout")
            ? "timed_out"
            : version.code === 0 &&
                parsedVersion &&
                help?.code === 0 &&
                definition.requiredFlags.every((flag) => flags.includes(flag))
              ? "ready"
              : "incompatible",
        executable,
        ...(parsedVersion ? { version: parsedVersion } : {}),
        capabilities: [...new Set(flags)],
        authentication: "unknown",
        checkedAt: new Date().toISOString(),
      };
      if (result.status === "ready")
        result.authentication = await probeAuthentication(runtime, executable, this.env);
      // The first launchable executable wins, including failures. Never fall through to a different account.
      if (result.status === "ready") this.cache.set(key, structuredClone(result));
      return result;
    }
    return {
      runtimeId: runtime,
      status,
      capabilities: [],
      authentication: "unknown",
      checkedAt: new Date().toISOString(),
    };
  }

  disconnect(runtime: RuntimeId) {
    for (const key of this.cache.keys()) if (JSON.parse(key)[0] === runtime) this.cache.delete(key);
  }
}
