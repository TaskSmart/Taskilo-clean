import { spawn } from "node:child_process";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { LocalAgentErrorCode } from "@rakazo/contracts/local-agent";
import { bestEffort } from "@rakazo/logging";
import type { Executable } from "./discovery.js";
import type { ParsedEvent } from "./streams.js";

type JsonRecord = Record<string, unknown>;

export interface NativeApprovalRequest {
  action:
    | "outside_folder"
    | "destructive_file"
    | "shell"
    | "privilege"
    | "credentials"
    | "external_communication";
  summary: string;
}

export interface CodexAppServerOptions {
  executable: Executable;
  cwd: string;
  env: NodeJS.ProcessEnv;
  prompt: string;
  model?: string;
  nativeSessionId: string | null;
  signal: AbortSignal;
  startupMs?: number;
  inactivityMs?: number;
  timeoutMs?: number;
  onEvent(event: ParsedEvent): void;
  onSession(sessionId: string): void;
  onDiagnostic(line: string): void;
  requestApproval(request: NativeApprovalRequest): Promise<"allow" | "deny">;
}

export interface CodexAppServerResult {
  failure?: LocalAgentErrorCode;
  cleanupFailed?: true;
}

function record(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as JsonRecord;
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function relativeGrantPath(cwd: string, value: unknown): string | null {
  const candidate = string(value);
  if (!candidate) return null;
  const relative = path.relative(cwd, candidate).replaceAll(path.sep, "/");
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative.split("/").some((part) => !part || part === "." || part === "..")
  )
    return null;
  return relative;
}

function approvalSummary(method: string, params: JsonRecord): NativeApprovalRequest {
  const reason = string(params.reason).trim();
  if (method === "item/fileChange/requestApproval") {
    return {
      action: params.grantRoot ? "outside_folder" : "destructive_file",
      summary: (reason || "Apply the proposed file changes").slice(0, 256),
    };
  }
  const additional = record(params.additionalPermissions);
  const network = record(additional.network);
  const command = string(params.command).trim();
  const isNetwork = network.enabled === true || /\bnetwork|\binternet|\bhost\b/i.test(reason);
  return {
    action: isNetwork ? "external_communication" : "shell",
    summary: (reason || command || "Run the proposed shell command").slice(0, 256),
  };
}

function terminalFailure(status: unknown, error?: unknown): LocalAgentErrorCode | undefined {
  if (status === "completed") return undefined;
  if (/session.*(?:not found|missing)|no.*session|thread.*not found/i.test(JSON.stringify(error)))
    return "session_missing";
  if (status === "interrupted") return "interrupted";
  return "cli_error";
}

/**
 * Runs Codex through its documented newline-delimited app-server protocol.
 * Server-initiated approval requests are never answered until Taskilo returns a
 * user decision. The host remains workspace-sandboxed even after approval.
 */
