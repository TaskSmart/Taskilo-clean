import { describe, expect, it } from "vitest";
import {
  LocalAgentClientEnvelopeSchema,
  LocalAgentEventPayloadSchemas,
  LocalAgentEventSchema,
  LocalAgentHostCommandSchema,
  LocalAgentHostEnvelopeSchema,
  LocalAgentPresenceSchema,
  LocalAgentRuntimeIdSchema,
} from "./local-agent.js";

const timestamp = "2026-10-19T12:00:00.000Z";
const scope = {
  accountId: "account",
  workspaceId: "workspace",
  botId: "bot",
  conversationId: "conversation",
  hostId: "host",
  runtimeId: "codex",
  folderGrantId: "grant",
  runId: "run",
};
const base = { protocolVersion: 1, deviceId: "host", runId: "run", sequence: 1, timestamp };
const start = {
  ...base,
  type: "run.start",
  payload: {
    scope,
    prompt: "Inspect the fixture",
    policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
  },
};
const eventBase = { runId: "run", hostId: "host", runtimeId: "codex", sequence: 1, timestamp };
const presence = {
  hostId: "host",
  name: "Fixture computer",
  os: "linux",
  appVersion: "1.0.0",
  protocolVersion: 1,
  state: "online",
  lastSeenAt: timestamp,
  revokedAt: null,
  runtimes: [],
};
const samples = {
  "run.started": {},
  "assistant.delta": { messageId: "message", text: "Hello" },
  "assistant.completed": { messageId: "message", text: "Hello" },
  "plan.updated": { steps: [{ text: "Inspect", status: "in_progress" }] },
  "tool.started": { toolCallId: "tool", name: "read", title: "Read file" },
  "tool.progress": { toolCallId: "tool", text: "Reading" },
  "tool.completed": { toolCallId: "tool", outcome: "succeeded", text: "Done" },
  "file.changed": { path: "src/fixture.ts", change: "modified" },
  "approval.requested": {
    approvalId: "approval",
    action: "shell",
    summary: "Run command",
    expiresAt: timestamp,
  },
  "approval.resolved": { approvalId: "approval", decision: "deny", actorId: "actor" },
  "usage.updated": { inputTokens: 1, outputTokens: 2 },
  "run.warning": { code: "host_offline" },
  "run.failed": { code: "cli_error" },
  "run.cancelled": { reason: "user" },
  "run.completed": {},
  "run.interrupted": { code: "interrupted" },
};

