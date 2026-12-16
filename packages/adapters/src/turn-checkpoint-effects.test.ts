import { describe, expect, it } from "vitest";
import type { TurnCheckpoint } from "./runs/turn/turn-checkpoint.js";
import { turnCheckpointEffects } from "./turn-checkpoint-effects.js";

const args = { path: "notes/result.txt", content: "fixture" };
const pendingId = JSON.stringify(["pi-tool", "main", "same-id"]);
describe("checkpoint effect occurrences", () => {
  it("reserves completed identical calls and reclaims only the pending assignment once", () => {
    const first = turnCheckpointEffects("run");
    expect(first.next("write_file", args, "done")).toBe(0);
    expect(first.next("write_file", args, pendingId)).toBe(1);
    const saved = {
      messages: [],
      pendingToolCallId: "same-id",
      effectOccurrences: first.occurrences,
    } as unknown as TurnCheckpoint;
    const resumed = turnCheckpointEffects("run", saved);
    expect(resumed.next("write_file", args, pendingId)).toBe(1);
    expect(resumed.next("write_file", args, pendingId)).toBe(2);
    expect(resumed.next("write_file", args, "later")).toBe(3);
  });
  it("retains provider execution identity through renamed wire IDs", () => {
    const effects = turnCheckpointEffects("run");
    effects.next("write_file", args, pendingId);
    const saved = {
      pendingToolCallId: "same-id_2",
      effectOccurrences: effects.occurrences,
      messages: [
        {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: "same-id_2",
              providerCallId: "same-id",
              name: "write_file",
              arguments: args,
            },
          ],
        },
      ],
    } as unknown as TurnCheckpoint;
    expect(turnCheckpointEffects("run", saved).next("write_file", args, pendingId)).toBe(0);
  });
  it("releases a blocked pending assignment before a later reused execution id", () => {
    const effects = turnCheckpointEffects("run");
    effects.next("write_file", args, pendingId);
    const saved = {
      messages: [],
      pendingToolCallId: "same-id",
      effectOccurrences: effects.occurrences,
    } as unknown as TurnCheckpoint;
    const resumed = turnCheckpointEffects("run", saved);
    resumed.complete(pendingId);
    expect(resumed.next("write_file", args, pendingId)).toBe(1);
  });
  it("refuses changed canonical arguments for the saved execution", () => {
    const effects = turnCheckpointEffects("run");
    effects.next("write_file", args, pendingId);
    const saved = {
      messages: [],
      pendingToolCallId: "same-id",
      effectOccurrences: effects.occurrences,
    } as unknown as TurnCheckpoint;
    expect(() =>
      turnCheckpointEffects("run", saved).next(
        "write_file",
        { ...args, content: "changed" },
        pendingId,
      ),
    ).toThrow("arguments changed");
  });
});
