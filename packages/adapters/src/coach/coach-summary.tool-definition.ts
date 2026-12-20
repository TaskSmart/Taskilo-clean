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
    "Read saved records for the requested local date and show their private card. Use the specific measurement for a single reading, such as steps. Use nutrition for foods eaten, meals, portions and calories, health for the daily overview, workouts for completed workouts and activity, hydration for water totals, a specific metric for other readings, or training for seven days of progress ending on date. For current position, nearby places or a walking or running route use view map and set map.intent. Only include map.kilometers for a requested route distance. The app requests permission and displays results privately.",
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
