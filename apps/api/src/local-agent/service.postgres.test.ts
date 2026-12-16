import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { reconcileLocalAgentRuns } from "@rakazo/adapters/local-agent-dispatch";
import type { Actor, LocalAgentEvent, LocalAgentRuntimeRecord } from "@rakazo/contracts";
import { LocalAgentClientEnvelopeSchema, LocalAgentHostEnvelopeSchema } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, aroundEach, beforeAll, describe, expect, it, vi } from "vitest";
import { digest, MAX_RUN_BYTES } from "./policy.js";
import { createLocalAgentService, pairingProofMessage } from "./service.js";

const databaseUrl = process.env.DATABASE_URL;
const postgres = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;
const runtime: LocalAgentRuntimeRecord = {
  runtimeId: "codex",
  availability: "ready",
  authentication: "authenticated",
  version: "1.0.0",
  checkedAt: "2026-10-19T12:00:00.000Z",
  capabilities: {
    resume: true,
    cancellation: true,
    approvals: true,
    modelDiscovery: false,
    plans: true,
    fileChanges: true,
    usage: true,
  },
};

postgres("local-agent durable server integration (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let service: ReturnType<typeof createLocalAgentService>;
  let actor: Actor;
  let botId: string;
  let threadId: string;
  let now: Date;
  let enabled: boolean;
  let paired: Awaited<ReturnType<typeof service.pair>>;
  let grant: Awaited<ReturnType<typeof service.grant>>;
  let heartbeatSequence: number;
  const notifications = { notify: vi.fn(async () => {}) };
  const identities: Array<{ spaceId: string; userId: string }> = [];

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
  });
  afterAll(async () => {
    try {
      if (prisma) {
        await asSystem(prisma).organization.deleteMany({
          where: { id: { in: identities.map((row) => row.spaceId) } },
        });
        await asSystem(prisma).user.deleteMany({
          where: { id: { in: identities.map((row) => row.userId) } },
        });
      }
    } finally {
      await close?.();
    }
  });
  async function pair() {
    const keys = generateKeyPairSync("ed25519");
    const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const timestamp = now.toISOString();
    const proof = sign(
      null,
      Buffer.from(pairingProofMessage(actor, publicKey, timestamp)),
      keys.privateKey,
    ).toString("base64");
    return service.pair(actor, {
      publicKey,
      timestamp,
      proof,
      name: "Fixture computer",
      os: "linux",
      appVersion: "1.0.0",
      protocolVersion: 1,
    });
  }
  async function heartbeat() {
    return service.receive(
      paired.credential,
      LocalAgentHostEnvelopeSchema.parse({
        protocolVersion: 1,
        deviceId: paired.device.hostId,
        runId: null,
        sequence: heartbeatSequence++,
        timestamp: now.toISOString(),
        type: "host.heartbeat",
        payload: {
          ...paired.device,
          state: "online",
          lastSeenAt: now.toISOString(),
          runtimes: [runtime],
        },
      }),
    );
  }
  function request(runId = randomUUID()) {
    const frame = LocalAgentClientEnvelopeSchema.parse({
      protocolVersion: 1,
      deviceId: paired.device.hostId,
      runId,
      sequence: 1,
      timestamp: now.toISOString(),
      type: "run.start",
      payload: {
        scope: {
          accountId: actor.userId,
          workspaceId: actor.spaceId,
          botId,
          conversationId: threadId,
          hostId: paired.device.hostId,
          runtimeId: "codex",
          folderGrantId: grant.id,
          runId,
        },
        prompt: "Read the fixture README",
        policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
      },
    });
    if (frame.type !== "run.start") throw new Error("Expected start");
    return frame;
  }
  async function start() {
    const input = request();
    await service.start(actor, input);
    await service.poll(paired.credential);
    return input.runId;
  }
  function frame(
    runId: string,
    sequence: number,
    type: LocalAgentEvent["type"],
    payload: unknown = {},
    nativeSessionId?: string,
  ) {
    const context = {
      runId,
      sequence,
      timestamp: now.toISOString(),
      hostId: paired.device.hostId,
      runtimeId: "codex",
    };
    return LocalAgentHostEnvelopeSchema.parse({
      protocolVersion: 1,
      deviceId: paired.device.hostId,
      runId,
      sequence,
      timestamp: now.toISOString(),
      type: "run.event",
      payload: { ...context, type, payload },
      ...(nativeSessionId ? { nativeSessionId } : {}),
    });
  }

  aroundEach(async (runTest) => {
    now = new Date("2026-10-19T12:00:00.000Z");
    enabled = true;
    const identity = await runAsSystem("provision fixture identity", () =>
      provisionMessagingIdentity(prisma, {
        provider: "fixture-local-agent",
        address: randomUUID(),
      }),
    );
    identities.push(identity);
    ({ botId, threadId } = identity);
    actor = {
      userId: identity.userId,
      spaceId: identity.spaceId,
      email: "fixture@example.test",
      isDeploymentOwner: false,
    };
    service = createLocalAgentService({
      prisma,
      events: notifications,
      now: () => now,
      enabled: () => enabled,
    });
    await runAsTenant(actor, async () => {
      paired = await pair();
      heartbeatSequence = 1;
      await heartbeat();
      grant = await service.grant(paired.credential, {
        botId,
        fingerprint: digest("fixture-folder"),
        displayName: "Fixture",
      });
      await runTest();
    });
  });

  it("stores a credential hash and rejects unsigned identities and unknown secret fields", async () => {
    const device = await prisma.localAgentDevice.findUniqueOrThrow({
      where: { id: paired.device.hostId },
    });
    expect(device.credentialHash).toBe(digest(paired.credential));
    expect(JSON.stringify(await service.devices(actor))).not.toContain(device.credentialHash);
    await expect(
      service.pair(actor, {
        publicKey: device.publicKey,
        timestamp: now.toISOString(),
        proof: "invalid",
      }),
    ).rejects.toThrow("invalid_public_key");
    await expect(service.pair(actor, { providerToken: "fake" })).rejects.toThrow("invalid_request");
  });

  it("rotates credentials immediately and exposes a restart-safe heartbeat cursor", async () => {
    const rotated = await service.rotate(paired.credential);
    await expect(service.poll(paired.credential)).rejects.toThrow("unauthorized");
    expect((await service.bridgeState(rotated.credential)).nextPresenceSequence).toBe(2);
  });

  it("rejects revoked credentials and immediately prevents new dispatch", async () => {
    await service.revoke(actor, paired.device.hostId);
    await expect(service.poll(paired.credential)).rejects.toThrow("unauthorized");
    await expect(service.start(actor, request())).rejects.toThrow("device_revoked");
    expect((await service.devices(actor))[0]?.state).toBe("revoked");
  });

  it("rejects expired credentials and treats their device as offline", async () => {
    await prisma.localAgentDevice.update({
      where: { id: paired.device.hostId },
      data: { credentialExpiresAt: now },
    });
    await expect(service.poll(paired.credential)).rejects.toThrow("unauthorized");
    expect((await service.devices(actor))[0]?.state).toBe("offline");
    await expect(service.start(actor, request())).rejects.toThrow("host_offline");
  });

  it("prevents another account from targeting a host, grant or run", async () => {
    const stranger = { ...actor, userId: "another-account" };
    await expect(service.grants(stranger, paired.device.hostId)).rejects.toThrow("not_found");
    await expect(service.start(stranger, request())).rejects.toThrow("not_found");
    const runId = await start();
    await expect(service.getRun(stranger, runId)).rejects.toThrow("not_found");
    await expect(service.cancel(stranger, runId)).rejects.toThrow("not_found");
    await expect(
      service.start({ ...actor, spaceId: "another-workspace" }, request()),
    ).rejects.toThrow("not_found");
  });

  it("rejects offline hosts and revoked folders before creating any run", async () => {
    now = new Date(now.getTime() + 45_000);
    await expect(service.start(actor, request())).rejects.toThrow("host_offline");
    expect(await prisma.localAgentRun.count({ where: { deviceId: paired.device.hostId } })).toBe(0);
    await heartbeat();
    await service.revokeGrant(actor, paired.device.hostId, grant.id);
    await expect(service.start(actor, request())).rejects.toThrow("folder_denied");
  });

  it("atomically deduplicates run submission and binds the idempotency key to the request", async () => {
    const input = request();
    const results = await Promise.all([service.start(actor, input), service.start(actor, input)]);
    expect(results[0]?.runId).toBe(results[1]?.runId);
    expect(await prisma.run.count({ where: { id: input.runId } })).toBe(1);
    await expect(
      service.start(actor, {
        ...input,
        payload: { ...input.payload, prompt: "Different mutation" },
      }),
    ).rejects.toThrow("idempotency_conflict");
  });

  it("selects one active host turn per conversation and never repeats a claimed start", async () => {
    const input = request();
    await service.start(actor, input);
    await expect(service.start(actor, request())).rejects.toThrow("conversation_busy");
    const dispatch = await service.poll(paired.credential);
    expect(dispatch.commands).toHaveLength(1);
    expect(dispatch.commands[0]?.type).toBe("run.start");
    expect((await service.poll(paired.credential)).commands).toEqual([]);
  });

  it("accepts reconnect duplicates but rejects changed, gapped and foreign-host events", async () => {
    const runId = await start();
    const event = frame(runId, 1, "run.started");
    expect(await service.receive(paired.credential, event)).toMatchObject({
      acceptedSequence: 1,
      duplicate: false,
    });
    expect(await service.receive(paired.credential, event)).toMatchObject({
      acceptedSequence: 1,
      duplicate: true,
    });
    await expect(
      service.receive(paired.credential, frame(runId, 1, "run.failed", { code: "cli_error" })),
    ).rejects.toThrow("sequence_conflict");
    await expect(
      service.receive(paired.credential, frame(runId, 3, "run.completed")),
    ).rejects.toThrow("sequence_gap");
    await expect(
      service.receive(paired.credential, {
        ...frame(runId, 2, "run.completed"),
        deviceId: "foreign-host",
      }),
    ).rejects.toThrow("scope_mismatch");
    expect(await prisma.localAgentRunEvent.count({ where: { runId } })).toBe(1);
  });

  it("persists output and native sessions atomically, resumes, and keeps native IDs out of client events", async () => {
    const runId = await start();
    await service.receive(
      paired.credential,
      frame(runId, 1, "run.started", {}, "fixture-native-session"),
    );
    await service.receive(
      paired.credential,
      frame(runId, 2, "assistant.completed", { messageId: "answer", text: "Fixture answer" }),
    );
    const completed = frame(runId, 3, "run.completed");
    await service.receive(paired.credential, completed);
    await service.receive(paired.credential, completed);
    expect(await prisma.message.count({ where: { runId, role: "bot" } })).toBe(1);
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "completed",
      output: "Fixture answer",
      approvals: [],
      cancellationRequested: false,
    });
    const events = await prisma.event.findMany({ where: { runId } });
    expect(JSON.stringify(events)).not.toContain("fixture-native-session");
    expect(JSON.stringify(await service.getRun(actor, runId))).not.toContain(
      "fixture-native-session",
    );
    await service.start(actor, request());
    const command = (await service.poll(paired.credential)).commands[0];
    expect(command?.type === "run.start" && command.payload.nativeSessionId).toBe(
      "fixture-native-session",
    );
  });

  it("clears native state when changing folders and supports an explicit fresh session", async () => {
    const runId = await start();
    await service.receive(
      paired.credential,
      frame(runId, 1, "run.started", {}, "fixture-native-session"),
    );
    await service.receive(paired.credential, frame(runId, 2, "run.completed"));
    const other = await service.grant(paired.credential, {
      botId,
      fingerprint: digest("another-folder"),
      displayName: "Other fixture",
    });
    const input = request();
    input.payload.scope.folderGrantId = other.id;
    await service.start(actor, input);
    const command = (await service.poll(paired.credential)).commands[0];
    expect(command?.type === "run.start" && command.payload.nativeSessionId).toBe(null);
    await service.receive(
      paired.credential,
      frame(input.runId, 1, "run.started", {}, "other-native-session"),
    );
    await service.receive(paired.credential, frame(input.runId, 2, "run.completed"));
    await service.freshSession(actor, threadId);
    expect(
      (await prisma.localAgentSession.findUniqueOrThrow({ where: { threadId } })).nativeSessionId,
    ).toBe(null);
    expect(await prisma.message.count({ where: { threadId } })).toBeGreaterThan(0);
  });

  it("requires a matching unexpired server decision before accepting approval resolution", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await service.receive(
      paired.credential,
      frame(runId, 2, "approval.requested", {
        approvalId: "approve-1",
        action: "shell",
        summary: "Modify fixture",
        expiresAt: new Date(now.getTime() + 60_000).toISOString(),
      }),
    );
    const resolution = frame(runId, 3, "approval.resolved", {
      approvalId: "approve-1",
      decision: "allow",
      actorId: actor.userId,
    });
    await expect(service.receive(paired.credential, resolution)).rejects.toThrow(
      "approval_expired",
    );
    await service.decide(actor, runId, "approve-1", "deny");
    expect((await service.poll(paired.credential)).commands[0]).toMatchObject({
      type: "approval.resolve",
      payload: { decision: "deny", actorId: actor.userId },
    });
    await expect(service.receive(paired.credential, resolution)).rejects.toThrow(
      "approval_expired",
    );
    await expect(service.decide(actor, runId, "approve-1", "allow")).rejects.toThrow(
      "approval_already_decided",
    );
    await service.receive(
      paired.credential,
      frame(runId, 3, "approval.resolved", {
        approvalId: "approve-1",
        decision: "deny",
        actorId: actor.userId,
      }),
    );
    const audit = await prisma.event.findFirst({ where: { runId, type: "thread.choice" } });
    expect(audit?.payload).toMatchObject({
      localAgent: { approvalId: "approve-1", decision: "deny", actorId: actor.userId },
    });
    await expect(
      service.receive(
        paired.credential,
        frame(runId, 4, "approval.requested", {
          approvalId: "approve-1",
          action: "shell",
          summary: "Another action",
          expiresAt: new Date(now.getTime() + 60_000).toISOString(),
        }),
      ),
    ).rejects.toThrow("approval_id_reused");
  });

  it("rejects stale approvals and interrupts disconnected runs without replaying output", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await service.receive(
      paired.credential,
      frame(runId, 2, "assistant.delta", { messageId: "partial", text: "Partial output" }),
    );
    now = new Date(now.getTime() + 120_001);
    expect(
      await reconcileLocalAgentRuns({ prisma, events: notifications, now: () => now }),
    ).toBeGreaterThan(0);
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "interrupted",
      error: "host_offline",
      lastEventSequence: 2,
      output: "Partial output",
    });
    await heartbeat();
    expect((await service.poll(paired.credential)).commands).toMatchObject([
      { type: "run.cancel" },
    ]);
    expect(await prisma.localAgentRunEvent.count({ where: { runId } })).toBe(2);
    await expect(service.start(actor, request())).rejects.toThrow("conversation_busy");
    await service.receive(
      paired.credential,
      frame(runId, 3, "run.cancelled", { reason: "bridge_shutdown" }),
    );
    expect((await service.poll(paired.credential)).commands).toEqual([]);
    expect((await service.getRun(actor, runId)).state).toBe("interrupted");
  });

  it("cancels idempotently and rejects subsequent successful completion", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await service.cancel(actor, runId);
    await service.cancel(actor, runId);
    const commands = (await service.poll(paired.credential)).commands;
    expect(commands[0]).toMatchObject({
      type: "run.cancel",
      sequence: 2,
      payload: { reason: "user" },
    });
    await expect(
      service.receive(paired.credential, frame(runId, 2, "run.completed")),
    ).rejects.toThrow("cancellation_pending");
    await service.receive(paired.credential, frame(runId, 2, "run.cancelled", { reason: "user" }));
    expect((await service.getRun(actor, runId)).state).toBe("cancelled");
  });

  it("rejects a replayed heartbeat and a kill switch blocks new runs", async () => {
    heartbeatSequence = 1;
    await expect(heartbeat()).rejects.toThrow("replayed_heartbeat");
    enabled = false;
    await expect(service.start(actor, request())).rejects.toThrow("local_agents_disabled");
  });

  it("rejects grants for another bot and never stores a canonical filesystem path", async () => {
    await expect(
      service.grant(paired.credential, {
        botId: "other-bot",
        fingerprint: digest("other"),
        displayName: "Fixture",
      }),
    ).rejects.toThrow("not_found");
    await expect(
      service.grant(paired.credential, {
        botId,
        fingerprint: digest("other"),
        displayName: "/private/fixture",
      }),
    ).rejects.toThrow("invalid_folder_name");
    await expect(
      service.grant(paired.credential, {
        botId,
        fingerprint: digest("other"),
        displayName: "Fixture",
        canonicalPath: "/private/fixture",
      }),
    ).rejects.toThrow("invalid_request");
  });

  it("rejects duplicate concurrent events without duplicating output or acknowledgements", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    const event = frame(runId, 2, "assistant.completed", {
      messageId: "concurrent",
      text: "One answer",
    });
    const received = await Promise.all([
      service.receive(paired.credential, event),
      service.receive(paired.credential, event),
    ]);
    expect(received.map((item) => item.duplicate).sort()).toEqual([false, true]);
    expect(await prisma.message.count({ where: { runId, role: "bot" } })).toBe(1);
    expect(await prisma.localAgentRunEvent.count({ where: { runId } })).toBe(2);
  });

  it("retains the last durable cursor and fails a run when its output budget is exhausted", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await prisma.localAgentRun.update({
      where: { runId },
      data: { eventBytes: MAX_RUN_BYTES - 1 },
    });
    await expect(
      service.receive(
        paired.credential,
        frame(runId, 2, "assistant.delta", { messageId: "over-budget", text: "output" }),
      ),
    ).rejects.toThrow("output_limit");
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "failed",
      error: "output_limit",
      lastEventSequence: 1,
    });
    expect(await prisma.localAgentRunEvent.count({ where: { runId } })).toBe(1);
    expect((await service.poll(paired.credential)).commands).toMatchObject([
      { type: "run.cancel" },
    ]);
    const ack = frame(runId, 2, "run.cancelled", { reason: "policy_denied" });
    await service.receive(paired.credential, ack);
    expect((await service.receive(paired.credential, ack)).duplicate).toBe(true);
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "failed",
      error: "output_limit",
      lastEventSequence: 2,
    });
    expect((await service.poll(paired.credential)).commands).toEqual([]);
  });

  it("expires pending approval decisions and cancels them through the worker", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await service.receive(
      paired.credential,
      frame(runId, 2, "approval.requested", {
        approvalId: "expired-approval",
        action: "shell",
        summary: "Modify fixture",
        expiresAt: new Date(now.getTime() + 1_000).toISOString(),
      }),
    );
    now = new Date(now.getTime() + 1_001);
    await heartbeat();
    await expect(service.decide(actor, runId, "expired-approval", "allow")).rejects.toThrow(
      "approval_expired",
    );
    await reconcileLocalAgentRuns({ prisma, events: notifications, now: () => now });
    expect((await service.poll(paired.credential)).commands[0]).toMatchObject({
      type: "run.cancel",
      payload: { reason: "approval_timeout" },
    });
  });

  it("interrupts revoked devices during active work and rejects all further host input", async () => {
    const runId = await start();
    await service.receive(paired.credential, frame(runId, 1, "run.started"));
    await service.revoke(actor, paired.device.hostId);
    await expect(
      service.receive(paired.credential, frame(runId, 2, "run.completed")),
    ).rejects.toThrow("unauthorized");
    await reconcileLocalAgentRuns({ prisma, events: notifications, now: () => now });
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "interrupted",
      error: "interrupted",
    });
  });

  it("times out a lost dispatch reply and never sends the possibly mutating turn again", async () => {
    const runId = await start();
    now = new Date(now.getTime() + 30_001);
    await heartbeat();
    await reconcileLocalAgentRuns({ prisma, events: notifications, now: () => now });
    expect(await service.getRun(actor, runId)).toMatchObject({
      state: "interrupted",
      error: "startup_timeout",
    });
    expect((await service.poll(paired.credential)).commands).toMatchObject([
      { type: "run.cancel" },
    ]);
  });

  it("clears native state when selecting another paired host", async () => {
    const runId = await start();
    await service.receive(
      paired.credential,
      frame(runId, 1, "run.started", {}, "first-host-session"),
    );
    await service.receive(paired.credential, frame(runId, 2, "run.completed"));
    const firstHost = paired.device.hostId;
    paired = await pair();
    heartbeatSequence = 1;
    await heartbeat();
    grant = await service.grant(paired.credential, {
      botId,
      fingerprint: digest("second-host-folder"),
      displayName: "Fixture",
    });
    await service.start(actor, request());
    const commands = (await service.poll(paired.credential)).commands;
    expect(commands[0]?.type === "run.start" && commands[0].payload.nativeSessionId).toBe(null);
    const selected = await prisma.localAgentSession.findUniqueOrThrow({ where: { threadId } });
    expect(selected.deviceId).toBe(paired.device.hostId);
    expect(selected.deviceId).not.toBe(firstHost);
  });

  it("handles missing native sessions without deleting synchronized conversation history", async () => {
    const runId = await start();
    await service.receive(
      paired.credential,
      frame(runId, 1, "run.started", {}, "missing-native-session"),
    );
    await service.receive(
      paired.credential,
      frame(runId, 2, "run.failed", { code: "session_missing" }),
    );
    const session = await prisma.localAgentSession.findUniqueOrThrow({ where: { threadId } });
    expect(session.nativeSessionId).toBe(null);
    expect(session.terminalReason).toBe("session_missing");
    expect(await prisma.message.count({ where: { threadId } })).toBeGreaterThan(0);
  });
});
