import type { ConnectorTool } from "@rakazo/adapter-kit";
import { CoachMealDraft, CoachWaterDraft, CoachWorkoutDraft } from "@rakazo/contracts";
import * as z from "zod";

export const PROPOSE_COACH_WATER = "propose_coach_water";
export const PROPOSE_COACH_MEAL = "propose_coach_meal";
export const PROPOSE_COACH_WORKOUT = "propose_coach_workout";

export const coachWaterTool: ConnectorTool = {
  name: PROPOSE_COACH_WATER,
  description:
    "Draft one drink of plain water for the person to review and save. Convert the reported volume to whole milliliters. Ask for the amount or container size if unclear. Include a date only if specified.",
  inputSchema: z.toJSONSchema(CoachWaterDraft, { io: "input" }),
  readOnly: true,
};

export const coachMealTool: ConnectorTool = {
  name: PROPOSE_COACH_MEAL,
  description:
    "Show an editable meal draft for food the person reports eating. Exclude plain water. List the foods and portions, and use null for unknown nutrition. Include a date only if they specify a calendar date, and a 24-hour time only if they say when they ate. They review and save the draft.",
  inputSchema: z.toJSONSchema(CoachMealDraft, { io: "input" }),
  readOnly: true,
};

export const coachWorkoutTool: ConnectorTool = {
  name: PROPOSE_COACH_WORKOUT,
  description:
    "Show an editable draft of a completed strength workout. Add an item to sets for each completed set, with exerciseName, reps and kg. Ask for missing repetitions. Convert reported load to kilograms, or use null when unknown. Include a date only if the person specifies a calendar date. They review and save the draft.",
  inputSchema: z.toJSONSchema(CoachWorkoutDraft, { io: "input" }),
  readOnly: true,
};
