import { createPublicKey, verify } from "node:crypto";
import type {
  Actor,
  LocalAgentClientEnvelope,
  LocalAgentHostEnvelope,
  LocalAgentPresence,
} from "@rakazo/contracts";
import {
  LOCAL_AGENT_PROTOCOL_VERSION,
  LocalAgentHostCommandSchema,
  LocalAgentHostEnvelopeSchema,
  LocalAgentPresenceSchema,
  LocalAgentRuntimeRecordSchema,
  localAgentPairingProofMessage,
} from "@rakazo/contracts";
import type { LocalAgentDevice, Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  runAsSystem,
  withTransactionRetry,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { acceptEnvelope } from "./events.js";
import {
  CREDENTIAL_TTL_MS,
  credential,
  digest,
  LocalAgentError,
  online,
  publicRun,
  requireRecent,
  runtimePermitsDispatch,
  TERMINAL_STATES,
} from "./policy.js";

export type Tx = Prisma.TransactionClient;
export type Device = LocalAgentDevice;
type Start = Extract<LocalAgentClientEnvelope, { type: "run.start" }>;
const ACTIVE = ["queued", "leased", "running", "waiting_input", "waiting_takeover"];

export function strictObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  ) {
    throw new LocalAgentError("invalid_request", 400);
  }
  return value as Record<string, unknown>;
}

export function stringField(value: unknown, max = 256): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  ) {
    throw new LocalAgentError("invalid_request", 400);
  }
  return value;
}

export function pairingProofMessage(
  actor: Pick<Actor, "userId" | "spaceId">,
  publicKey: string,
  timestamp: string,
) {
  return localAgentPairingProofMessage(
    { accountId: actor.userId, workspaceId: actor.spaceId },
    publicKey,
    timestamp,
  );
}

function detailedPublicRun(
  run: Parameters<typeof publicRun>[0] & {
    cancelRequestedAt: Date | null;
    pendingApprovalId: string | null;
    approvalDecision: string | null;
    events: Array<{ envelope: Prisma.JsonValue }>;
  },
) {
  let output = "";
  const approvals = new Map<
    string,
    { id: string; summary: string; expiresAt: string; decision: "allow" | "deny" | null }
  >();
  for (const stored of run.events) {
    const parsed = LocalAgentHostEnvelopeSchema.safeParse(stored.envelope);
    if (!parsed.success || parsed.data.type !== "run.event") continue;
    const event = parsed.data.payload;
    if (event.type === "assistant.delta") output = (output + event.payload.text).slice(-65_536);
    if (event.type === "assistant.completed") output = event.payload.text.slice(-65_536);
    if (event.type === "approval.requested") {
      approvals.set(event.payload.approvalId, {
        id: event.payload.approvalId,
        summary: event.payload.summary,
        expiresAt: event.payload.expiresAt,
        decision: null,
      });
    }
    if (event.type === "approval.resolved") {
      const approval = approvals.get(event.payload.approvalId);
      if (approval) approval.decision = event.payload.decision;
    }
  }
  if (run.pendingApprovalId && run.approvalDecision) {
    const approval = approvals.get(run.pendingApprovalId);
    if (approval && (run.approvalDecision === "allow" || run.approvalDecision === "deny"))
      approval.decision = run.approvalDecision;
  }
  return {
    ...publicRun(run),
    cancellationRequested: run.cancelRequestedAt !== null,
    output,
    approvals: [...approvals.values()],
  };
}

export async function lockDevice(tx: Tx, id: string): Promise<Device> {
  await tx.$queryRaw`SELECT id FROM local_agent_devices WHERE id = ${id} FOR UPDATE`;
  const device = await tx.localAgentDevice.findUnique({ where: { id } });
  if (!device) throw new LocalAgentError("not_found", 404);
  return device;
}

export function owned(device: Device, actor: Actor) {
  if (device.userId !== actor.userId || device.spaceId !== actor.spaceId)
    throw new LocalAgentError("not_found", 404);
}