describe("local-agent v1 contracts", () => {
  it("validates every normalized event and rejects unrelated payloads", () => {
    expect(Object.keys(samples).sort()).toEqual(Object.keys(LocalAgentEventPayloadSchemas).sort());
    for (const [type, payload] of Object.entries(samples)) {
      expect(LocalAgentEventSchema.safeParse({ ...eventBase, type, payload }).success, type).toBe(
        true,
      );
      expect(
        LocalAgentEventSchema.safeParse({
          ...eventBase,
          type,
          payload: { ...payload, rawProviderEvent: {} },
        }).success,
      ).toBe(false);
    }
  });
  it("separates public commands and restricted native session metadata", () => {
    expect(LocalAgentClientEnvelopeSchema.parse(start)).toEqual(start);
    const command = { ...start, payload: { ...start.payload, nativeSessionId: "native-session" } };
    expect(LocalAgentClientEnvelopeSchema.safeParse(command).success).toBe(false);
    expect(LocalAgentHostCommandSchema.parse(command)).toEqual(command);
    expect(LocalAgentHostCommandSchema.safeParse(start).success).toBe(false);
  });
  it("rejects unknown versions, runtimes, messages, fields and unsafe sequence values", () => {
    for (const patch of [
      { protocolVersion: 2 },
      { type: "shell.execute" },
      { sequence: 0 },
      { sequence: 1.5 },
      { sequence: Number.MAX_SAFE_INTEGER + 1 },
      { credential: "fake-secret" },
    ]) {
      expect(LocalAgentClientEnvelopeSchema.safeParse({ ...start, ...patch }).success).toBe(false);
    }
    expect(LocalAgentRuntimeIdSchema.safeParse("unregistered").success).toBe(false);
    expect(
      LocalAgentEventSchema.safeParse({ ...eventBase, type: "raw.output", payload: {} }).success,
    ).toBe(false);
    expect(
      LocalAgentClientEnvelopeSchema.safeParse({
        ...start,
        payload: { ...start.payload, scope: { ...scope, runtimeId: "unregistered" } },
      }).success,
    ).toBe(false);
  });
  it("rejects mismatched device/run scope and forbidden policy bypass", () => {
    for (const patch of [{ deviceId: "other-host" }, { runId: "other-run" }]) {
      expect(LocalAgentClientEnvelopeSchema.safeParse({ ...start, ...patch }).success).toBe(false);
    }
    expect(
      LocalAgentClientEnvelopeSchema.safeParse({
        ...start,
        payload: {
          ...start.payload,
          policy: { sandbox: "unrestricted", network: "allow", approval: "bypass" },
        },
      }).success,
    ).toBe(false);
  });
  it("binds host event envelope identities, timestamp and sequence", () => {
    const event = { ...eventBase, type: "run.started", payload: {} };
    const frame = { ...base, type: "run.event", payload: event };
    expect(LocalAgentHostEnvelopeSchema.parse(frame)).toEqual(frame);
    for (const patch of [
      { hostId: "other" },
      { runId: "other" },
      { sequence: 2 },
      { timestamp: "2026-10-19T12:00:01.000Z" },
    ]) {
      expect(
        LocalAgentHostEnvelopeSchema.safeParse({ ...frame, payload: { ...event, ...patch } })
          .success,
      ).toBe(false);
    }
  });
  it("uses null run IDs only on control frames and validates presence/revocation", () => {
    const frame = { ...base, runId: null, type: "host.heartbeat", payload: presence };
    expect(LocalAgentHostEnvelopeSchema.parse(frame)).toEqual(frame);
    expect(LocalAgentHostEnvelopeSchema.safeParse({ ...frame, runId: "run" }).success).toBe(false);
    expect(LocalAgentHostEnvelopeSchema.safeParse({ ...frame, deviceId: "other" }).success).toBe(
      false,
    );
    expect(LocalAgentPresenceSchema.safeParse({ ...presence, state: "revoked" }).success).toBe(
      false,
    );
    expect(LocalAgentPresenceSchema.safeParse({ ...presence, revokedAt: timestamp }).success).toBe(
      false,
    );
    expect(
      LocalAgentPresenceSchema.safeParse({ ...presence, state: "revoked", revokedAt: timestamp })
        .success,
    ).toBe(true);
  });
  it.each([
    "/etc/file",
    "C:/file",
    "C:\\file",
    "../file",
    "dir/../file",
    "dir/./file",
    "dir//file",
    "dir\\file",
    "dir/\0file",
  ])("rejects unsafe client file path %s", (path) => {
    expect(
      LocalAgentEventSchema.safeParse({
        ...eventBase,
        type: "file.changed",
        payload: { path, change: "modified" },
      }).success,
    ).toBe(false);
  });
  it("bounds nested text and rejects auth/environment/raw errors", () => {
    expect(
      LocalAgentEventSchema.safeParse({
        ...eventBase,
        type: "assistant.delta",
        payload: { messageId: "message", text: "a".repeat(65_537) },
      }).success,
    ).toBe(false);
    for (const payload of [
      { code: "cli_error", message: "fake-secret" },
      { code: "unknown" },
      { code: "cli_error", env: {} },
    ]) {
      expect(
        LocalAgentEventSchema.safeParse({ ...eventBase, type: "run.failed", payload }).success,
      ).toBe(false);
    }
  });
});
