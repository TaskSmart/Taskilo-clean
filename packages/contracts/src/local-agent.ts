import * as z from "zod";

/** v1 is independent of the desktop version and transport (WebSocket or loopback).
 * deviceId is the paired host identity; event.hostId must match it. Control frames
 * use runId=null and a connection-scoped sequence; run frames use a durable,
 * per-run sequence starting at 1. Authentication belongs to the transport, never
 * to these payloads. Native session IDs are restricted to server/bridge traffic.
 */
export const LOCAL_AGENT_PROTOCOL_VERSION = 1 as const;
export const LOCAL_AGENT_MAX_FRAME_BYTES = 262_144;
export const LOCAL_AGENT_HEARTBEAT_INTERVAL_MS = 15_000;
export const LOCAL_AGENT_OFFLINE_TIMEOUT_MS = 45_000;
export const LocalAgentRuntimeIdSchema = z.enum(["codex", "claude"]);
export type LocalAgentRuntimeId = z.infer<typeof LocalAgentRuntimeIdSchema>;
const id = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);
const text = z.string().max(65_536);
const label = z.string().min(1).max(256);
const timestamp = z.iso.datetime({ offset: true });
const sequence = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

export const LocalAgentCapabilitiesSchema = z.strictObject({
  resume: z.boolean(),
  cancellation: z.boolean(),
  approvals: z.boolean(),
  modelDiscovery: z.boolean(),
  plans: z.boolean(),
  fileChanges: z.boolean(),
  usage: z.boolean(),
});
export type LocalAgentCapabilities = z.infer<typeof LocalAgentCapabilitiesSchema>;
export const LocalAgentRuntimeRecordSchema = z.strictObject({
  runtimeId: LocalAgentRuntimeIdSchema,
  availability: z.enum(["ready", "missing", "non_executable", "timed_out", "incompatible"]),
  version: label.nullable(),
  authentication: z.enum(["authenticated", "unauthenticated", "unknown"]),
  checkedAt: timestamp,
  capabilities: LocalAgentCapabilitiesSchema,
});
export type LocalAgentRuntimeRecord = z.infer<typeof LocalAgentRuntimeRecordSchema>;
export const LocalAgentPresenceSchema = z
  .strictObject({
    hostId: id,
    name: label,
    os: z.enum(["macos", "windows", "linux"]),
    appVersion: label,
    protocolVersion: z.literal(LOCAL_AGENT_PROTOCOL_VERSION),
    state: z.enum(["online", "offline", "revoked"]),
    lastSeenAt: timestamp,
    revokedAt: timestamp.nullable(),
    runtimes: z.array(LocalAgentRuntimeRecordSchema).max(2),
  })
  .superRefine((value, ctx) => {
    if ((value.state === "revoked") !== (value.revokedAt !== null)) {
      ctx.addIssue({ code: "custom", message: "Revoked presence requires a revocation timestamp" });
    }
    if (
      new Set(value.runtimes.map((runtime) => runtime.runtimeId)).size !== value.runtimes.length
    ) {
      ctx.addIssue({ code: "custom", message: "Duplicate runtime record" });
    }
  });
export type LocalAgentPresence = z.infer<typeof LocalAgentPresenceSchema>;

/** Canonical bytes signed by the desktop's Ed25519 device key during account pairing. */
export function localAgentPairingProofMessage(
  actor: { accountId: string; workspaceId: string },
  publicKey: string,
  value: string,
) {
  return JSON.stringify({
    purpose: "taskilo.local-agent.pair.v1",
    accountId: actor.accountId,
    workspaceId: actor.workspaceId,
    publicKey,
    timestamp: value,
  });
}

