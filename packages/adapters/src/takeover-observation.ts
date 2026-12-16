import { isRecord } from "@rakazo/core";

const OBSERVATIONS = new Set(["computer_observe", "browser_snapshot"]);
const HUMAN_HELP = new Set(["request_takeover", "ask_user", "message_user"]);

/** A hand-back is a report from the user, not proof of login or action completion. */
export class TakeoverObservationGate {
  constructor(private pending: boolean) {}
  requireObservation() {
    this.pending = true;
  }
  refusal(name: string): string | null {
    return this.pending && !OBSERVATIONS.has(name) && !HUMAN_HELP.has(name)
      ? "Control was returned. Obtain a fresh computer_observe or browser_snapshot before acting; do not replay an uncertain action."
      : null;
  }
  completed(name: string, result: unknown) {
    if (!OBSERVATIONS.has(name) || !isRecord(result)) return;
    const record = result;
    if (record.error || record.fallback || record.ok === false) return;
    // Image tools return an envelope; browser tools return the actual page snapshot.
    if (record.kind === "agent_tool_result") {
      const details = record.details;
      if (
        details != null &&
        (!isRecord(details) || details.error || details.fallback || details.ok === false)
      )
        return;
      if (!Array.isArray(record.content) || !record.content.some((item) => item?.type === "image"))
        return;
    } else if (typeof record.url !== "string") return;
    this.pending = false;
  }
}
