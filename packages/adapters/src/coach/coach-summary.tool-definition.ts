import type { ConnectorTool } from "@rakazo/adapter-kit";
import { CoachMapRequest, CoachSummaryView } from "@rakazo/contracts";
import * as z from "zod";

export const SHOW_COACH_SUMMARY = "show_coach_summary";

export const coachSummaryArgs = z.object({
  view: CoachSummaryView,
  date: z.iso.date(),
  map: CoachMapRequest.optional(),
});

export const coachSummaryTool: ConnectorTool = {
  name: SHOW_COACH_SUMMARY,
  description:
    "Show a private Coach card. Use the requested date and specific view for saved measurements, nutrition, workouts, hydration, health or training. For maps set view to map. Use position for current location, search with map.query for places, walk or run with optional map.kilometers for a loop, directions with map.query for a walking route to a name or address, or route_steps to show the last route's walking instructions. For an ordinal follow-up such as the second result, use directions and set map.placeNumber instead of map.query. Set map.startingPoint only for a starting location named by the user. The app obtains location and displays map results privately.",
  inputSchema: z.toJSONSchema(coachSummaryArgs, {
    io: "input",
    override({ jsonSchema }) {
      if (jsonSchema.format === "date") {
        delete jsonSchema.pattern;
        jsonSchema.description = "Local calendar date as YYYY-MM-DD";
      }
    },
  }),
  readOnly: true,
};
