import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import type {
  LocalAgentCancellationReason,
  LocalAgentErrorCode,
  LocalAgentEvent,
  LocalAgentHostCommand,
  LocalAgentRunScope,
} from "@rakazo/contracts/local-agent";
import {
  LOCAL_AGENT_MAX_FRAME_BYTES,
  LocalAgentEventSchema,
  LocalAgentHostCommandSchema,
} from "@rakazo/contracts/local-agent";
import { bestEffort } from "@rakazo/logging";
import { createClaudeApprovalBroker } from "./claude-approval.js";
import type { NativeApprovalRequest } from "./codex-app-server.js";
import { runCodexAppServer } from "./codex-app-server.js";
import type { Detection } from "./discovery.js";
import { executableFingerprint, LocalAgentDiscovery, probeAuthentication } from "./discovery.js";
import type { FolderGrant } from "./folders.js";
import { validateFolderGrant } from "./folders.js";
import { localAgentEnvironment, runHostProcess } from "./process.js";
import { assertIsolatedCodexConfiguration, buildInvocation, HostPolicyError } from "./runtimes.js";
import type { ParsedEvent } from "./streams.js";
import { RuntimeStream } from "./streams.js";

export interface HostBridgeOptions {
  hostId: string;
  accountId: string;
  workspaceId: string;
  /** Main-process trusted store must verify account/bot/conversation ownership here. */
  resolveGrant: (scope: LocalAgentRunScope) => Promise<FolderGrant | null>;
  pinnedExecutables?: Partial<Record<"codex" | "claude", string>>;
  /** Taskilo-owned Codex state directory. It contains sessions and a link to the CLI's auth file. */
  codexHome?: string;
  env?: NodeJS.ProcessEnv;
  onEvent?: (event: LocalAgentEvent) => void;
  /** Restricted server/storage callback; never forward native session IDs to the UI. */
  onSession?: (scope: LocalAgentRunScope, sessionId: string) => void;
  /** Optional local diagnostic view only. It must not feed analytics or ordinary logs. */
  onDiagnostic?: (runId: string, stream: "stderr", redactedLine: string) => void;
  discovery?: LocalAgentDiscovery;
  startupMs?: number;
  inactivityMs?: number;
  timeoutMs?: number;
  maxBufferedEvents?: number;
  maxBufferedBytes?: number;
}

interface HostRun {
  scope: LocalAgentRunScope;
  controller: AbortController;
  commandSequence: number;
  events: LocalAgentEvent[];
  eventBytes: number;
  sequence: number;
  settled: boolean;
  reason: LocalAgentCancellationReason;
  pendingApproval?: {
    approvalId: string;
    resolve(decision: "allow" | "deny"): void;
  };
  done?: Promise<void>;
}

class BufferedOutputLimit extends Error {}

export async function prepareIsolatedCodexHome(
  destination: string,
  source: NodeJS.ProcessEnv,
): Promise<string> {
  if (!path.isAbsolute(destination)) throw new HostPolicyError("policy_denied");
  const sourceRoot = source.CODEX_HOME
    ? path.resolve(source.CODEX_HOME)
    : source.HOME
      ? path.join(path.resolve(source.HOME), ".codex")
      : null;
  if (!sourceRoot) throw new HostPolicyError("policy_denied");
  const sourceAuth =
    (await bestEffort("bridge realpath", realpath(path.join(sourceRoot, "auth.json")))) ?? null;
  if (!sourceAuth) throw new HostPolicyError("policy_denied");

  await mkdir(destination, { recursive: true, mode: 0o700 });
  await chmod(destination, 0o700);
  const targetAuth = path.join(destination, "auth.json");
  try {
    const existing = await lstat(targetAuth);
    if (!existing.isSymbolicLink() || (await realpath(targetAuth)) !== sourceAuth)
      throw new HostPolicyError("policy_denied");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await symlink(sourceAuth, targetAuth);
  }
  return destination;
}

