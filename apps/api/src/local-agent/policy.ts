import { createHash, randomBytes } from "node:crypto";
import type {
  LocalAgentEvent,
  LocalAgentRunState,
  LocalAgentRuntimeRecord,
} from "@rakazo/contracts";
import { LOCAL_AGENT_OFFLINE_TIMEOUT_MS } from "@rakazo/contracts";

export const MAX_RUN_EVENTS = 10_000;
export const MAX_RUN_BYTES = 8 * 1024 * 1024;
export const CREDENTIAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TERMINAL_STATES = ["completed", "failed", "cancelled", "interrupted"];

export class LocalAgentError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 503 = 409,
  ) {
    super(code);
    this.name = "LocalAgentError";
  }
}

export function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function credential() {
  const token = randomBytes(32).toString("base64url");
  return { token, credentialHash: digest(token) };
}

export function online(
  device: { lastSeenAt: Date | null; revokedAt: Date | null; credentialExpiresAt?: Date },
  now: Date,
): boolean {
  return (
    !device.revokedAt &&
    (!device.credentialExpiresAt || device.credentialExpiresAt > now) &&
    !!device.lastSeenAt &&
    now.getTime() - device.lastSeenAt.getTime() < LOCAL_AGENT_OFFLINE_TIMEOUT_MS
  );
}

export function requireRecent(timestamp: string, now: Date) {
  const delta = now.getTime() - Date.parse(timestamp);
  if (!Number.isFinite(delta) || delta > 5 * 60_000 || delta < -60_000) {
    throw new LocalAgentError("stale_message", 400);
  }
}

/**
 * Restricted adapters are safe to dispatch without an approval channel only while they expose no
 * mutating capability. Any runtime that can change files must also support Taskilo approvals.
 */
export function runtimePermitsDispatch(runtime: LocalAgentRuntimeRecord): boolean {
  return (
    runtime.capabilities.cancellation &&
    (!runtime.capabilities.fileChanges || runtime.capabilities.approvals)
  );
}

export function nextState(current: string, event: LocalAgentEvent): LocalAgentRunState {
  if (TERMINAL_STATES.includes(current)) throw new LocalAgentError("run_settled");
  const terminal = {
    "run.completed": "completed",
    "run.failed": "failed",
    "run.cancelled": "cancelled",
    "run.interrupted": "interrupted",
  } as const;
  if (event.type in terminal) {
    if (event.type === "run.completed" && current !== "running")
      throw new LocalAgentError("invalid_transition");
    return terminal[event.type as keyof typeof terminal];
  }
  if (event.type === "run.started" && current === "starting") return "running";
  if (event.type === "approval.requested" && current === "running") return "awaiting_approval";
  if (event.type === "approval.resolved" && current === "awaiting_approval") return "running";
  if (
    ["run.started", "approval.requested", "approval.resolved"].includes(event.type) ||
    current !== "running"
  ) {
    throw new LocalAgentError("invalid_transition");
  }
  return "running";
}

/** Native session identifiers and credentials are deliberately absent from client DTOs. */
export function publicRun(run: {
  runId: string;
  state: string;
  lastEventSequence: number;
  deviceId: string;
  runtimeId: string;
  folderGrantId: string;
  errorCode: string | null;
}) {
  return {
    runId: run.runId,
    state: run.state,
    lastEventSequence: run.lastEventSequence,
    hostId: run.deviceId,
    runtimeId: run.runtimeId,
    folderGrantId: run.folderGrantId,
    error: run.errorCode,
  };
}
