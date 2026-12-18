import type { ConnectorTool } from "@rakazo/adapter-kit";
import { CoachSummaryView } from "@rakazo/contracts";
import * as z from "zod";

export const SHOW_COACH_SUMMARY = "show_coach_summary";

export const coachSummaryArgs = z.object({ view: CoachSummaryView, date: z.iso.date() });

export const coachSummaryTool: ConnectorTool = {
  name: SHOW_COACH_SUMMARY,
  description:
    "Show the owner's saved Coach records when asked about calorie intake or workout progress. Use nutrition for one day or training for the seven days ending on date. Resolve the date in the person's local time. The app displays the authorized figures directly. Reply briefly and leave measurements to the card.",
  inputSchema: z.toJSONSchema(coachSummaryArgs, { io: "input" }),
  readOnly: true,
};
