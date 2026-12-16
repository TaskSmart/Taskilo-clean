import type {
  LocalAgentEvent,
  LocalAgentPresence,
  LocalAgentRunScope,
} from "@rakazo/contracts/local-agent";
import { LocalAgentErrorCodeSchema } from "@rakazo/contracts/local-agent";
import { describe, expect, it } from "vitest";
import type { LocalAgentRuntimeDefinition } from "../cli-models/runtime.js";
import { buildLocalAgentInvocation, LocalAgentRuntimeRegistry } from "../cli-models/runtime.js";
import { classifyLocalAgentError } from "./errors.js";
import { normalizeLocalAgentEvent, toLocalAgentClientEventEnvelope } from "./events.js";
import {
  applyLocalAgentEvent,
  createLocalAgentRun,
  isLocalAgentTerminal,
  requestLocalAgentCancellation,
  transitionLocalAgentRun,
} from "./lifecycle.js";
import {
  localAgentPresenceState,
  parseLocalAgentClientEnvelope,
  parseLocalAgentHostCommand,
  parseLocalAgentHostEnvelope,
  validateLocalAgentCommand,
} from "./protocol.js";

const timestamp = "2026-10-19T12:00:00.000Z";
const now = Date.parse(timestamp);
const scope: LocalAgentRunScope = {
  accountId: "account",
  workspaceId: "workspace",
  botId: "bot",
  conversationId: "conversation",
  hostId: "host",
  runtimeId: "codex",
  folderGrantId: "grant",
  runId: "run",
};
const context = {
  runId: "run",
  hostId: "host",
  runtimeId: "codex" as const,
  sequence: 1,
  timestamp,
};
const event = (type: LocalAgentEvent["type"], sequence: number, payload = {}): unknown => ({
  ...context,
  sequence,
  type,
  payload,
});
const starting = () => ({
  ...createLocalAgentRun(scope),
  state: transitionLocalAgentRun("queued", "starting"),
});
const running = () => applyLocalAgentEvent(starting(), event("run.started", 1)).snapshot;
const command = {
  protocolVersion: 1,
  deviceId: "host",
  runId: "run",
  sequence: 1,
  timestamp,
  type: "run.start",
  payload: {
    scope,
    prompt: "Inspect fixture",
    nativeSessionId: null,
    policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
  },
};
function definition(id: "codex" | "claude" = "codex"): LocalAgentRuntimeDefinition {
  return {
    id,
    displayName: "Fixture agent",
    executableNames: [id],
    versionArgs: ["--version"],
    authenticationProbe: { args: ["auth", "status"], timeoutMs: 1000 },
    streamFormat: "fixture-jsonl",
    supportsResume: true,
    supportsCancellation: true,
    parseVersion: () => "1.0.0",
    buildInvocation: () => ({
      args: ["--json"],
      promptViaStdin: true,
      environmentAllowlist: ["PATH"],
    }),
  };
}

describe("local-agent registry", () => {
  it("validates metadata, rejects duplicate/unknown IDs and isolates registered arrays", () => {
    const input = definition();
    const registry = new LocalAgentRuntimeRegistry([input, definition("claude")]);
    expect(registry.list().map((item) => item.id)).toEqual(["codex", "claude"]);
    expect(registry.get("codex").parseVersion("fixture")).toBe("1.0.0");
    expect(Object.isFrozen(registry.get("codex").versionArgs)).toBe(true);
    expect(Object.isFrozen(registry.get("codex").authenticationProbe)).toBe(true);
    expect(registry.get("codex").versionArgs).not.toBe(input.versionArgs);
    expect(() => new LocalAgentRuntimeRegistry([input, input])).toThrow("Duplicate");
    expect(() => registry.get("unknown")).toThrow("Unknown");
    for (const patch of [
      { id: "unknown" },
      { executableNames: ["../shell"] },
      { versionArgs: ["\0"] },
      { authenticationProbe: { args: ["status"], timeoutMs: 0 } },
      { buildInvocation: null },
      { token: "fake-secret" },
    ]) {
      expect(
        () =>
          new LocalAgentRuntimeRegistry([{ ...input, ...patch } as LocalAgentRuntimeDefinition]),
      ).toThrow("Invalid");
    }
  });
});

