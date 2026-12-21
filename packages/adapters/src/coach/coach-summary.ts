import type { CoachSummaryBlock } from "@rakazo/contracts";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";
import { coachSummaryArgs } from "./coach-summary.tool-definition.js";

export const showCoachSummary: ToolHandler = async (ctx, call) => {
  const input = coachSummaryArgs.safeParse(call.args);
  if (!input.success) return call.finish({ error: "Choose a summary and provide its date." });

  if (!(await canShowCoachCard(ctx, call.name)))
    return call.finish({ error: "A private Coach chat is required." });

  const { view, date, map } = input.data;
  if ((view === "map") !== Boolean(map))
    return call.finish({ error: "Provide a map request only for map view." });
  if (map?.intent === "search" && !map.query)
    return call.finish({ error: "Provide a place or category to search for." });
  if (map?.intent === "directions" && Boolean(map.query) === Boolean(map.placeNumber))
    return call.finish({ error: "Provide one destination name, address, or result number." });
  const block: CoachSummaryBlock = { kind: "coach_summary", date, view, ...(map ? { map } : {}) };
  const segments = ctx.state.reply.messageSegments;
  if (
    !segments.some(
      (segment) =>
        segment.kind === block.kind &&
        segment.view === block.view &&
        segment.date === block.date &&
        segment.map?.intent === map?.intent &&
        segment.map?.kilometers === map?.kilometers &&
        segment.map?.query === map?.query &&
        segment.map?.startingPoint === map?.startingPoint &&
        segment.map?.placeNumber === map?.placeNumber,
    )
  ) {
    segments.push(block);
  }
  return call.finish({ shown: true });
};
