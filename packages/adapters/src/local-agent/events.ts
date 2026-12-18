import type {
  LocalAgentClientEventEnvelope,
  LocalAgentEvent,
  LocalAgentEventContext,
} from "@rakazo/contracts/local-agent";
import {
  LocalAgentClientEventEnvelopeSchema,
  LocalAgentEventContextSchema,
  LocalAgentEventSchema,
  LocalAgentHostEnvelopeSchema,
} from "@rakazo/contracts/local-agent";

const contentKeys = new Set(["text", "title", "summary", "path", "name"]);
/** Provider parsers map to the public event union before calling this boundary.
 * A host-owned redactor is mandatory: it knows the local credential values and
 * sensitive paths. Raw provider objects and diagnostic fields are rejected.
 */
export function normalizeLocalAgentEvent(
  context: LocalAgentEventContext,
  candidate: unknown,
  redactText: (text: string) => string,
): LocalAgentEvent {
  const parsedContext = LocalAgentEventContextSchema.safeParse(context);
  if (
    !parsedContext.success ||
    typeof candidate !== "object" ||
    candidate === null ||
    Array.isArray(candidate)
  ) {
    throw new Error("Invalid local-agent normalized event");
  }
  // Only the type/payload pair may be supplied by a provider parser. The host
  // supplies trusted identifiers, sequence and time; parsers cannot override them.
  const keys = Object.keys(candidate);
  if (keys.length !== 2 || !keys.includes("type") || !keys.includes("payload")) {
    throw new Error("Invalid local-agent normalized event");
  }
  const parsed = LocalAgentEventSchema.safeParse({ ...candidate, ...parsedContext.data });
  if (!parsed.success) throw new Error("Invalid local-agent normalized event");
  function redact(value: unknown, key = ""): unknown {
    if (typeof value === "string" && contentKeys.has(key)) {
      try {
        return redactText(value);
      } catch {
        throw new Error("Local-agent content redaction failed");
      }
    }
    if (Array.isArray(value)) return value.map((entry) => redact(entry));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([name, entry]) => [name, redact(entry, name)]),
      );
    }
    return value;
  }
  const result = LocalAgentEventSchema.safeParse({
    ...parsed.data,
    payload: redact(parsed.data.payload),
  });
  if (!result.success) throw new Error("Invalid local-agent redacted event");
  return result.data;
}

/** Explicit projection before publishing a host event to web/mobile subscribers. */
export function toLocalAgentClientEventEnvelope(candidate: unknown): LocalAgentClientEventEnvelope {
  const parsed = LocalAgentHostEnvelopeSchema.safeParse(candidate);
  if (!parsed.success || parsed.data.type !== "run.event")
    throw new Error("Invalid local-agent host event");
  const frame = parsed.data;
  return LocalAgentClientEventEnvelopeSchema.parse({
    protocolVersion: frame.protocolVersion,
    deviceId: frame.deviceId,
    runId: frame.runId,
    sequence: frame.sequence,
    timestamp: frame.timestamp,
    type: frame.type,
    payload: frame.payload,
  });
}