describe("local-agent lifecycle", () => {
  it("validates every state transition, including idempotent terminal transitions", () => {
    const allowed = {
      queued: ["awaiting_host", "starting", "failed", "cancelled", "interrupted"],
      awaiting_host: ["starting", "failed", "cancelled", "interrupted"],
      starting: ["running", "failed", "cancelled", "interrupted"],
      running: ["awaiting_approval", "completed", "failed", "cancelled", "interrupted"],
      awaiting_approval: ["running", "failed", "cancelled", "interrupted"],
      completed: [],
      failed: [],
      cancelled: [],
      interrupted: [],
    } as const;
    for (const from of Object.keys(allowed) as (keyof typeof allowed)[]) {
      for (const to of Object.keys(allowed) as (keyof typeof allowed)[]) {
        if (from === to || (allowed[from] as readonly string[]).includes(to))
          expect(transitionLocalAgentRun(from, to)).toBe(to);
        else expect(() => transitionLocalAgentRun(from, to)).toThrow("Invalid");
      }
    }
  });
  it("retains its cursor through output, duplicates, gaps and conflicting terminal events", () => {
    const initial = running();
    const partial = applyLocalAgentEvent(
      initial,
      event("assistant.delta", 2, { messageId: "message", text: "Partial" }),
    );
    expect(partial.snapshot.lastSequence).toBe(2);
    expect(initial.lastSequence).toBe(1);
    expect(applyLocalAgentEvent(partial.snapshot, event("run.started", 1)).reason).toBe(
      "duplicate",
    );
    expect(() => applyLocalAgentEvent(partial.snapshot, event("run.completed", 4))).toThrow(
      "sequence gap",
    );
    const settled = applyLocalAgentEvent(
      partial.snapshot,
      event("run.failed", 3, { code: "cli_crashed" }),
    );
    expect(settled.snapshot.state).toBe("failed");
    expect(applyLocalAgentEvent(settled.snapshot, event("run.completed", 4))).toMatchObject({
      accepted: false,
      reason: "settled",
    });
    expect(
      applyLocalAgentEvent(settled.snapshot, event("run.failed", 3, { code: "cli_crashed" }))
        .reason,
    ).toBe("duplicate");
  });
  it("rejects premature output, duplicate start events and incorrect event scope", () => {
    expect(() =>
      applyLocalAgentEvent(
        starting(),
        event("assistant.delta", 1, { messageId: "message", text: "x" }),
      ),
    ).toThrow("before run start");
    expect(() => applyLocalAgentEvent(running(), event("run.started", 2))).toThrow("start event");
    for (const patch of [{ runId: "other" }, { hostId: "other" }, { runtimeId: "claude" }]) {
      expect(() =>
        applyLocalAgentEvent(running(), {
          ...context,
          type: "run.completed",
          sequence: 2,
          payload: {},
          ...patch,
        }),
      ).toThrow("scope mismatch");
    }
  });
  it.each(["allow", "deny"] as const)(
    "handles approval %s without settling before host confirmation",
    (decision) => {
      const waiting = applyLocalAgentEvent(
        running(),
        event("approval.requested", 2, {
          approvalId: "approval",
          action: "shell",
          summary: "Run fixture",
          expiresAt: "2026-10-19T12:01:00.000Z",
        }),
      ).snapshot;
      expect(waiting.state).toBe("awaiting_approval");
      expect(() =>
        applyLocalAgentEvent(
          waiting,
          event("approval.resolved", 3, { approvalId: "stale", decision, actorId: "actor" }),
        ),
      ).toThrow("Stale");
      const resolved = applyLocalAgentEvent(
        waiting,
        event("approval.resolved", 3, { approvalId: "approval", decision, actorId: "actor" }),
      ).snapshot;
      expect(resolved).toMatchObject({
        state: "running",
        pendingApprovalId: null,
        cancellationReason: decision === "deny" ? "policy_denied" : null,
      });
      expect(isLocalAgentTerminal(resolved.state)).toBe(false);
    },
  );
  it("treats cancellation as a request until confirmed and stops approvals on terminal events", () => {
    const requested = requestLocalAgentCancellation(running(), "device_revoked");
    expect(requested.state).toBe("running");
    expect(requestLocalAgentCancellation(requested, "user").cancellationReason).toBe(
      "device_revoked",
    );
    const settled = applyLocalAgentEvent(
      requested,
      event("run.cancelled", 2, { reason: "device_revoked" }),
    ).snapshot;
    expect(settled.state).toBe("cancelled");
    expect(requestLocalAgentCancellation(settled, "user")).toEqual(settled);
    const waiting = applyLocalAgentEvent(
      running(),
      event("approval.requested", 2, {
        approvalId: "approval",
        action: "shell",
        summary: "Run fixture",
        expiresAt: "2026-10-19T12:01:00.000Z",
      }),
    ).snapshot;
    expect(
      applyLocalAgentEvent(waiting, event("run.interrupted", 3, { code: "interrupted" })).snapshot,
    ).toMatchObject({
      state: "interrupted",
      pendingApprovalId: null,
    });
  });
});

