import type { ConnectorTool } from "@rakazo/adapter-kit";
import { CoachPlanProposal } from "@rakazo/contracts";
import * as z from "zod";

export const PROPOSE_COACH_PLAN = "propose_coach_plan";

export const coachPlanTool: ConnectorTool = {
  name: PROPOSE_COACH_PLAN,
  description:
    "Show an editable training program in a private Coach chat when the user wants a program. Include one to seven training days with exercise names, sets, reps and rest times. Honor chosen weekdays on each session (0 Sunday through 6 Saturday). Use the user's goal, equipment, experience and available time. This proposes a draft for review and does not save or activate a plan.",
  inputSchema: z.toJSONSchema(CoachPlanProposal, { io: "input" }),
  readOnly: true,
};