export function redactLocalAgentText(value: string): string {
  return value
    .replace(/\b(?:sk-|sk-ant-|ghp_|github_pat_)[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\bBearer\s+[^\s"']+/gi, "Bearer [redacted]")
    .replace(
      /\b(?:access_token|refresh_token|api[_-]?key|authorization|password)\s*[=:]\s*[^\s,;]+/gi,
      "[redacted]",
    )
    .replace(/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s"'<>]+/g, "[local path]");
}

function redactPayload(value: unknown): unknown {
  if (typeof value === "string") return redactLocalAgentText(value);
  if (Array.isArray(value)) return value.map(redactPayload);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        ["text", "title", "summary"].includes(key) && typeof entry === "string"
          ? redactLocalAgentText(entry)
          : redactPayload(entry),
      ]),
    );
  return value;
}

/**
 * Host-only composition root. The caller authenticates/pairs the transport first;
 * this class opens no socket and exposes no renderer process-launching IPC.
 */
export class LocalAgentHostBridge {
  private readonly discovery: LocalAgentDiscovery;
  private readonly env: NodeJS.ProcessEnv;
  private readonly runs = new Map<string, HostRun>();
  private closed = false;
  private bufferedBytes = 0;

  constructor(private readonly options: HostBridgeOptions) {
    this.env = { ...(options.env ?? process.env) };
    this.discovery = options.discovery ?? new LocalAgentDiscovery(this.env);
  }

  detect(runtime: "codex" | "claude", refresh = false): Promise<Detection> {
    return this.discovery.detect(runtime, {
      pinnedPath: this.options.pinnedExecutables?.[runtime],
      refresh,
    });
  }

  handle(input: unknown): Promise<void> {
    if (this.closed) return Promise.reject(new Error("Bridge is shut down"));
    let serialized: string;
    try {
      serialized = typeof input === "string" ? input : JSON.stringify(input);
    } catch {
      return Promise.reject(new Error("Invalid bridge command"));
    }
    if (
      typeof serialized !== "string" ||
      Buffer.byteLength(serialized) > LOCAL_AGENT_MAX_FRAME_BYTES
    ) {
      return Promise.reject(new Error("Invalid bridge command size"));
    }
    let command: LocalAgentHostCommand;
    try {
      command = LocalAgentHostCommandSchema.parse(JSON.parse(serialized));
    } catch {
      return Promise.reject(new Error("Invalid bridge command"));
    }
    const scope = command.payload.scope;
    if (
      command.deviceId !== this.options.hostId ||
      scope.accountId !== this.options.accountId ||
      scope.workspaceId !== this.options.workspaceId ||
      Math.abs(Date.now() - Date.parse(command.timestamp)) > 120_000
    ) {
      return Promise.reject(new Error("Bridge command scope or age rejected"));
    }
    const existing = this.runs.get(command.runId);
    if (command.type === "run.start") {
      // Never evict replay history in a live bridge session. Re-pair/reconnect can create a new instance.
      if (
        existing ||
        this.runs.size >= 1024 ||
        [...this.runs.values()].some((run) => !run.settled)
      ) {
        return Promise.reject(new Error("Run already submitted or bridge capacity reached"));
      }
      const run: HostRun = {
        scope,
        controller: new AbortController(),
        commandSequence: command.sequence,
        events: [],
        eventBytes: 0,
        sequence: 0,
        settled: false,
        reason: "user",
      };
      this.runs.set(command.runId, run);
      run.done = this.execute(command, run);
      return run.done;
    }
    if (
      !existing ||
      JSON.stringify(existing.scope) !== JSON.stringify(scope) ||
      command.sequence <= existing.commandSequence
    ) {
      return Promise.reject(new Error("Stale or mismatched bridge command"));
    }
    existing.commandSequence = command.sequence;
    if (existing.settled) return Promise.resolve();
    if (command.type === "approval.resolve") {
      if (
        !existing.pendingApproval ||
        existing.pendingApproval.approvalId !== command.payload.approvalId
      )
        return Promise.reject(new Error("No matching native approval"));
      const pending = existing.pendingApproval;
      existing.pendingApproval = undefined;
      this.emit(existing, {
        type: "approval.resolved",
        payload: {
          approvalId: pending.approvalId,
          decision: command.payload.decision,
          actorId: command.payload.actorId,
        },
      });
      pending.resolve(command.payload.decision);
      return existing.done ?? Promise.resolve();
    }
    existing.reason = command.payload.reason;
    existing.controller.abort();
    return existing.done ?? Promise.resolve();
  }

  eventsAfter(runId: string, sequence: number): LocalAgentEvent[] {
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error("Invalid event sequence");
    return structuredClone(
      this.runs.get(runId)?.events.filter((event) => event.sequence > sequence) ?? [],
    );
  }

  /** Call only after durable server acknowledgement; retain the run ID to reject replays. */
  acknowledge(runId: string, sequence: number): void {
    const run = this.runs.get(runId);
    if (!run || !Number.isSafeInteger(sequence) || sequence < 0 || sequence > run.sequence) {
      throw new Error("Invalid event acknowledgement");
    }
    const retained = run.events.filter((event) => event.sequence > sequence);
    const retainedBytes = retained.reduce(
      (sum, event) => sum + Buffer.byteLength(JSON.stringify(event)),
      0,
    );
    this.bufferedBytes -= run.eventBytes - retainedBytes;
    run.eventBytes = retainedBytes;
    run.events = retained;
  }

  async shutdown(reason: "bridge_shutdown" | "device_revoked" = "bridge_shutdown"): Promise<void> {
    this.closed = true;
    for (const run of this.runs.values()) {
      if (!run.settled) {
        run.reason = reason;
        run.controller.abort();
      }
    }
    await Promise.all([...this.runs.values()].map((run) => run.done));
  }

  private emit(run: HostRun, event: ParsedEvent, terminal = false) {
    if (run.settled) return;
    const normalized = LocalAgentEventSchema.parse({
      ...event,
      payload: redactPayload(event.payload),
      runId: run.scope.runId,
      hostId: this.options.hostId,
      runtimeId: run.scope.runtimeId,
      sequence: run.sequence + 1,
      timestamp: new Date().toISOString(),
    });
    const bytes = Buffer.byteLength(JSON.stringify(normalized));
    if (
      !terminal &&
      (run.events.length >= (this.options.maxBufferedEvents ?? 2000) - 1 ||
        run.eventBytes + bytes > (this.options.maxBufferedBytes ?? 2 * 1024 * 1024) - 1024 ||
        this.bufferedBytes + bytes > 8 * 1024 * 1024 - 1024 * 1024)
    ) {
      throw new BufferedOutputLimit();
    }
    run.sequence++;
    run.eventBytes += bytes;
    this.bufferedBytes += bytes;
    run.events.push(normalized);
    if (terminal) run.settled = true;
    // Delivery failures do not erase output or trigger a replay of the CLI turn.
    try {
      this.options.onEvent?.(structuredClone(normalized));
    } catch {
      /* Bounded history permits redelivery. */
    }
  }

  private requestApproval(run: HostRun, request: NativeApprovalRequest) {
    if (run.pendingApproval || run.settled || run.controller.signal.aborted)
      return Promise.reject(new HostPolicyError("policy_denied"));
    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    this.emit(run, {
      type: "approval.requested",
      payload: { approvalId, action: request.action, summary: request.summary, expiresAt },
    });
    return new Promise<"allow" | "deny">((resolve, reject) => {
      const timer = setTimeout(() => {
        if (run.pendingApproval?.approvalId !== approvalId) return;
        run.pendingApproval = undefined;
        run.reason = "approval_timeout";
        run.controller.abort();
        reject(new Error("Approval expired"));
      }, 5 * 60_000);
      const abort = () => {
        clearTimeout(timer);
        if (run.pendingApproval?.approvalId === approvalId) run.pendingApproval = undefined;
        reject(new Error("Approval cancelled"));
      };
      run.controller.signal.addEventListener("abort", abort, { once: true });
      run.pendingApproval = {
        approvalId,
        resolve: (decision) => {
          clearTimeout(timer);
          run.controller.signal.removeEventListener("abort", abort);
          resolve(decision);
        },
      };
    });
  }

  private async execute(
    command: Extract<LocalAgentHostCommand, { type: "run.start" }>,
    run: HostRun,
  ) {
    let failure: LocalAgentErrorCode | undefined;
    let parser: RuntimeStream | undefined;
    let publishedSession: string | null = null;
    let streamFailure: LocalAgentErrorCode | undefined;
    let cleanupFailed = false;
    let closeClaudeBroker: (() => Promise<void>) | undefined;
    try {
      let cwd: string;
      try {
        const grant = await this.options.resolveGrant(structuredClone(run.scope));
        if (!grant || grant.id !== run.scope.folderGrantId) throw new Error("Grant missing");
        cwd = await validateFolderGrant(grant);
      } catch {
        throw new Error("folder_unavailable");
      }
      if (run.controller.signal.aborted) return;
      const detection = await this.detect(run.scope.runtimeId);
      if (detection.status !== "ready" || !detection.executable) {
        const codes = {
          missing: "cli_missing",
          not_executable: "cli_non_executable",
          timed_out: "startup_timeout",
          incompatible: "cli_incompatible",
          ready: "cli_missing",
        } as const;
        throw new Error(codes[detection.status]);
      }
      const executable = detection.executable;
      const auth = await probeAuthentication(run.scope.runtimeId, executable, this.env);
      if (auth !== "authenticated") throw new Error("authentication_required");
      if (run.controller.signal.aborted) return;
      if (run.scope.runtimeId === "codex") await assertIsolatedCodexConfiguration(cwd);
      if (run.scope.runtimeId === "codex") {
        if (!this.options.codexHome) throw new Error("policy_denied");
        const codexHome = await prepareIsolatedCodexHome(this.options.codexHome, this.env);
        const codexEnv = localAgentEnvironment(this.env, executable.command);
        codexEnv.CODEX_HOME = codexHome;
        this.emit(run, { type: "run.started", payload: {} });
        const result = await runCodexAppServer({
          executable,
          cwd,
          env: codexEnv,
          prompt: command.payload.prompt,
          model: command.payload.model,
          nativeSessionId: command.payload.nativeSessionId,
          signal: run.controller.signal,
          startupMs: this.options.startupMs,
          inactivityMs: this.options.inactivityMs,
          timeoutMs: this.options.timeoutMs,
          onEvent: (event) => this.emit(run, event),
          onSession: (nativeSessionId) => {
            publishedSession = nativeSessionId;
            this.options.onSession?.(structuredClone(run.scope), nativeSessionId);
          },
          onDiagnostic: (line) => {
            try {
              this.options.onDiagnostic?.(run.scope.runId, "stderr", redactLocalAgentText(line));
            } catch {
              /* Diagnostic views are optional. */
            }
          },
          requestApproval: (request) => this.requestApproval(run, request),
        });
        cleanupFailed = result.cleanupFailed === true;
        failure = result.failure;
        return;
      }
      const approvalBroker = await createClaudeApprovalBroker({
        signal: run.controller.signal,
        requestApproval: (request) => this.requestApproval(run, request),
      });
      closeClaudeBroker = approvalBroker.close;
      const invocation = buildInvocation(
        run.scope.runtimeId,
        command.payload,
        detection,
        command.payload.nativeSessionId,
        process.platform,
        approvalBroker.mcpConfigPath,
      );
      if ((await executableFingerprint(executable.files)) !== executable.fingerprint)
        throw new Error("cli_incompatible");
      parser = new RuntimeStream(run.scope.runtimeId, (event) => {
        try {
          this.emit(run, event);
        } catch (error) {
          streamFailure = error instanceof BufferedOutputLimit ? "output_limit" : "protocol_error";
          throw error;
        }
      });
      this.emit(run, { type: "run.started", payload: {} });
      const result = await runHostProcess({
        command: executable.command,
        args: [...executable.prefixArgs, ...invocation.args],
        cwd,
        env: localAgentEnvironment(this.env, executable.command),
        input: invocation.input,
        signal: run.controller.signal,
        startupMs: this.options.startupMs,
        inactivityMs: this.options.inactivityMs,
        timeoutMs: this.options.timeoutMs,
        onLine: (stream, line) => {
          if (stream === "stderr") {
            parser?.diagnostic(line);
            try {
              this.options.onDiagnostic?.(run.scope.runId, stream, redactLocalAgentText(line));
            } catch {
              /* Diagnostic views are optional. */
            }
            return;
          }
          parser?.push(line);
          if (parser?.nativeSessionId && parser.nativeSessionId !== publishedSession) {
            if (
              command.payload.nativeSessionId &&
              command.payload.nativeSessionId !== parser.nativeSessionId
            ) {
              throw new Error("Resumed native session changed");
            }
            publishedSession = parser.nativeSessionId;
            this.options.onSession?.(structuredClone(run.scope), parser.nativeSessionId);
          }
        },
      });
      cleanupFailed = result.cleanupFailed === true;
      if (cleanupFailed) {
        failure = "cancellation_timeout";
        return;
      }
      if (result.failure === "cancelled") return;
      failure =
        result.failure === "startup_timeout"
          ? "startup_timeout"
          : result.failure === "inactivity_timeout"
            ? "inactivity_timeout"
            : result.failure === "output_limit"
              ? "output_limit"
              : result.failure === "consumer"
                ? (streamFailure ?? "protocol_error")
                : result.failure === "timeout"
                  ? "interrupted"
                  : result.failure === "spawn"
                    ? "bridge_error"
                    : parser.sessionMissing
                      ? "session_missing"
                      : result.signal
                        ? "cli_crashed"
                        : result.code !== 0 || parser.failed
                          ? "cli_error"
                          : !parser.completed
                            ? "cli_crashed"
                            : undefined;
    } catch (error) {
      const allowed = [
        "folder_unavailable",
        "cli_missing",
        "cli_non_executable",
        "startup_timeout",
        "cli_incompatible",
        "authentication_required",
        "policy_denied",
        "session_missing",
      ] as const;
      failure =
        error instanceof BufferedOutputLimit
          ? "output_limit"
          : error instanceof HostPolicyError
            ? error.code
            : error instanceof Error && allowed.includes(error.message as (typeof allowed)[number])
              ? (error.message as LocalAgentErrorCode)
              : "bridge_error";
    } finally {
      await closeClaudeBroker?.();
      if (run.controller.signal.aborted && !cleanupFailed)
        this.emit(run, { type: "run.cancelled", payload: { reason: run.reason } }, true);
      else if (failure) this.emit(run, { type: "run.failed", payload: { code: failure } }, true);
      else this.emit(run, { type: "run.completed", payload: {} }, true);
    }
  }
}