describe("local-agent protocol boundary", () => {
  it("parses commands and rejects replay, stale/future messages, revocation and every changed scope field", () => {
    const parsed = parseLocalAgentHostCommand(JSON.stringify(command));
    const guard = { scope, lastSequence: 0, revoked: false, now };
    expect(validateLocalAgentCommand(parsed, guard)).toEqual(command);
    expect(() => validateLocalAgentCommand(parsed, { ...guard, lastSequence: 1 })).toThrow(
      "replay",
    );
    expect(() => validateLocalAgentCommand(parsed, { ...guard, revoked: true })).toThrow("revoked");
    expect(() => validateLocalAgentCommand(parsed, { ...guard, now: now + 60_001 })).toThrow(
      "stale",
    );
    expect(() => validateLocalAgentCommand(parsed, { ...guard, now: now - 5_001 })).toThrow(
      "stale",
    );
    for (const key of Object.keys(scope) as (keyof LocalAgentRunScope)[]) {
      const changed = {
        ...scope,
        [key]: key === "runtimeId" ? "claude" : "other",
      } as LocalAgentRunScope;
      expect(() => validateLocalAgentCommand(parsed, { ...guard, scope: changed })).toThrow(
        "scope_mismatch",
      );
    }
  });
  it("bounds frames by UTF-8 bytes and never echoes malformed input or credentials in errors", () => {
    for (const parser of [
      parseLocalAgentClientEnvelope,
      parseLocalAgentHostCommand,
      parseLocalAgentHostEnvelope,
    ]) {
      for (const raw of [
        "not-json fake-secret",
        '{"token":"fake-secret"}',
        "x".repeat(262_145),
        JSON.stringify("😀".repeat(70_000)),
      ]) {
        expect(() => parser(raw)).toThrow("invalid_message");
        try {
          parser(raw);
        } catch (error) {
          expect(String(error)).not.toContain("fake-secret");
        }
      }
    }
  });
  it("marks stale heartbeats offline and never revives a revoked host", () => {
    const presence: LocalAgentPresence = {
      hostId: "host",
      name: "Fixture",
      os: "linux",
      appVersion: "1",
      protocolVersion: 1,
      lastSeenAt: timestamp,
      state: "online",
      revokedAt: null,
      runtimes: [],
    };
    expect(localAgentPresenceState(presence, now + 44_999)).toBe("online");
    expect(localAgentPresenceState(presence, now + 45_000)).toBe("offline");
    expect(
      localAgentPresenceState({ ...presence, state: "revoked", revokedAt: timestamp }, now),
    ).toBe("revoked");
  });
});

describe("local-agent normalization and errors", () => {
  it("redacts content before delivery and refuses provider context overrides/raw fields", () => {
    const secret = "fixture-secret";
    const normalized = normalizeLocalAgentEvent(
      context,
      { type: "assistant.delta", payload: { messageId: "message", text: `Hello ${secret}` } },
      (value) => value.replaceAll(secret, "[redacted]"),
    );
    expect(normalized).toMatchObject({ ...context, payload: { text: "Hello [redacted]" } });
    for (const candidate of [
      { type: "run.started", payload: {}, hostId: "other" },
      { type: "run.started", payload: { raw: {} } },
      { type: "unknown", payload: {} },
    ]) {
      expect(() => normalizeLocalAgentEvent(context, candidate, (text) => text)).toThrow("Invalid");
    }
  });
  it("does not echo secret values from a failing redactor", () => {
    const candidate = {
      type: "assistant.delta",
      payload: { messageId: "message", text: "fixture-secret" },
    };
    expect(() =>
      normalizeLocalAgentEvent(context, candidate, () => {
        throw new Error("fixture-secret");
      }),
    ).toThrow("Local-agent content redaction failed");
  });
  it("classifies every failure without authorizing automatic replay", () => {
    for (const code of LocalAgentErrorCodeSchema.options) {
      expect(classifyLocalAgentError(code)).toMatchObject({
        automaticReplay: false,
        category: expect.any(String),
        recovery: expect.any(String),
      });
    }
    expect(classifyLocalAgentError("authentication_required").recovery).toBe("sign_in");
    expect(classifyLocalAgentError("interrupted")).toMatchObject({
      category: "interruption",
      recovery: "new_turn",
    });
  });
});

