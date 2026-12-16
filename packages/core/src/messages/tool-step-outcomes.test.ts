import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { blocksToAgentHistoryText } from "./attachments.js";
import { appendToolCallSegment, withToolStepOutcomes } from "./events.js";

describe("tool step outcomes", () => {
  it("counts repeated calls, keeps narration/notes and replays settled evidence", () => {
    const blocks: MessageBlock[] = [
      { kind: "text", text: "Checking." },
      {
        kind: "steps",
        steps: [
          { label: "Shell", count: 3, note: "Install package" },
          { label: "Read file", count: 1 },
        ],
      },
    ];
    const annotated = withToolStepOutcomes(blocks, [
      { label: "Shell", outcome: "succeeded" },
      { label: "Shell", outcome: "failed" },
      { label: "Shell", outcome: "stopped" },
      { label: "Read file", outcome: "succeeded" },
    ]);
    expect(annotated).toEqual([
      blocks[0],
      {
        kind: "steps",
        steps: [
          {
            label: "Shell",
            count: 3,
            note: "Install package",
            outcomes: { succeeded: 1, failed: 1, stopped: 1 },
          },
          { label: "Read file", count: 1, outcomes: { succeeded: 1 } },
        ],
      },
    ]);
    const replay = blocksToAgentHistoryText(annotated);
    expect(replay).toContain("1 succeeded");
    expect(replay).toContain("1 failed");
    expect(replay).toContain("1 stopped");
    expect(replay).toContain("Install package");
    expect(blocks[1]).not.toHaveProperty("steps.0.outcomes");
  });

  it("leaves mismatched labels or missing calls unannotated", () => {
    const blocks = appendToolCallSegment(appendToolCallSegment([], "shell"), "read_file");
    expect(withToolStepOutcomes(blocks, [{ label: "Shell", outcome: "succeeded" }])).toEqual(
      blocks,
    );
    expect(
      withToolStepOutcomes(blocks, [
        { label: "Read file", outcome: "succeeded" },
        { label: "Shell", outcome: "failed" },
      ]),
    ).toEqual(blocks);
  });

  it("recomputes outcomes without carrying stale totals and leaves a paused call unsettled", () => {
    const blocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "Shell", count: 2, outcomes: { succeeded: 2 } }] },
    ];
    expect(
      withToolStepOutcomes(blocks, [
        { label: "Shell", outcome: "failed" },
        { label: "Shell", outcome: undefined },
      ]),
    ).toEqual([{ kind: "steps", steps: [{ label: "Shell", count: 2, outcomes: { failed: 1 } }] }]);
    expect(
      withToolStepOutcomes(blocks, [
        { label: "Shell", outcome: undefined },
        { label: "Shell", outcome: undefined },
      ]),
    ).toEqual([{ kind: "steps", steps: [{ label: "Shell", count: 2 }] }]);
  });

  it("does not confuse adjacent narrative-separated calls with the same label", () => {
    const blocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "Shell", count: 1 }] },
      { kind: "text", text: "Retry." },
      { kind: "steps", steps: [{ label: "Shell", count: 1 }] },
    ];
    const annotated = withToolStepOutcomes(blocks, [
      { label: "Shell", outcome: "failed" },
      { label: "Shell", outcome: "succeeded" },
    ]);
    expect(annotated[0]).toMatchObject({ steps: [{ outcomes: { failed: 1 } }] });
    expect(annotated[2]).toMatchObject({ steps: [{ outcomes: { succeeded: 1 } }] });
  });
});
