import type {
  LocalAgentDevice,
  LocalAgentFolderGrant,
  LocalAgentRun,
  PrismaClient,
  ThreadEvents,
} from "@rakazo/db";
import { appendEventInTransaction, withTransactionRetry } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

const TERMINAL = ["completed", "failed", "cancelled", "interrupted"];
export const LOCAL_AGENT_RECONNECT_GRACE_MS = 120_000;
export const LOCAL_AGENT_STARTUP_TIMEOUT_MS = 30_000;
export const LOCAL_AGENT_CANCEL_TIMEOUT_MS = 30_000;
export const LOCAL_AGENT_INACTIVITY_TIMEOUT_MS = 15 * 60_000;

type Candidate = LocalAgentRun & { device: LocalAgentDevice; folderGrant: LocalAgentFolderGrant };

export function localAgentFailure(local: Candidate, now: Date): string | null {
  if (TERMINAL.includes(local.state)) return null;
  if (local.device.revokedAt) return "device_revoked";
  if (local.folderGrant.revokedAt) return "folder_denied";
  if (local.device.credentialExpiresAt <= now) return "authentication_required";
  if (
    local.cancelRequestedAt &&
    now.getTime() - local.cancelRequestedAt.getTime() >= LOCAL_AGENT_CANCEL_TIMEOUT_MS
  )
    return "cancellation_timeout";
  const lastSeen = local.device.lastSeenAt?.getTime() ?? 0;
  if (now.getTime() - lastSeen >= LOCAL_AGENT_RECONNECT_GRACE_MS) return "host_offline";
  if (
    local.state === "starting" &&
    local.dispatchedAt &&
    now.getTime() - local.dispatchedAt.getTime() >= LOCAL_AGENT_STARTUP_TIMEOUT_MS
  )
    return "startup_timeout";
  if (now.getTime() - local.updatedAt.getTime() >= LOCAL_AGENT_INACTIVITY_TIMEOUT_MS)
    return "inactivity_timeout";
  return null;
}

/** A durable host dispatch never falls through to the generic provider executor. */
export async function continueRunWithLocalDispatch(
  prisma: PrismaClient,
  runId: string,
  fallback: () => Promise<void>,
) {
  const local = await prisma.localAgentRun.findUnique({
    where: { runId },
    select: { runId: true },
  });
  if (!local) await fallback();
}

/** Reconciliation only settles or requests cancellation. It never requeues a mutating host turn. */
export async function reconcileLocalAgentRuns(deps: {
  prisma: PrismaClient;
  events: Pick<ThreadEvents, "notify">;
  now?: () => Date;
  enabled?: () => boolean;
}) {
  const now = (deps.now ?? (() => new Date()))();
  let settled = 0;
  let cursor: string | undefined;
  for (;;) {
    const candidates = await deps.prisma.localAgentRun.findMany({
      where: { state: { notIn: TERMINAL }, ...(cursor ? { runId: { gt: cursor } } : {}) },
      orderBy: { runId: "asc" },
      take: 100,
      select: { runId: true, deviceId: true },
    });
    for (const candidate of candidates) {
      const result = await withTransactionRetry(() =>
        deps.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM local_agent_devices WHERE id = ${candidate.deviceId} FOR UPDATE`;
          const local = await tx.localAgentRun.findUnique({
            where: { runId: candidate.runId },
            include: { device: true, folderGrant: true, run: true },
          });
          if (!local || TERMINAL.includes(local.state)) return null;
          await tx.$queryRaw`SELECT id FROM threads WHERE id = ${local.run.threadId} FOR UPDATE`;
          const base = await tx.run.findUniqueOrThrow({ where: { id: local.runId } });
          const expiredApproval =
            local.state === "awaiting_approval" &&
            local.approvalExpiresAt &&
            local.approvalExpiresAt <= now;
          if (
            !local.cancelRequestedAt &&
            (expiredApproval || base.status === "cancelled" || (deps.enabled && !deps.enabled()))
          ) {
            await tx.localAgentRun.update({
              where: { runId: local.runId },
              data: {
                cancelRequestedAt: now,
                cancelReason: expiredApproval
                  ? "approval_timeout"
                  : base.status === "cancelled"
                    ? "user"
                    : "policy_denied",
                commandSequence: { increment: 1 },
              },
            });
          }
          const reason = localAgentFailure(local, now);
          if (!reason) return null;
          const code = reason === "device_revoked" ? "interrupted" : reason;
          if (
            reason !== "device_revoked" &&
            !local.cancelRequestedAt &&
            !expiredApproval &&
            base.status !== "cancelled" &&
            (!deps.enabled || deps.enabled())
          ) {
            await tx.localAgentRun.update({
              where: { runId: local.runId },
              data: {
                cancelRequestedAt: now,
                cancelReason:
                  reason === "startup_timeout"
                    ? "startup_timeout"
                    : reason === "inactivity_timeout"
                      ? "inactivity_timeout"
                      : "bridge_shutdown",
                commandSequence: { increment: 1 },
              },
            });
          }
          const cancelled = base.status === "cancelled" || !!local.cancelRequestedAt;
          const status = cancelled ? "cancelled" : "failed";
          const state = cancelled ? "cancelled" : local.dispatchedAt ? "interrupted" : "failed";
          await tx.localAgentRun.update({
            where: { runId: local.runId },
            data: {
              state,
              errorCode: code,
              pendingApprovalId: null,
              approvalExpiresAt: null,
              approvalDecision: null,
              approvalActorId: null,
            },
          });
          await tx.run.update({
            where: { id: local.runId },
            data: { status, error: code, completedAt: now, leaseOwner: null, leaseExpiresAt: null },
          });
          await tx.task.update({ where: { id: local.run.taskId }, data: { status } });
          await tx.localAgentSession.updateMany({
            where: { id: local.sessionId, generation: local.sessionGeneration },
            data: { terminalReason: reason },
          });
          const event = await appendEventInTransaction(tx, {
            spaceId: local.run.spaceId,
            botId: local.run.botId,
            threadId: local.run.threadId,
            runId: local.runId,
            type: cancelled ? "run.cancelled" : "run.failed",
            payload: { error: code, localAgent: { state, hostId: local.deviceId, code } },
          });
          return { threadId: local.run.threadId, seq: event.seq };
        }),
      );
      if (result) {
        settled += 1;
        await bestEffort(
          "notify local agent settlement",
          deps.events.notify(result.threadId, result.seq),
        );
      }
    }
    if (candidates.length < 100) return settled;
    cursor = candidates[candidates.length - 1]!.runId;
  }
}

export function startLocalAgentReconciler(
  deps: Parameters<typeof reconcileLocalAgentRuns>[0] & { onError: (error: unknown) => void },
) {
  let stopped = false;
  let active: Promise<unknown> | undefined;
  const tick = () => {
    if (stopped || active) return;
    active = reconcileLocalAgentRuns(deps)
      .catch(deps.onError)
      .finally(() => {
        active = undefined;
      });
  };
  const timer = setInterval(tick, 30_000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await active;
  };
}
