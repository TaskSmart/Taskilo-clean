import type { LocalAgentHostEnvelope, ProductEventType } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import { appendEventInTransaction, createThreadMessageInTransaction } from "@rakazo/db";
import {
  digest,
  LocalAgentError,
  MAX_RUN_BYTES,
  MAX_RUN_EVENTS,
  nextState,
  requireRecent,
  TERMINAL_STATES,
} from "./policy.js";
import type { Device, Tx } from "./service.js";

/** Called under the device row lock. Event, output, session and acknowledgement commit together. */
export async function acceptEnvelope(
  tx: Tx,
  device: Device,
  frame: LocalAgentHostEnvelope,
  now: Date,
) {
  if (frame.deviceId !== device.id) throw new LocalAgentError("scope_mismatch", 403);
  if (frame.type === "host.heartbeat") {
    requireRecent(frame.timestamp, now);
    if (frame.sequence <= device.presenceSequence || frame.sequence > 2_147_483_647)
      throw new LocalAgentError("replayed_heartbeat");
    if (frame.payload.state !== "online" || frame.payload.revokedAt)
      throw new LocalAgentError("invalid_presence", 400);
    await tx.localAgentDevice.update({
      where: { id: device.id },
      data: {
        presenceSequence: frame.sequence,
        lastSeenAt: now,
        appVersion: frame.payload.appVersion,
        runtimes: frame.payload.runtimes,
      },
    });
    return { acceptedSequence: frame.sequence, duplicate: false, threadId: null };
  }
  const local = await tx.localAgentRun.findUnique({
    where: { runId: frame.runId },
    include: { run: true, session: true, folderGrant: true },
  });
  if (
    !local ||
    local.deviceId !== device.id ||
    local.run.spaceId !== device.spaceId ||
    local.run.userId !== device.userId
  ) {
    throw new LocalAgentError("not_found", 404);
  }
  const serialized = JSON.stringify(frame);
  const hash = digest(serialized);
  if (frame.sequence <= local.lastEventSequence) {
    const previous = await tx.localAgentRunEvent.findUnique({
      where: { runId_sequence: { runId: frame.runId, sequence: frame.sequence } },
    });
    if (previous?.digest !== hash) throw new LocalAgentError("sequence_conflict");
    return {
      acceptedSequence: local.lastEventSequence,
      duplicate: true,
      threadId: local.run.threadId,
    };
  }
  if (frame.sequence !== local.lastEventSequence + 1) throw new LocalAgentError("sequence_gap");
  if (
    TERMINAL_STATES.includes(local.state) &&
    local.cancelRequestedAt &&
    frame.payload.type === "run.cancelled"
  ) {
    requireRecent(frame.timestamp, now);
    if (frame.payload.runtimeId !== local.runtimeId)
      throw new LocalAgentError("scope_mismatch", 403);
    // Persist stop acknowledgements after reconciliation without changing its terminal outcome.
    await tx.localAgentRunEvent.create({
      data: {
        runId: frame.runId,
        sequence: frame.sequence,
        digest: hash,
        envelope: frame as Prisma.InputJsonValue,
      },
    });
    await tx.localAgentRun.update({
      where: { runId: frame.runId },
      data: { cancelRequestedAt: null, lastEventSequence: frame.sequence },
    });
    return { acceptedSequence: frame.sequence, duplicate: false, threadId: local.run.threadId };
  }
  if (TERMINAL_STATES.includes(local.state)) throw new LocalAgentError("run_settled");
  if (!local.dispatchedAt || local.session.generation !== local.sessionGeneration)
    throw new LocalAgentError("stale_session");
  requireRecent(frame.timestamp, now);
  if (Date.parse(frame.timestamp) < local.dispatchedAt.getTime() - 60_000)
    throw new LocalAgentError("stale_message", 400);
  const bytes = Buffer.byteLength(serialized);
  const run = local.run;
  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${run.threadId} FOR UPDATE`;
  const baseRun = await tx.run.findUniqueOrThrow({ where: { id: run.id } });
  if (
    ["completed", "failed", "cancelled"].includes(baseRun.status) &&
    !(baseRun.status === "cancelled" && frame.payload.type === "run.cancelled")
  ) {
    throw new LocalAgentError("run_settled");
  }
  if (
    (local.cancelRequestedAt || local.folderGrant.revokedAt) &&
    !["run.cancelled", "run.failed", "run.interrupted"].includes(frame.payload.type)
  ) {
    throw new LocalAgentError("cancellation_pending");
  }
  if (frame.sequence > MAX_RUN_EVENTS || local.eventBytes + bytes > MAX_RUN_BYTES) {
    // Commit failure without accepting the oversized frame. The cursor still acknowledges only
    // durable input, and the host cannot keep an unfinishable run alive by exceeding its budget.
    await tx.localAgentRun.update({
      where: { runId: run.id },
      data: {
        state: "failed",
        errorCode: "output_limit",
        cancelRequestedAt: now,
        cancelReason: "policy_denied",
        commandSequence: { increment: 1 },
        pendingApprovalId: null,
        approvalExpiresAt: null,
        approvalDecision: null,
        approvalActorId: null,
      },
    });
    await tx.run.update({
      where: { id: run.id },
      data: {
        status: "failed",
        error: "output_limit",
        completedAt: now,
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    });
    await tx.task.update({ where: { id: run.taskId }, data: { status: "failed" } });
    await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: run.threadId,
      botId: run.botId,
      runId: run.id,
      type: "run.failed",
      payload: { error: "output_limit" },
    });
    return {
      acceptedSequence: local.lastEventSequence,
      duplicate: false,
      threadId: run.threadId,
      error: "output_limit",
    };
  }
  if (frame.nativeSessionId) {
    if (local.session.nativeSessionId && local.session.nativeSessionId !== frame.nativeSessionId)
      throw new LocalAgentError("session_conflict");
    await tx.localAgentSession.update({
      where: { id: local.sessionId },
      data: { nativeSessionId: frame.nativeSessionId },
    });
  }
  {
    const event = frame.payload;
    if (event.runtimeId !== local.runtimeId) throw new LocalAgentError("scope_mismatch", 403);
    const state = nextState(local.state, event);
    const patch: Prisma.LocalAgentRunUpdateInput = { state };
    if (event.type === "approval.requested") {
      const reused = await tx.localAgentRunEvent.findFirst({
        where: {
          runId: run.id,
          AND: [
            { envelope: { path: ["payload", "type"], equals: "approval.requested" } },
            {
              envelope: {
                path: ["payload", "payload", "approvalId"],
                equals: event.payload.approvalId,
              },
            },
          ],
        },
      });
      if (reused) throw new LocalAgentError("approval_id_reused");
      const expiresAt = new Date(event.payload.expiresAt);
      if (expiresAt <= now || expiresAt.getTime() > now.getTime() + 10 * 60_000)
        throw new LocalAgentError("invalid_approval_expiry", 400);
      patch.pendingApprovalId = event.payload.approvalId;
      patch.approvalExpiresAt = expiresAt;
      patch.approvalDecision = null;
      patch.approvalActorId = null;
    }
    if (event.type === "approval.resolved") {
      if (
        event.payload.approvalId !== local.pendingApprovalId ||
        event.payload.decision !== local.approvalDecision ||
        event.payload.actorId !== local.approvalActorId ||
        !local.approvalExpiresAt ||
        local.approvalExpiresAt <= now
      ) {
        throw new LocalAgentError("approval_expired", 403);
      }
      patch.pendingApprovalId = null;
      patch.approvalExpiresAt = null;
      patch.approvalDecision = null;
      patch.approvalActorId = null;
      // A denied action cannot be resumed through a weaker policy.
    }
    const error =
      event.type === "run.failed" || event.type === "run.interrupted" ? event.payload.code : null;
    if (error) patch.errorCode = error;
    await tx.localAgentRun.update({ where: { runId: run.id }, data: patch });
    const terminal = TERMINAL_STATES.includes(state);
    const status =
      state === "interrupted"
        ? "failed"
        : terminal
          ? state
          : state === "awaiting_approval"
            ? "waiting_input"
            : "running";
    await tx.run.update({
      where: { id: run.id },
      data: {
        status,
        ...(event.type === "run.started" ? { startedAt: now } : {}),
        ...(terminal ? { completedAt: now, error, leaseOwner: null, leaseExpiresAt: null } : {}),
      },
    });
    if (terminal) {
      await tx.task.update({ where: { id: run.taskId }, data: { status } });
      await tx.localAgentRun.update({
        where: { runId: run.id },
        data: {
          pendingApprovalId: null,
          approvalExpiresAt: null,
          approvalDecision: null,
          approvalActorId: null,
          cancelRequestedAt: null,
        },
      });
      await tx.localAgentSession.update({
        where: { id: local.sessionId },
        data: {
          terminalReason: error ?? state,
          ...(error === "session_missing"
            ? { nativeSessionId: null, generation: { increment: 1 } }
            : {}),
        },
      });
    }
    let type: ProductEventType = "thread.progress";
    let payload: Record<string, unknown> = { localAgent: event };
    if (event.type === "assistant.delta") payload.delta = event.payload.text;
    if (event.type === "assistant.completed") {
      const message = await createThreadMessageInTransaction(tx, {
        threadId: run.threadId,
        role: "bot",
        botId: run.botId,
        runId: run.id,
        clientNonce: `local-agent:${run.id}:${event.payload.messageId}`,
        blocks: [{ kind: "text", text: event.payload.text }],
      });
      type = "thread.message.created";
      payload = { message };
    }
    if (event.type === "run.started") type = "run.started";
    if (terminal) {
      type =
        state === "completed"
          ? "run.completed"
          : state === "cancelled"
            ? "run.cancelled"
            : "run.failed";
      payload = { localAgent: event, error };
    }
    if (event.type === "tool.started") {
      payload.text = event.payload.title;
      payload.activity = true;
    }
    if (event.type === "tool.progress") {
      payload.text = event.payload.text;
      payload.activity = true;
    }
    await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: run.threadId,
      botId: run.botId,
      runId: run.id,
      type,
      payload,
    });
  }
  await tx.localAgentRunEvent.create({
    data: {
      runId: frame.runId,
      sequence: frame.sequence,
      digest: hash,
      envelope: frame as Prisma.InputJsonValue,
    },
  });
  await tx.localAgentRun.update({
    where: { runId: frame.runId },
    data: { lastEventSequence: frame.sequence, eventBytes: { increment: bytes } },
  });
  return { acceptedSequence: frame.sequence, duplicate: false, threadId: run.threadId };
}