export const LocalAgentRunScopeSchema = z.strictObject({
  accountId: id,
  workspaceId: id,
  botId: id,
  conversationId: id,
  hostId: id,
  runtimeId: LocalAgentRuntimeIdSchema,
  folderGrantId: id,
  runId: id,
});
export type LocalAgentRunScope = z.infer<typeof LocalAgentRunScopeSchema>;
export const LocalAgentPolicySchema = z.strictObject({
  sandbox: z.literal("workspace-write"),
  network: z.enum(["deny", "approval"]),
  approval: z.literal("required"),
});
export const LocalAgentStartRequestSchema = z.strictObject({
  scope: LocalAgentRunScopeSchema,
  prompt: text.min(1),
  model: label.optional(),
  policy: LocalAgentPolicySchema,
});
export type LocalAgentStartRequest = z.infer<typeof LocalAgentStartRequestSchema>;
export const LocalAgentCancellationReasonSchema = z.enum([
  "user",
  "device_revoked",
  "bridge_shutdown",
  "startup_timeout",
  "inactivity_timeout",
  "approval_timeout",
  "policy_denied",
]);
export type LocalAgentCancellationReason = z.infer<typeof LocalAgentCancellationReasonSchema>;
export const LocalAgentErrorCodeSchema = z.enum([
  "cli_missing",
  "cli_non_executable",
  "cli_incompatible",
  "cli_error",
  "cli_crashed",
  "bridge_error",
  "host_offline",
  "authentication_required",
  "folder_unavailable",
  "folder_denied",
  "policy_denied",
  "approval_expired",
  "session_missing",
  "startup_timeout",
  "inactivity_timeout",
  "cancellation_timeout",
  "protocol_error",
  "output_limit",
  "interrupted",
  "user_cancelled",
]);
export type LocalAgentErrorCode = z.infer<typeof LocalAgentErrorCodeSchema>;
// No raw error message, stderr, environment, credential, or provider JSON field.
export const LocalAgentErrorSchema = z.strictObject({ code: LocalAgentErrorCodeSchema });
export type LocalAgentError = z.infer<typeof LocalAgentErrorSchema>;
export const LocalAgentRunStateSchema = z.enum([
  "queued",
  "awaiting_host",
  "starting",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export type LocalAgentRunState = z.infer<typeof LocalAgentRunStateSchema>;
const approvalDecision = z.enum(["allow", "deny"]);

export const LocalAgentEventPayloadSchemas = {
  "run.started": z.strictObject({}),
  "assistant.delta": z.strictObject({ messageId: id, text }),
  "assistant.completed": z.strictObject({ messageId: id, text }),
  "plan.updated": z.strictObject({
    steps: z
      .array(
        z.strictObject({
          text: text.min(1),
          status: z.enum(["pending", "in_progress", "completed"]),
        }),
      )
      .max(100),
  }),
  "tool.started": z.strictObject({ toolCallId: id, name: label, title: label }),
  "tool.progress": z.strictObject({ toolCallId: id, text }),
  "tool.completed": z.strictObject({
    toolCallId: id,
    outcome: z.enum(["succeeded", "failed", "denied"]),
    text,
  }),
  // Grant-relative paths only; canonical filesystem paths never cross this boundary.
  "file.changed": z.strictObject({
    path: z
      .string()
      .min(1)
      .max(4096)
      .refine(
        (path) =>
          !/^(?:[/\\]|[a-zA-Z]:)/.test(path) &&
          !path.includes("\\") &&
          !path.split("/").some((part) => part === ".." || part === "." || part === "") &&
          !Array.from(path).some(
            (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          ),
        "Expected a grant-relative path",
      ),
    change: z.enum(["created", "modified", "deleted"]),
  }),
  "approval.requested": z.strictObject({
    approvalId: id,
    action: z.enum([
      "outside_folder",
      "destructive_file",
      "shell",
      "privilege",
      "credentials",
      "external_communication",
    ]),
    summary: label,
    expiresAt: timestamp,
  }),
  "approval.resolved": z.strictObject({ approvalId: id, decision: approvalDecision, actorId: id }),
  "usage.updated": z.strictObject({
    inputTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    outputTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
  "run.warning": LocalAgentErrorSchema,
  "run.failed": LocalAgentErrorSchema,
  "run.cancelled": z.strictObject({ reason: LocalAgentCancellationReasonSchema }),
  "run.completed": z.strictObject({}),
  // Ambiguous turns must never be automatically replayed.
  "run.interrupted": LocalAgentErrorSchema,
} as const;
const eventContext = {
  runId: id,
  sequence,
  timestamp,
  hostId: id,
  runtimeId: LocalAgentRuntimeIdSchema,
};
export const LocalAgentEventContextSchema = z.strictObject(eventContext);
export type LocalAgentEventContext = z.infer<typeof LocalAgentEventContextSchema>;
function eventVariant<K extends keyof typeof LocalAgentEventPayloadSchemas>(type: K) {
  return z.strictObject({
    ...eventContext,
    type: z.literal(type),
    payload: LocalAgentEventPayloadSchemas[type],
  });
}
export const LocalAgentEventSchema = z.discriminatedUnion("type", [
  eventVariant("run.started"),
  eventVariant("assistant.delta"),
  eventVariant("assistant.completed"),
  eventVariant("plan.updated"),
  eventVariant("tool.started"),
  eventVariant("tool.progress"),
  eventVariant("tool.completed"),
  eventVariant("file.changed"),
  eventVariant("approval.requested"),
  eventVariant("approval.resolved"),
  eventVariant("usage.updated"),
  eventVariant("run.warning"),
  eventVariant("run.failed"),
  eventVariant("run.cancelled"),
  eventVariant("run.completed"),
  eventVariant("run.interrupted"),
]);
export type LocalAgentEvent = z.infer<typeof LocalAgentEventSchema>;
const envelope = {
  protocolVersion: z.literal(LOCAL_AGENT_PROTOCOL_VERSION),
  deviceId: id,
  runId: id,
  sequence,
  timestamp,
};
const cancel = z.strictObject({
  scope: LocalAgentRunScopeSchema,
  reason: LocalAgentCancellationReasonSchema,
});
const approval = z.strictObject({
  scope: LocalAgentRunScopeSchema,
  approvalId: id,
  decision: approvalDecision,
  actorId: id,
});
const clientCommand = z.discriminatedUnion("type", [
  z.strictObject({
    ...envelope,
    type: z.literal("run.start"),
    payload: LocalAgentStartRequestSchema,
  }),
  z.strictObject({ ...envelope, type: z.literal("run.cancel"), payload: cancel }),
  z.strictObject({ ...envelope, type: z.literal("approval.resolve"), payload: approval }),
]);
function matchesScope(frame: {
  deviceId: string;
  runId: string;
  payload: { scope: LocalAgentRunScope };
}) {
  return frame.deviceId === frame.payload.scope.hostId && frame.runId === frame.payload.scope.runId;
}
export const LocalAgentClientEnvelopeSchema = clientCommand.refine(
  matchesScope,
  "Envelope scope mismatch",
);
export type LocalAgentClientEnvelope = z.infer<typeof LocalAgentClientEnvelopeSchema>;
// Server supplies the native session, never the untrusted client. No filesystem path in commands.
export const LocalAgentHostCommandSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      ...envelope,
      type: z.literal("run.start"),
      payload: LocalAgentStartRequestSchema.extend({
        nativeSessionId: z.string().min(1).max(512).nullable(),
      }),
    }),
    z.strictObject({ ...envelope, type: z.literal("run.cancel"), payload: cancel }),
    z.strictObject({ ...envelope, type: z.literal("approval.resolve"), payload: approval }),
  ])
  .refine(matchesScope, "Envelope scope mismatch");
export type LocalAgentHostCommand = z.infer<typeof LocalAgentHostCommandSchema>;
// Public event envelope deliberately has no native-session metadata.
export const LocalAgentClientEventEnvelopeSchema = z
  .strictObject({
    ...envelope,
    type: z.literal("run.event"),
    payload: LocalAgentEventSchema,
  })
  .refine(
    (frame) =>
      frame.deviceId === frame.payload.hostId &&
      frame.runId === frame.payload.runId &&
      frame.sequence === frame.payload.sequence &&
      frame.timestamp === frame.payload.timestamp,
    "Event envelope mismatch",
  );
export type LocalAgentClientEventEnvelope = z.infer<typeof LocalAgentClientEventEnvelopeSchema>;
export const LocalAgentHostEnvelopeSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      ...envelope,
      type: z.literal("run.event"),
      payload: LocalAgentEventSchema,
      // Restricted server metadata piggybacks on an event, preserving its cursor.
      nativeSessionId: z.string().min(1).max(512).optional(),
    }),
    z.strictObject({
      ...envelope,
      runId: z.null(),
      type: z.literal("host.heartbeat"),
      payload: LocalAgentPresenceSchema,
    }),
  ])
  .superRefine((frame, ctx) => {
    if (
      frame.type === "run.event" &&
      (frame.deviceId !== frame.payload.hostId ||
        frame.runId !== frame.payload.runId ||
        frame.sequence !== frame.payload.sequence ||
        frame.timestamp !== frame.payload.timestamp)
    ) {
      ctx.addIssue({ code: "custom", message: "Event envelope mismatch" });
    }
    if (frame.type === "host.heartbeat" && frame.deviceId !== frame.payload.hostId) {
      ctx.addIssue({ code: "custom", message: "Presence envelope mismatch" });
    }
  });
export type LocalAgentHostEnvelope = z.infer<typeof LocalAgentHostEnvelopeSchema>;
