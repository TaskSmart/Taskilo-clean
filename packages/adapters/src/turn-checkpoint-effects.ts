import { toolEffectIdempotencyKey } from "@rakazo/core/node/approval-effect-key";
import { providerToolCallId, runToolCallIds } from "./runs/turn/tool-call-ids.js";
import type { TurnCheckpoint } from "./runs/turn/turn-checkpoint.js";

/** Counts are executor assignments, not model wire IDs (which providers may reuse). */
export function turnCheckpointEffects(runId: string, saved?: TurnCheckpoint) {
  const counts = new Map<string, number>();
  const occurrences = [...(saved?.effectOccurrences ?? [])];
  for (const { fingerprint, occurrence } of occurrences)
    counts.set(fingerprint, Math.max(counts.get(fingerprint) ?? 0, occurrence + 1));
  const pendingId = saved
    ? JSON.stringify([
        "pi-tool",
        "main",
        providerToolCallId(runToolCallIds(saved.messages).provider, saved.pendingToolCallId),
      ])
    : undefined;
  let pending = occurrences.findLast((item) => item.executionId === pendingId);
  return {
    occurrences,
    complete(executionId: string) {
      if (pending?.executionId === executionId) pending = undefined;
    },
    next(toolName: string, args: Record<string, unknown>, executionId: string) {
      const fingerprint = toolEffectIdempotencyKey(runId, toolName, args);
      if (pending?.executionId === executionId) {
        const previous = pending;
        pending = undefined;
        if (previous.fingerprint !== fingerprint) throw new Error("Paused tool arguments changed");
        return previous.occurrence;
      }
      const occurrence = counts.get(fingerprint) ?? 0;
      occurrences.push({ executionId, fingerprint, occurrence });
      counts.set(fingerprint, occurrence + 1);
      return occurrence;
    },
  };
}
