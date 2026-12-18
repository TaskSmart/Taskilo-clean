import type { CoachSummaryBlock } from "@rakazo/contracts";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";
import { coachSummaryArgs } from "./coach-summary.tool-definition.js";

export const showCoachSummary: ToolHandler = async (ctx, call) => {
  const input = coachSummaryArgs.safeParse(call.args);
  if (!input.success) return call.finish({ error: "Choose a summary and provide its date." });

  if (!(await canShowCoachCard(ctx, call.name)))
    return call.finish({ error: "A private Coach chat is required." });

  const block: CoachSummaryBlock = { kind: "coach_summary", ...input.data };
  const segments = ctx.state.reply.messageSegments;
  if (
    !segments.some(
      (segment) =>
        segment.kind === block.kind && segment.view === block.view && segment.date === block.date,
    )
  ) {
    segments.push(block);
  }
  return call.finish({ shown: true });
};