export function presence(device: Device, now: Date): LocalAgentPresence {
  return LocalAgentPresenceSchema.parse({
    hostId: device.id,
    name: device.name,
    os: device.os,
    appVersion: device.appVersion,
    protocolVersion: device.protocolVersion,
    state: device.revokedAt ? "revoked" : online(device, now) ? "online" : "offline",
    lastSeenAt: (device.lastSeenAt ?? device.createdAt).toISOString(),
    revokedAt: device.revokedAt?.toISOString() ?? null,
    runtimes: device.runtimes,
  });
}

export function createLocalAgentService(deps: {
  prisma: PrismaClient;
  events: Pick<ThreadEvents, "notify">;
  now?: () => Date;
  enabled?: () => boolean;
}) {
  const now = deps.now ?? (() => new Date());
  const transact = <T>(fn: (tx: Tx) => Promise<T>) =>
    withTransactionRetry(() => deps.prisma.$transaction(fn));
  const enabled = () => {
    if (deps.enabled && !deps.enabled()) throw new LocalAgentError("local_agents_disabled", 503);
  };
  const actorDevice = async (tx: Tx, actor: Actor, id: string, allowRevoked = false) => {
    const device = await lockDevice(tx, id);
    owned(device, actor);
    if (!allowRevoked && device.revokedAt) throw new LocalAgentError("device_revoked", 403);
    return device;
  };
  const deviceOperation = async <T>(token: string, fn: (tx: Tx, device: Device) => Promise<T>) =>
    runAsSystem("authenticate local-agent device operation", () =>
      transact(async (tx) => {
        const found = await tx.localAgentDevice.findUnique({
          where: { credentialHash: digest(token) },
        });
        if (!found) throw new LocalAgentError("unauthorized", 401);
        const device = await lockDevice(tx, found.id);
        if (
          device.credentialHash !== digest(token) ||
          device.revokedAt ||
          device.credentialExpiresAt <= now()
        ) {
          throw new LocalAgentError("unauthorized", 401);
        }
        return fn(tx, device);
      }),
    );
  const notify = async (threadId: string) => {
    const thread = await runAsSystem("notify authorized local-agent thread", () =>
      deps.prisma.thread.findUnique({
        where: { id: threadId },
        select: { nextEventSeq: true },
      }),
    );
    if (thread)
      await bestEffort("service notify", deps.events.notify(threadId, thread.nextEventSeq - 1));
  };

  return {
    async pair(actor: Actor, value: unknown) {
      enabled();
      const input = strictObject(value, [
        "publicKey",
        "name",
        "os",
        "appVersion",
        "protocolVersion",
        "timestamp",
        "proof",
      ]);
      // Only an Ed25519 SPKI public key is accepted; private/provider material cannot be stored here.
      const publicKey = stringField(input.publicKey, 256);
      const timestamp = stringField(input.timestamp);
      requireRecent(timestamp, now());
      try {
        const key = createPublicKey({
          key: Buffer.from(publicKey, "base64"),
          format: "der",
          type: "spki",
        });
        if (
          key.asymmetricKeyType !== "ed25519" ||
          key.export({ format: "der", type: "spki" }).toString("base64") !== publicKey
        )
          throw new Error();
        const proof = Buffer.from(stringField(input.proof), "base64");
        if (
          proof.length !== 64 ||
          !verify(null, Buffer.from(pairingProofMessage(actor, publicKey, timestamp)), key, proof)
        )
          throw new Error();
      } catch {
        throw new LocalAgentError("invalid_public_key", 400);
      }
      const metadata = {
        name: LocalAgentPresenceSchema.shape.name.parse(input.name),
        os: LocalAgentPresenceSchema.shape.os.parse(input.os),
        appVersion: LocalAgentPresenceSchema.shape.appVersion.parse(input.appVersion),
        protocolVersion: LocalAgentPresenceSchema.shape.protocolVersion.parse(
          input.protocolVersion,
        ),
      };
      const issued = credential();
      const expiresAt = new Date(now().getTime() + CREDENTIAL_TTL_MS);
      const device = await transact(async (tx) => {
        if (
          !(await tx.spaceMember.findUnique({
            where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
          }))
        ) {
          throw new LocalAgentError("unauthorized", 401);
        }
        const existing = await tx.localAgentDevice.findUnique({ where: { publicKey } });
        if (existing) {
          const current = await actorDevice(tx, actor, existing.id);
          return tx.localAgentDevice.update({
            where: { id: current.id },
            data: {
              ...metadata,
              credentialHash: issued.credentialHash,
              credentialExpiresAt: expiresAt,
            },
          });
        }
        return tx.localAgentDevice.create({
          data: {
            ...metadata,
            publicKey,
            credentialHash: issued.credentialHash,
            credentialExpiresAt: expiresAt,
            spaceId: actor.spaceId,
            userId: actor.userId,
            runtimes: [],
          },
        });
      });
      return {
        device: presence(device, now()),
        credential: issued.token,
        expiresAt: expiresAt.toISOString(),
        nextPresenceSequence: device.presenceSequence + 1,
      };
    },

    async devices(actor: Actor) {
      const devices = await deps.prisma.localAgentDevice.findMany({
        where: { spaceId: actor.spaceId, userId: actor.userId },
        orderBy: { createdAt: "asc" },
      });
      return devices.map((device) => presence(device, now()));
    },

    async rename(actor: Actor, id: string, name: unknown) {
      return transact(async (tx) => {
        await actorDevice(tx, actor, id);
        return presence(
          await tx.localAgentDevice.update({ where: { id }, data: { name: stringField(name) } }),
          now(),
        );
      });
    },

    async rotate(token: string) {
      return deviceOperation(token, async (tx, device) => {
        const issued = credential();
        const expiresAt = new Date(now().getTime() + CREDENTIAL_TTL_MS);
        await tx.localAgentDevice.update({
          where: { id: device.id },
          data: { credentialHash: issued.credentialHash, credentialExpiresAt: expiresAt },
        });
        return { credential: issued.token, expiresAt: expiresAt.toISOString() };
      });
    },

    async revoke(actor: Actor, id: string) {
      await transact(async (tx) => {
        await actorDevice(tx, actor, id, true);
        await tx.localAgentDevice.update({
          where: { id },
          data: { revokedAt: now(), lastSeenAt: null },
        });
        await tx.localAgentRun.updateMany({
          where: { deviceId: id },
          data: { cancelRequestedAt: null },
        });
        // Credentials stop working immediately. The worker interrupts outstanding turns; no replay.
      });
      return { revoked: true };
    },

    async grant(token: string, value: unknown) {
      enabled();
      const input = strictObject(value, ["botId", "fingerprint", "displayName"]);
      const botId = stringField(input.botId);
      const fingerprint = stringField(input.fingerprint);
      if (!/^[a-f0-9]{64}$/.test(fingerprint))
        throw new LocalAgentError("invalid_fingerprint", 400);
      const displayName = stringField(input.displayName);
      if (/[\\/]/.test(displayName)) throw new LocalAgentError("invalid_folder_name", 400);
      return deviceOperation(token, async (tx, device) => {
        const bot = await tx.bot.findFirst({
          where: { id: botId, spaceId: device.spaceId, userId: device.userId, archivedAt: null },
        });
        if (!bot) throw new LocalAgentError("not_found", 404);
        const existing = await tx.localAgentFolderGrant.findUnique({
          where: { deviceId_botId_fingerprint: { deviceId: device.id, botId, fingerprint } },
        });
        if (existing?.revokedAt) throw new LocalAgentError("folder_denied", 403);
        const grant =
          existing ??
          (await tx.localAgentFolderGrant.create({
            data: { deviceId: device.id, botId, fingerprint, displayName },
          }));
        return { id: grant.id, hostId: device.id, botId, displayName: grant.displayName };
      });
    },

    async grants(actor: Actor, id: string) {
      return transact(async (tx) => {
        await actorDevice(tx, actor, id);
        return tx.localAgentFolderGrant.findMany({
          where: { deviceId: id, revokedAt: null },
          select: { id: true, botId: true, displayName: true },
        });
      });
    },

    async revokeGrant(actor: Actor, deviceId: string, id: string) {
      return transact(async (tx) => {
        await actorDevice(tx, actor, deviceId);
        const result = await tx.localAgentFolderGrant.updateMany({
          where: { id, deviceId },
          data: { revokedAt: now() },
        });
        if (!result.count) throw new LocalAgentError("not_found", 404);
        return { revoked: true };
      });
    },

    async start(actor: Actor, input: Start) {
      enabled();
      const scope = input.payload.scope;
      if (scope.accountId !== actor.userId || scope.workspaceId !== actor.spaceId)
        throw new LocalAgentError("not_found", 404);
      const result = await transact(async (tx) => {
        const device = await actorDevice(tx, actor, scope.hostId);
        await tx.$queryRaw`SELECT id FROM threads WHERE id = ${scope.conversationId} FOR UPDATE`;
        const thread = await tx.thread.findFirst({
          where: {
            id: scope.conversationId,
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: scope.botId,
            bot: { archivedAt: null, userId: actor.userId },
          },
        });
        if (!thread) throw new LocalAgentError("not_found", 404);
        const requestHash = digest(JSON.stringify(input.payload));
        const previous = await tx.localAgentRun.findUnique({
          where: { runId: scope.runId },
          include: { run: true },
        });
        if (previous) {
          if (
            previous.run.userId !== actor.userId ||
            previous.run.spaceId !== actor.spaceId ||
            previous.requestHash !== requestHash
          ) {
            throw new LocalAgentError("idempotency_conflict");
          }
          return publicRun(previous);
        }
        requireRecent(input.timestamp, now());
        if (!online(device, now())) throw new LocalAgentError("host_offline", 503);
        const runtime = LocalAgentRuntimeRecordSchema.array()
          .parse(device.runtimes)
          .find((record) => record.runtimeId === scope.runtimeId);
        if (runtime?.availability !== "ready") throw new LocalAgentError("cli_missing", 409);
        if (runtime.authentication !== "authenticated")
          throw new LocalAgentError("authentication_required", 409);
        if (!runtimePermitsDispatch(runtime)) throw new LocalAgentError("policy_denied", 403);
        const grant = await tx.localAgentFolderGrant.findFirst({
          where: {
            id: scope.folderGrantId,
            deviceId: device.id,
            botId: scope.botId,
            revokedAt: null,
          },
        });
        if (!grant) throw new LocalAgentError("folder_denied", 403);
        if (
          await tx.localAgentRun.findFirst({
            where: { run: { threadId: thread.id }, cancelRequestedAt: { not: null } },
          })
        )
          throw new LocalAgentError("conversation_busy");
        if (await tx.run.findFirst({ where: { threadId: thread.id, status: { in: ACTIVE } } }))
          throw new LocalAgentError("conversation_busy");
        let session = await tx.localAgentSession.findUnique({ where: { threadId: thread.id } });
        if (
          session &&
          (session.deviceId !== device.id ||
            session.runtimeId !== scope.runtimeId ||
            session.folderGrantId !== grant.id)
        ) {
          session = await tx.localAgentSession.update({
            where: { id: session.id },
            data: {
              deviceId: device.id,
              runtimeId: scope.runtimeId,
              folderGrantId: grant.id,
              nativeSessionId: null,
              generation: { increment: 1 },
              terminalReason: null,
            },
          });
        }
        session ??= await tx.localAgentSession.create({
          data: {
            threadId: thread.id,
            deviceId: device.id,
            runtimeId: scope.runtimeId,
            folderGrantId: grant.id,
          },
        });
        const task = await tx.task.create({
          data: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: scope.botId,
            threadId: thread.id,
            prompt: input.payload.prompt,
            status: "running",
          },
        });
        // A null worker lease prevents the generic reconciler from replaying a host turn.
        const run = await tx.run.create({
          data: {
            id: scope.runId,
            taskId: task.id,
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: scope.botId,
            threadId: thread.id,
            status: "running",
            trigger: "user",
            modelProvider: "local-agent",
            modelId: input.payload.model,
            modelPinned: true,
            leaseOwner: "local-agent",
          },
        });
        const message = await createThreadMessageInTransaction(tx, {
          threadId: thread.id,
          role: "user",
          botId: scope.botId,
          blocks: [{ kind: "text", text: input.payload.prompt }],
          clientNonce: `local-agent:${run.id}`,
        });
        await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId: thread.id,
          botId: scope.botId,
          runId: run.id,
          type: "thread.message.created",
          payload: { message },
        });
        const local = await tx.localAgentRun.create({
          data: {
            runId: run.id,
            deviceId: device.id,
            folderGrantId: grant.id,
            sessionId: session.id,
            sessionGeneration: session.generation,
            runtimeId: scope.runtimeId,
            requestHash,
            state: "awaiting_host",
          },
        });
        return publicRun(local);
      });
      await notify(scope.conversationId);
      return result;
    },

    async poll(token: string) {
      return deviceOperation(token, async (tx, device) => {
        const commands = [];
        const locals = await tx.localAgentRun.findMany({
          where: {
            deviceId: device.id,
            OR: [{ state: { notIn: TERMINAL_STATES } }, { cancelRequestedAt: { not: null } }],
          },
          include: { run: { include: { task: true } }, session: true, folderGrant: true },
          orderBy: { updatedAt: "asc" },
          take: 32,
        });
        for (const local of locals) {
          const run = local.run;
          const scope = {
            accountId: run.userId,
            workspaceId: run.spaceId,
            botId: run.botId,
            conversationId: run.threadId,
            hostId: device.id,
            runtimeId: local.runtimeId,
            folderGrantId: local.folderGrantId,
            runId: run.id,
          };
          const envelope = {
            protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
            deviceId: device.id,
            runId: run.id,
            sequence: local.commandSequence,
            timestamp: now().toISOString(),
          };
          if (
            local.cancelRequestedAt ||
            run.status === "cancelled" ||
            local.folderGrant.revokedAt ||
            (deps.enabled && !deps.enabled())
          ) {
            if (!local.cancelRequestedAt)
              await tx.localAgentRun.update({
                where: { runId: run.id },
                data: {
                  cancelRequestedAt: now(),
                  cancelReason: "policy_denied",
                  commandSequence: { increment: 1 },
                },
              });
            commands.push(
              LocalAgentHostCommandSchema.parse({
                ...envelope,
                sequence: local.cancelRequestedAt
                  ? local.commandSequence
                  : local.commandSequence + 1,
                type: "run.cancel",
                payload: { scope, reason: local.cancelReason ?? "policy_denied" },
              }),
            );
          } else if (local.pendingApprovalId && local.approvalDecision) {
            commands.push(
              LocalAgentHostCommandSchema.parse({
                ...envelope,
                type: "approval.resolve",
                payload: {
                  scope,
                  approvalId: local.pendingApprovalId,
                  decision: local.approvalDecision,
                  actorId: local.approvalActorId,
                },
              }),
            );
          } else if (local.state === "awaiting_host") {
            enabled();
            if (!online(device, now())) throw new LocalAgentError("host_offline", 503);
            await tx.localAgentRun.update({
              where: { runId: run.id },
              data: { state: "starting", dispatchedAt: now() },
            });
            commands.push(
              LocalAgentHostCommandSchema.parse({
                ...envelope,
                type: "run.start",
                payload: {
                  scope,
                  prompt: run.task.prompt,
                  ...(run.modelId ? { model: run.modelId } : {}),
                  nativeSessionId: local.session.nativeSessionId,
                  policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
                },
              }),
            );
          }
        }
        // Only awaiting_host transitions emit run.start. A lost reply never causes automatic replay.
        return { commands, runs: locals.map(publicRun) };
      });
    },

    async bridgeState(token: string) {
      return deviceOperation(token, async (tx, device) => ({
        device: presence(device, now()),
        nextPresenceSequence: device.presenceSequence + 1,
        runs: (
          await tx.localAgentRun.findMany({
            where: { deviceId: device.id, state: { notIn: TERMINAL_STATES } },
          })
        ).map(publicRun),
      }));
    },

    async receive(token: string, envelope: LocalAgentHostEnvelope) {
      const result = await deviceOperation(token, (tx, device) =>
        acceptEnvelope(tx, device, envelope, now()),
      );
      if (result.threadId) await notify(result.threadId);
      if ("error" in result && result.error) throw new LocalAgentError(result.error, 413);
      return { acceptedSequence: result.acceptedSequence, duplicate: result.duplicate };
    },

    async getRun(actor: Actor, runId: string) {
      const local = await deps.prisma.localAgentRun.findFirst({
        where: { runId, run: { userId: actor.userId, spaceId: actor.spaceId } },
        include: { events: { orderBy: { sequence: "asc" } } },
      });
      if (!local) throw new LocalAgentError("not_found", 404);
      return detailedPublicRun(local);
    },

    async cancel(actor: Actor, runId: string) {
      return transact(async (tx) => {
        const local = await tx.localAgentRun.findFirst({
          where: { runId, run: { userId: actor.userId, spaceId: actor.spaceId } },
        });
        if (!local) throw new LocalAgentError("not_found", 404);
        await actorDevice(tx, actor, local.deviceId, true);
        const current = await tx.localAgentRun.findUniqueOrThrow({ where: { runId } });
        if (TERMINAL_STATES.includes(current.state) || current.cancelRequestedAt)
          return publicRun(current);
        return publicRun(
          await tx.localAgentRun.update({
            where: { runId },
            data: {
              cancelRequestedAt: now(),
              cancelReason: "user",
              commandSequence: { increment: 1 },
            },
          }),
        );
      });
    },

    async decide(actor: Actor, runId: string, approvalId: string, decision: "allow" | "deny") {
      const threadId = await transact(async (tx) => {
        const local = await tx.localAgentRun.findFirst({
          where: { runId, run: { userId: actor.userId, spaceId: actor.spaceId } },
          include: { run: true },
        });
        if (!local) throw new LocalAgentError("not_found", 404);
        const device = await actorDevice(tx, actor, local.deviceId);
        const current = await tx.localAgentRun.findUniqueOrThrow({ where: { runId } });
        if (
          !online(device, now()) ||
          current.state !== "awaiting_approval" ||
          current.pendingApprovalId !== approvalId ||
          !current.approvalExpiresAt ||
          current.approvalExpiresAt <= now() ||
          current.cancelRequestedAt
        )
          throw new LocalAgentError("approval_expired");
        if (current.approvalDecision && current.approvalDecision !== decision)
          throw new LocalAgentError("approval_already_decided");
        if (!current.approvalDecision) {
          await tx.localAgentRun.update({
            where: { runId },
            data: {
              approvalDecision: decision,
              approvalActorId: actor.userId,
              commandSequence: { increment: 1 },
            },
          });
          await appendEventInTransaction(tx, {
            spaceId: actor.spaceId,
            threadId: local.run.threadId,
            botId: local.run.botId,
            runId,
            type: "thread.choice",
            payload: {
              localAgent: {
                approvalId,
                decision,
                actorId: actor.userId,
                decidedAt: now().toISOString(),
              },
            },
          });
        }
        return local.run.threadId;
      });
      await notify(threadId);
      return { approvalId, decision };
    },

    async freshSession(actor: Actor, threadId: string) {
      return transact(async (tx) => {
        const session = await tx.localAgentSession.findFirst({
          where: { threadId, thread: { spaceId: actor.spaceId, userId: actor.userId } },
        });
        if (!session) throw new LocalAgentError("not_found", 404);
        await actorDevice(tx, actor, session.deviceId);
        await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
        if (
          await tx.localAgentRun.findFirst({
            where: { run: { threadId }, cancelRequestedAt: { not: null } },
          })
        )
          throw new LocalAgentError("conversation_busy");
        if (await tx.run.findFirst({ where: { threadId, status: { in: ACTIVE } } }))
          throw new LocalAgentError("conversation_busy");
        await tx.localAgentSession.update({
          where: { id: session.id },
          data: { nativeSessionId: null, generation: { increment: 1 }, terminalReason: null },
        });
        return { reset: true };
      });
    },
  };
}
