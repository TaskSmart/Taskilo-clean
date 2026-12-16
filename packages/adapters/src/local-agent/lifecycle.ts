import type {
  LocalAgentCancellationReason,
  LocalAgentEvent,
  LocalAgentRunScope,
  LocalAgentRunState,
} from "@rakazo/contracts/local-agent";
import {
  LocalAgentCancellationReasonSchema,
  LocalAgentEventSchema,
  LocalAgentRunScopeSchema,
  LocalAgentRunStateSchema,
} from "@rakazo/contracts/local-agent";
import * as z from "zod";

const terminal = new Set<LocalAgentRunState>(["completed", "failed", "cancelled", "interrupted"]);
const transitions: Record<LocalAgentRunState, readonly LocalAgentRunState[]> = {
  queued: ["awaiting_host", "starting", "failed", "cancelled", "interrupted"],
  awaiting_host: ["starting", "failed", "cancelled", "interrupted"],
  starting: ["running", "failed", "cancelled", "interrupted"],
  running: ["awaiting_approval", "completed", "failed", "cancelled", "interrupted"],
  awaiting_approval: ["running", "failed", "cancelled", "interrupted"],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};
export function isLocalAgentTerminal(state: LocalAgentRunState): boolean {
  return terminal.has(state);
}
export function transitionLocalAgentRun(
  state: LocalAgentRunState,
  next: LocalAgentRunState,
): LocalAgentRunState {
  LocalAgentRunStateSchema.parse(state);
  LocalAgentRunStateSchema.parse(next);
  if (state === next) return state;
  if (!transitions[state].includes(next))
    throw new Error("Invalid local-agent lifecycle transition");
  return next;
}
export const LocalAgentRunSnapshotSchema = z
  .strictObject({
    scope: LocalAgentRunScopeSchema,
    state: LocalAgentRunStateSchema,
    lastSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    pendingApprovalId: z.string().min(1).max(256).nullable(),
    pendingApprovalExpiresAt: z.iso.datetime({ offset: true }).nullable(),
    cancellationReason: LocalAgentCancellationReasonSchema.nullable(),
  })
  .refine(
    (value) =>
      (value.state === "awaiting_approval") === (value.pendingApprovalId !== null) &&
      (value.pendingApprovalId !== null) === (value.pendingApprovalExpiresAt !== null),
    "Approval state mismatch",
  );
export type LocalAgentRunSnapshot = z.infer<typeof LocalAgentRunSnapshotSchema>;
export function createLocalAgentRun(scope: LocalAgentRunScope): LocalAgentRunSnapshot {
  return LocalAgentRunSnapshotSchema.parse({
    scope,
    state: "queued",
    lastSequence: 0,
    pendingApprovalId: null,
    pendingApprovalExpiresAt: null,
    cancellationReason: null,
  });
}
export function requestLocalAgentCancellation(
  snapshot: LocalAgentRunSnapshot,
  reason: LocalAgentCancellationReason,
): LocalAgentRunSnapshot {
  const current = LocalAgentRunSnapshotSchema.parse(snapshot);
  LocalAgentCancellationReasonSchema.parse(reason);
  if (isLocalAgentTerminal(current.state) || current.cancellationReason !== null) return current;
  // Cancellation is a request until the host confirms process-tree termination.
  return { ...current, cancellationReason: reason };
}
export interface LocalAgentEventResult {
  snapshot: LocalAgentRunSnapshot;
  accepted: boolean;
  reason?: "duplicate" | "settled";
}
/** Caller persists snapshot and accepted event atomically. Partial output belongs
 * in the event store; no transition clears it. Gaps require redelivery, never a
 * replay of the possibly mutating CLI turn. Revocation cancels active runs.
 */
export function applyLocalAgentEvent(
  snapshot: LocalAgentRunSnapshot,
  candidate: unknown,
): LocalAgentEventResult {
  const current = LocalAgentRunSnapshotSchema.parse(snapshot);
  const parsed = LocalAgentEventSchema.safeParse(candidate);
  if (!parsed.success) throw new Error("Invalid local-agent event");
  const event: LocalAgentEvent = parsed.data;
  const scope = current.scope;
  if (
    event.runId !== scope.runId ||
    event.hostId !== scope.hostId ||
    event.runtimeId !== scope.runtimeId
  ) {
    throw new Error("Local-agent event scope mismatch");
  }
  if (event.sequence <= current.lastSequence)
    return { snapshot: current, accepted: false, reason: "duplicate" };
  if (isLocalAgentTerminal(current.state))
    return { snapshot: current, accepted: false, reason: "settled" };
  if (event.sequence !== current.lastSequence + 1)
    throw new Error("Local-agent event sequence gap");
  let next = current.state;
  let pendingApprovalId = current.pendingApprovalId;
  let pendingApprovalExpiresAt = current.pendingApprovalExpiresAt;
  switch (event.type) {
    case "run.started":
      if (current.state !== "starting") throw new Error("Invalid local-agent start event");
      next = "running";
      break;
    case "approval.requested":
      if (current.state !== "running") throw new Error("Invalid local-agent approval request");
      next = "awaiting_approval";
      if (
        current.cancellationReason !== null ||
        Date.parse(event.payload.expiresAt) <= Date.parse(event.timestamp)
      ) {
        throw new Error("Expired local-agent approval request");
      }
      pendingApprovalId = event.payload.approvalId;
      pendingApprovalExpiresAt = event.payload.expiresAt;
      break;
    case "approval.resolved":
      if (
        current.state !== "awaiting_approval" ||
        event.payload.approvalId !== pendingApprovalId ||
        current.cancellationReason !== null ||
        pendingApprovalExpiresAt === null ||
        Date.parse(event.timestamp) >= Date.parse(pendingApprovalExpiresAt)
      ) {
        throw new Error("Stale local-agent approval decision");
      }
      // Denial requests termination; only the host can confirm cancellation.
      next = "running";
      pendingApprovalId = null;
      pendingApprovalExpiresAt = null;
      break;
    case "run.completed":
      next = "completed";
      break;
    case "run.failed":
      next = "failed";
      break;
    case "run.cancelled":
      next = "cancelled";
      break;
    case "run.interrupted":
      next = "interrupted";
      break;
    default:
      if (current.state !== "running" && current.state !== "awaiting_approval") {
        throw new Error("Local-agent output before run start");
      }
  }
  next = transitionLocalAgentRun(current.state, next);
  if (isLocalAgentTerminal(next)) {
    pendingApprovalId = null;
    pendingApprovalExpiresAt = null;
  }
  return {
    accepted: true,
    snapshot: {
      ...current,
      state: next,
      pendingApprovalId,
      pendingApprovalExpiresAt,
      cancellationReason:
        event.type === "run.cancelled"
          ? event.payload.reason
          : event.type === "approval.resolved" && event.payload.decision === "deny"
            ? "policy_denied"
            : current.cancellationReason,
      lastSequence: event.sequence,
    },
  };
}