export function runCodexAppServer(options: CodexAppServerOptions): Promise<CodexAppServerResult> {
  if (options.signal.aborted) return Promise.resolve({ failure: "interrupted" });
  return new Promise((resolve) => {
    const args = [
      ...options.executable.prefixArgs,
      "app-server",
      "--stdio",
      "--strict-config",
      "--disable",
      "hooks",
      "--disable",
      "plugins",
      "--disable",
      "apps",
      "--disable",
      "multi_agent",
      "--disable",
      "multi_agent_v2",
    ];
    const child = spawn(options.executable.command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
    let settled = false;
    let stopping = false;
    let cleanupFailed = false;
    let failure: LocalAgentErrorCode | undefined;
    let nextId = 1;
    let turnId: string | null = null;
    let stdout = "";
    let stderr = "";
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");
    let outputBytes = 0;
    let awaitingApproval = false;
    const pending = new Map<
      number,
      { resolve(value: JsonRecord): void; reject(error: Error): void }
    >();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let startupTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let totalTimer: ReturnType<typeof setTimeout> | undefined;

    const clearTimers = () => {
      clearTimeout(startupTimer);
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
    const rejectPending = (message: string) => {
      for (const request of pending.values()) request.reject(new Error(message));
      pending.clear();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      options.signal.removeEventListener("abort", cancel);
      rejectPending("Codex app-server stopped");
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({
        ...(failure ? { failure } : {}),
        ...(cleanupFailed ? { cleanupFailed: true } : {}),
      });
    };
    const killGroup = (signal: NodeJS.Signals) => {
      if (!child.pid) return true;
      try {
        if (process.platform === "win32") child.kill(signal);
        else process.kill(-child.pid, signal);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ESRCH";
      }
    };
    const stop = (code: LocalAgentErrorCode) => {
      if (stopping || settled) return;
      stopping = true;
      failure ??= code;
      clearTimers();
      killGroup("SIGTERM");
      const timer = setTimeout(() => {
        cleanupFailed = !killGroup("SIGKILL");
        finish();
      }, 1000);
      timers.add(timer);
    };
    const complete = () => {
      if (stopping || settled) return;
      stopping = true;
      clearTimers();
      killGroup("SIGTERM");
      const timer = setTimeout(() => {
        cleanupFailed = !killGroup("SIGKILL");
        finish();
      }, 1000);
      timers.add(timer);
    };
    const cancel = () => {
      if (turnId) {
        void bestEffort(
          "codex app server rpc",
          rpc("turn/interrupt", { threadId: currentThreadId, turnId }),
        );
      }
      stop("interrupted");
    };
    const resetIdle = () => {
      clearTimeout(idleTimer);
      if (!awaitingApproval)
        idleTimer = setTimeout(() => stop("inactivity_timeout"), options.inactivityMs ?? 120_000);
    };
    const send = (value: unknown) => {
      if (settled || !child.stdin?.writable) throw new Error("Codex app-server is unavailable");
      const line = `${JSON.stringify(value)}\n`;
      if (Buffer.byteLength(line) > 262_144) throw new Error("Codex app-server frame is too large");
      child.stdin.write(line, "utf8");
    };
    const rpc = (method: string, params: unknown) => {
      const id = nextId++;
      return new Promise<JsonRecord>((rpcResolve, rpcReject) => {
        pending.set(id, { resolve: rpcResolve, reject: rpcReject });
        try {
          send({ id, method, params });
        } catch (error) {
          pending.delete(id);
          rpcReject(error instanceof Error ? error : new Error("Codex app-server request failed"));
        }
      });
    };
    let currentThreadId = "";

    const mapItem = (itemValue: unknown, completed: boolean) => {
      const item = record(itemValue);
      const id = string(item.id) || "tool";
      const type = string(item.type);
      if (type === "agentMessage" && completed) {
        options.onEvent({
          type: "assistant.completed",
          payload: { messageId: id, text: string(item.text) },
        });
        return;
      }
      if (type === "commandExecution") {
        if (!completed) {
          options.onEvent({
            type: "tool.started",
            payload: { toolCallId: id, name: "shell", title: "Shell command" },
          });
        } else {
          options.onEvent({
            type: "tool.completed",
            payload: {
              toolCallId: id,
              outcome:
                item.status === "declined"
                  ? "denied"
                  : item.status === "completed" &&
                      (item.exitCode === null || item.exitCode === undefined || item.exitCode === 0)
                    ? "succeeded"
                    : "failed",
              text: string(item.aggregatedOutput),
            },
          });
        }
        return;
      }
      if (type === "fileChange") {
        if (!completed) {
          options.onEvent({
            type: "tool.started",
            payload: { toolCallId: id, name: "file_change", title: "File changes" },
          });
          return;
        }
        const status = string(item.status);
        options.onEvent({
          type: "tool.completed",
          payload: {
            toolCallId: id,
            outcome:
              status === "declined" ? "denied" : status === "completed" ? "succeeded" : "failed",
            text: "",
          },
        });
        if (status === "completed" && Array.isArray(item.changes)) {
          for (const value of item.changes.slice(0, 100)) {
            const change = record(value);
            const relative = relativeGrantPath(options.cwd, change.path);
            if (!relative) continue;
            options.onEvent({
              type: "file.changed",
              payload: {
                path: relative,
                change:
                  change.kind === "add"
                    ? "created"
                    : change.kind === "delete"
                      ? "deleted"
                      : "modified",
              },
            });
          }
        }
      }
    };

    const notification = (method: string, paramsValue: unknown) => {
      const params = record(paramsValue);
      resetIdle();
      if (method === "item/agentMessage/delta") {
        options.onEvent({
          type: "assistant.delta",
          payload: { messageId: string(params.itemId) || "message", text: string(params.delta) },
        });
      } else if (method === "item/commandExecution/outputDelta") {
        options.onEvent({
          type: "tool.progress",
          payload: { toolCallId: string(params.itemId) || "tool", text: string(params.delta) },
        });
      } else if (method === "item/started") mapItem(params.item, false);
      else if (method === "item/completed") mapItem(params.item, true);
      else if (method === "turn/plan/updated" && Array.isArray(params.plan)) {
        options.onEvent({
          type: "plan.updated",
          payload: {
            steps: params.plan.slice(0, 100).map((value) => {
              const step = record(value);
              return {
                text: string(step.step).slice(0, 65_536) || "Step",
                status:
                  step.status === "completed"
                    ? ("completed" as const)
                    : step.status === "inProgress"
                      ? ("in_progress" as const)
                      : ("pending" as const),
              };
            }),
          },
        });
      } else if (method === "turn/completed") {
        const turn = record(params.turn);
        failure = terminalFailure(turn.status, turn.error);
        if (!failure) complete();
        else stop(failure);
      }
    };

    const serverRequest = async (id: string | number, method: string, params: JsonRecord) => {
      if (
        method !== "item/commandExecution/requestApproval" &&
        method !== "item/fileChange/requestApproval"
      ) {
        send({ id, result: { decision: "decline" } });
        return;
      }
      awaitingApproval = true;
      clearTimeout(idleTimer);
      try {
        const decision = await options.requestApproval(approvalSummary(method, params));
        send({ id, result: { decision: decision === "allow" ? "accept" : "decline" } });
      } catch {
        send({ id, result: { decision: "decline" } });
      } finally {
        awaitingApproval = false;
        resetIdle();
      }
    };

    const line = (value: string, stream: "stdout" | "stderr") => {
      if (!value) return;
      if (stream === "stderr") {
        options.onDiagnostic(value);
        return;
      }
      resetIdle();
      let message: JsonRecord;
      try {
        message = record(JSON.parse(value));
      } catch {
        stop("protocol_error");
        return;
      }
      if ((typeof message.id === "number" || typeof message.id === "string") && message.method) {
        void serverRequest(message.id, string(message.method), record(message.params));
        return;
      }
      if (typeof message.id === "number" && !message.method) {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(new Error("Codex app-server request failed"));
        else request.resolve(record(message.result));
        return;
      }
      if (message.method) {
        try {
          notification(string(message.method), message.params);
        } catch {
          stop("output_limit");
        }
      }
    };

    const receive = (chunk: Buffer, stream: "stdout" | "stderr") => {
      outputBytes += chunk.length;
      if (outputBytes > 8 * 1024 * 1024) return stop("output_limit");
      if (stream === "stdout") stdout += stdoutDecoder.write(chunk);
      else stderr += stderrDecoder.write(chunk);
      let source = stream === "stdout" ? stdout : stderr;
      let newline = source.indexOf("\n");
      while (newline !== -1) {
        const value = source.slice(0, newline).replace(/\r$/, "");
        source = source.slice(newline + 1);
        if (Buffer.byteLength(value) > 262_144) return stop("output_limit");
        line(value, stream);
        newline = source.indexOf("\n");
      }
      if (Buffer.byteLength(source) > 262_144) return stop("output_limit");
      if (stream === "stdout") stdout = source;
      else stderr = source;
    };

    child.stdout?.on("data", (chunk: Buffer) => receive(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => receive(chunk, "stderr"));
    child.stdin?.on("error", () => undefined);
    child.once("error", () => stop("bridge_error"));
    child.once("close", (code, signal) => {
      stdout += stdoutDecoder.end();
      stderr += stderrDecoder.end();
      if (stdout.trim()) line(stdout.replace(/\r?\n$/, ""), "stdout");
      if (stderr.trim()) line(stderr.replace(/\r?\n$/, ""), "stderr");
      if (!settled && !stopping) {
        failure ??= signal ? "cli_crashed" : code === 0 ? "protocol_error" : "cli_error";
      }
      finish();
    });
    options.signal.addEventListener("abort", cancel, { once: true });
    startupTimer = setTimeout(() => stop("startup_timeout"), options.startupMs ?? 30_000);
    totalTimer = setTimeout(() => stop("interrupted"), options.timeoutMs ?? 30 * 60_000);
    resetIdle();

    void (async () => {
      try {
        await rpc("initialize", {
          clientInfo: { name: "taskilo", title: "Taskilo", version: "0.2.0" },
          capabilities: { experimentalApi: true },
        });
        clearTimeout(startupTimer);
        send({ method: "initialized", params: {} });
        const config = {
          web_search: "disabled",
          sandbox_workspace_write: { network_access: false },
          shell_environment_policy: { inherit: "none", set: {} },
          features: {
            hooks: false,
            plugins: false,
            apps: false,
            multi_agent: false,
            multi_agent_v2: false,
          },
        };
        const threadResponse = options.nativeSessionId
          ? await rpc("thread/resume", {
              threadId: options.nativeSessionId,
              cwd: options.cwd,
              model: options.model ?? null,
              approvalPolicy: "on-request",
              approvalsReviewer: "user",
              sandbox: "workspace-write",
              runtimeWorkspaceRoots: [options.cwd],
              config,
              excludeTurns: true,
            })
          : await rpc("thread/start", {
              cwd: options.cwd,
              model: options.model ?? null,
              approvalPolicy: "on-request",
              approvalsReviewer: "user",
              sandbox: "workspace-write",
              runtimeWorkspaceRoots: [options.cwd],
              config,
              ephemeral: false,
            });
        const thread = record(threadResponse.thread);
        currentThreadId = string(thread.id);
        if (!currentThreadId) throw new Error("Missing Codex thread ID");
        if (options.nativeSessionId && options.nativeSessionId !== currentThreadId)
          throw new Error("Resumed Codex thread changed");
        options.onSession(currentThreadId);
        const turn = record(
          (
            await rpc("turn/start", {
              threadId: currentThreadId,
              input: [{ type: "text", text: options.prompt, text_elements: [] }],
              approvalPolicy: "on-request",
              approvalsReviewer: "user",
              sandboxPolicy: {
                type: "workspaceWrite",
                writableRoots: [options.cwd],
                networkAccess: false,
                excludeTmpdirEnvVar: false,
                excludeSlashTmp: false,
              },
            })
          ).turn,
        );
        turnId = string(turn.id) || null;
        if (!turnId) throw new Error("Missing Codex turn ID");
      } catch (error) {
        if (options.signal.aborted) return;
        const message = error instanceof Error ? error.message : "";
        stop(/thread|session/i.test(message) ? "session_missing" : "protocol_error");
      }
    })();
  });
}
