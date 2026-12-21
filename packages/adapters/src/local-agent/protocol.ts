import type {
  LocalAgentClientEnvelope,
  LocalAgentHostCommand,
  LocalAgentHostEnvelope,
  LocalAgentPresence,
  LocalAgentRunScope,
} from "@rakazo/contracts/local-agent";
import {
  LOCAL_AGENT_MAX_FRAME_BYTES,
  LOCAL_AGENT_OFFLINE_TIMEOUT_MS,
  LocalAgentClientEnvelopeSchema,
  LocalAgentHostCommandSchema,
  LocalAgentHostEnvelopeSchema,
} from "@rakazo/contracts/local-agent";

export class LocalAgentProtocolError extends Error {
  constructor(
    readonly code: "invalid_message" | "scope_mismatch" | "replay" | "stale" | "revoked",
  ) {
    super(`Local-agent protocol rejected: ${code}`);
    this.name = "LocalAgentProtocolError";
  }
}

function decode(raw: string): unknown {
  if (
    raw.length > LOCAL_AGENT_MAX_FRAME_BYTES ||
    new TextEncoder().encode(raw).length > LOCAL_AGENT_MAX_FRAME_BYTES
  ) {
    throw new LocalAgentProtocolError("invalid_message");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new LocalAgentProtocolError("invalid_message");
  }
}
export function parseLocalAgentClientEnvelope(raw: string): LocalAgentClientEnvelope {
  const result = LocalAgentClientEnvelopeSchema.safeParse(decode(raw));
  if (!result.success) throw new LocalAgentProtocolError("invalid_message");
  return result.data;
}
export function parseLocalAgentHostCommand(raw: string): LocalAgentHostCommand {
  const result = LocalAgentHostCommandSchema.safeParse(decode(raw));
  if (!result.success) throw new LocalAgentProtocolError("invalid_message");
  return result.data;
}
export function parseLocalAgentHostEnvelope(raw: string): LocalAgentHostEnvelope {
  const result = LocalAgentHostEnvelopeSchema.safeParse(decode(raw));
  if (!result.success) throw new LocalAgentProtocolError("invalid_message");
  return result.data;
}

/** Additional checks after transport authentication and server-side grant lookup.
 * Persist lastSequence atomically with accepting the command. It is a separate
 * cursor from bridge output events. This function never executes or retries work.
 */
export function validateLocalAgentCommand(
  command: LocalAgentHostCommand,
  context: {
    scope: LocalAgentRunScope;
    lastSequence: number;
    revoked: boolean;
    now: number;
    maxAgeMs?: number;
  },
): LocalAgentHostCommand {
  const parsed = LocalAgentHostCommandSchema.safeParse(command);
  if (!parsed.success) throw new LocalAgentProtocolError("invalid_message");
  if (context.revoked) throw new LocalAgentProtocolError("revoked");
  const frame = parsed.data;
  const expected = context.scope;
  for (const key of Object.keys(expected) as (keyof LocalAgentRunScope)[]) {
    if (frame.payload.scope[key] !== expected[key])
      throw new LocalAgentProtocolError("scope_mismatch");
  }
  if (
    !Number.isSafeInteger(context.lastSequence) ||
    context.lastSequence < 0 ||
    frame.sequence <= context.lastSequence
  ) {
    throw new LocalAgentProtocolError("replay");
  }
  const age = context.now - Date.parse(frame.timestamp);
  const maxAge = context.maxAgeMs ?? 60_000;
  if (
    !Number.isFinite(age) ||
    !Number.isFinite(maxAge) ||
    maxAge < 0 ||
    age > maxAge ||
    age < -5_000
  ) {
    throw new LocalAgentProtocolError("stale");
  }
  return frame;
}

export function localAgentPresenceState(
  presence: LocalAgentPresence,
  now: number,
): LocalAgentPresence["state"] {
  if (presence.state === "revoked" || presence.revokedAt !== null) return "revoked";
  const age = now - Date.parse(presence.lastSeenAt);
  if (
    presence.state === "offline" ||
    !Number.isFinite(age) ||
    age < -5_000 ||
    age >= LOCAL_AGENT_OFFLINE_TIMEOUT_MS
  )
    return "offline";
  return "online";
}