describe("local-agent invocation and privacy invariants", () => {
  const input = {
    scope,
    prompt: "Inspect a long Unicode fixture prompt 日本語 ".repeat(50),
    policy: {
      sandbox: "workspace-write" as const,
      network: "deny" as const,
      approval: "required" as const,
    },
    nativeSessionId: null,
    workingDirectory: "/fixture/Working folder 日本語",
  };
  it("keeps long prompts on stdin and allows only non-secret environment names", () => {
    const registry = new LocalAgentRuntimeRegistry([definition()]);
    expect(buildLocalAgentInvocation(registry, input)).toEqual({
      args: ["--json"],
      promptViaStdin: true,
      environmentAllowlist: ["PATH"],
    });
    for (const plan of [
      { args: [input.prompt], promptViaStdin: true, environmentAllowlist: [] },
      { args: ["--json"], promptViaStdin: false, environmentAllowlist: [] },
      { args: ["--json"], promptViaStdin: true, environmentAllowlist: ["FAKE_API_TOKEN"] },
      { args: ["--json"], promptViaStdin: true, environmentAllowlist: ["NODE_OPTIONS"] },
    ]) {
      const unsafe = {
        ...definition(),
        buildInvocation: () => plan,
      } as LocalAgentRuntimeDefinition;
      expect(() =>
        buildLocalAgentInvocation(new LocalAgentRuntimeRegistry([unsafe]), input),
      ).toThrow("Invalid");
    }
  });
  it("rejects unsupported resume, unsafe policies and sanitizes provider failures", () => {
    const registry = new LocalAgentRuntimeRegistry([{ ...definition(), supportsResume: false }]);
    expect(() =>
      buildLocalAgentInvocation(registry, { ...input, nativeSessionId: "native-session" }),
    ).toThrow("cannot resume");
    expect(() => buildLocalAgentInvocation(registry, { ...input, workingDirectory: "" })).toThrow(
      "Invalid",
    );
    const broken = new LocalAgentRuntimeRegistry([
      {
        ...definition(),
        buildInvocation: () => {
          throw new Error("fixture-secret");
        },
      },
    ]);
    expect(() => buildLocalAgentInvocation(broken, input)).toThrow(
      "Invalid local-agent invocation plan",
    );
  });
  it("strips native session metadata from public envelopes without consuming an extra sequence", () => {
    const frame = {
      protocolVersion: 1,
      deviceId: "host",
      runId: "run",
      sequence: 1,
      timestamp,
      type: "run.event",
      payload: event("run.started", 1),
      nativeSessionId: "restricted-session",
    };
    const publicFrame = toLocalAgentClientEventEnvelope(frame);
    expect(publicFrame).not.toHaveProperty("nativeSessionId");
    expect(publicFrame.sequence).toBe(1);
    expect(applyLocalAgentEvent(starting(), publicFrame.payload).snapshot.lastSequence).toBe(1);
  });
  it("rejects expired approval decisions and decisions after cancellation", () => {
    const waiting = applyLocalAgentEvent(
      running(),
      event("approval.requested", 2, {
        approvalId: "approval",
        action: "shell",
        summary: "Run fixture",
        expiresAt: "2026-10-19T12:01:00.000Z",
      }),
    ).snapshot;
    const resolution = event("approval.resolved", 3, {
      approvalId: "approval",
      decision: "allow",
      actorId: "actor",
    });
    expect(() =>
      applyLocalAgentEvent(waiting, {
        ...(resolution as object),
        timestamp: "2026-10-19T12:01:00.000Z",
      }),
    ).toThrow("Stale");
    expect(() =>
      applyLocalAgentEvent(requestLocalAgentCancellation(waiting, "user"), resolution),
    ).toThrow("Stale");
    expect(() =>
      applyLocalAgentEvent(
        running(),
        event("approval.requested", 2, {
          approvalId: "approval",
          action: "shell",
          summary: "Expired",
          expiresAt: timestamp,
        }),
      ),
    ).toThrow("Expired");
  });
});
