import { spawn } from "node:child_process";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

export type ProcessFailure =
  | "spawn"
  | "startup_timeout"
  | "inactivity_timeout"
  | "timeout"
  | "output_limit"
  | "cancelled"
  | "consumer";

export interface ProcessResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  failure?: ProcessFailure;
  cleanupFailed?: true;
}

export interface ProcessOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  signal?: AbortSignal;
  startupMs?: number;
  inactivityMs?: number;
  timeoutMs?: number;
  cancellationMs?: number;
  maxOutputBytes?: number;
  maxLineBytes?: number;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
}

/** A separate process group is essential: killing just the CLI leaves tools running. */
export function terminationCommand(pid: number, systemRoot: string) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid process ID");
  if (!path.win32.isAbsolute(systemRoot)) throw new Error("Invalid Windows system directory");
  return {
    command: path.win32.join(systemRoot, "System32", "taskkill.exe"),
    args: ["/PID", String(pid), "/T", "/F"],
  };
}

export function runHostProcess(options: ProcessOptions): Promise<ProcessResult> {
  if (options.signal?.aborted) {
    return Promise.resolve({ code: null, signal: null, failure: "cancelled" });
  }
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    let failure: ProcessFailure | undefined;
    let finished = false;
    let closed = false;
    let code: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let bytes = 0;
    let stopping: Promise<void> | undefined;
    let cleanupFailed = false;
    const pending = { stdout: "", stderr: "" };
    const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    const timers: ReturnType<typeof setTimeout>[] = [];
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let startupTimer: ReturnType<typeof setTimeout> | undefined;
    let totalTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (finished) return;
      finished = true;
      for (const timer of timers) clearTimeout(timer);
      clearTimeout(idleTimer);
      clearTimeout(startupTimer);
      clearTimeout(totalTimer);
      options.signal?.removeEventListener("abort", cancel);
      child?.stdin?.destroy();
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      resolve({
        code,
        signal: exitSignal,
        ...(failure ? { failure } : {}),
        ...(cleanupFailed ? { cleanupFailed: true } : {}),
      });
    };
    const killGroup = (signal: NodeJS.Signals): boolean => {
      if (!child.pid) return true;
      try {
        process.kill(-child.pid, signal);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ESRCH";
      }
    };
    const cleanup = (): Promise<void> => {
      if (stopping) return stopping;
      clearTimeout(startupTimer);
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      stopping = new Promise((done) => {
        if (!child.pid) return done();
        if (process.platform === "win32") {
          try {
            const plan = terminationCommand(child.pid, process.env.SystemRoot ?? "C:\\Windows");
            const killer = spawn(plan.command, plan.args, {
              shell: false,
              windowsHide: true,
              stdio: "ignore",
              env: { SystemRoot: process.env.SystemRoot },
            });
            const timer = setTimeout(() => {
              killer.kill();
              cleanupFailed = true;
              done();
            }, options.cancellationMs ?? 1000);
            killer.once("error", () => {
              cleanupFailed = true;
              clearTimeout(timer);
              done();
            });
            killer.once("close", (exitCode) => {
              if (exitCode !== 0 && !closed) cleanupFailed = true;
              clearTimeout(timer);
              done();
            });
          } catch {
            cleanupFailed = true;
            done();
          }
          return;
        }
        // Escalate even when the parent exits first: descendants may ignore SIGTERM.
        killGroup("SIGTERM");
        const timer = setTimeout(() => {
          // ESRCH at escalation confirms the group is gone even if TERM raced parent exit.
          cleanupFailed = !killGroup("SIGKILL");
          done();
        }, options.cancellationMs ?? 250);
        timers.push(timer);
      });
      return stopping;
    };
    const stop = (reason: ProcessFailure) => {
      failure ??= reason;
      void cleanup().then(finish);
    };
    const cancel = () => stop("cancelled");
    const deliver = (stream: "stdout" | "stderr", line: string) => {
      if (failure || finished) return;
      if (Buffer.byteLength(line) > (options.maxLineBytes ?? 256 * 1024)) {
        stop("output_limit");
        return;
      }
      try {
        options.onLine?.(stream, line);
      } catch {
        stop("consumer");
      }
    };
    const receive = (stream: "stdout" | "stderr", data: Buffer) => {
      if (finished || failure) return;
      bytes += data.length;
      if (bytes > (options.maxOutputBytes ?? 8 * 1024 * 1024)) return stop("output_limit");
      clearTimeout(startupTimer);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => stop("inactivity_timeout"), options.inactivityMs ?? 120_000);
      pending[stream] += decoders[stream].write(data);
      let newline = pending[stream].indexOf("\n");
      while (newline !== -1 && !failure) {
        deliver(stream, pending[stream].slice(0, newline).replace(/\r$/, ""));
        pending[stream] = pending[stream].slice(newline + 1);
        newline = pending[stream].indexOf("\n");
      }
      if (Buffer.byteLength(pending[stream]) > (options.maxLineBytes ?? 256 * 1024)) {
        stop("output_limit");
      }
    };

    try {
      child = spawn(options.command, [...options.args], {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      failure = "spawn";
      return finish();
    }
    child.stdout?.on("data", (chunk: Buffer) => receive("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => receive("stderr", chunk));
    child.stdin?.on("error", () => {
      // EPIPE can be a normal early exit. Close/timeout still owns settlement.
    });
    child.once("error", () => stop("spawn"));
    child.once("exit", (value, signal) => {
      code = value;
      exitSignal = signal;
      // A descendant may hold the pipes open after its parent exits.
      if (!closed)
        void cleanup().then(() => {
          if (closed || failure) finish();
        });
    });
    child.once("close", (value, signal) => {
      closed = true;
      code = value;
      exitSignal = signal;
      for (const stream of ["stdout", "stderr"] as const) {
        pending[stream] += decoders[stream].end();
        if (pending[stream]) deliver(stream, pending[stream]);
      }
      void cleanup().then(finish);
    });
    startupTimer = setTimeout(() => stop("startup_timeout"), options.startupMs ?? 30_000);
    totalTimer = setTimeout(() => stop("timeout"), options.timeoutMs ?? 30 * 60_000);
    options.signal?.addEventListener("abort", cancel, { once: true });
    if (options.signal?.aborted) cancel();
    child.stdin?.end(options.input ?? "", "utf8");
  });
}

/** Never forward a shell's API keys, NODE_OPTIONS, preload hooks, or provider overrides. */
export function localAgentEnvironment(source: NodeJS.ProcessEnv, executable: string) {
  const result: Record<string, string> = {};
  for (const name of [
    "HOME",
    "USERPROFILE",
    "SystemRoot",
    "SystemDrive",
    "APPDATA",
    "LOCALAPPDATA",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
  ]) {
    if (source[name]) result[name] = source[name];
  }
  // Tools never inherit an untrusted shell PATH. Node/npm shims resolve to absolute paths.
  result.PATH =
    process.platform === "win32"
      ? [path.dirname(executable), path.join(source.SystemRoot ?? "C:\\Windows", "System32")].join(
          ";",
        )
      : [path.dirname(executable), "/usr/bin", "/bin"].join(":");
  return result;
}
