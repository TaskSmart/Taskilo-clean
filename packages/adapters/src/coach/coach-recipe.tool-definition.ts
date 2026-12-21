import type { ConnectorTool } from "@rakazo/adapter-kit";
import type { CoachLogProposal } from "@rakazo/contracts";
import { CoachMenuDraft, CoachRecipeDraft } from "@rakazo/contracts";
import * as z from "zod";
import {
  PROPOSE_COACH_MEAL,
  PROPOSE_COACH_WATER,
  PROPOSE_COACH_WORKOUT,
} from "./coach-log.tool-definition.js";

export const PROPOSE_COACH_RECIPE = "propose_coach_recipe";
export const PROPOSE_COACH_MENU = "propose_coach_menu";

export const coachRecipeTool: ConnectorTool = {
  name: PROPOSE_COACH_RECIPE,
  description:
    "Show an editable recipe draft. List each ingredient with its portion for the whole recipe, use null for unknown nutrition, and give the number of servings it makes and short instructions. They review and save the draft.",
  inputSchema: z.toJSONSchema(CoachRecipeDraft, { io: "input" }),
  readOnly: true,
};

export const coachMenuTool: ConnectorTool = {
  name: PROPOSE_COACH_MENU,
  description:
    "Show an editable menu of planned meals for the dates the person asks about. Give each meal a date and a full recipe, and reuse the same recipe name for a dish that repeats. Use null for unknown nutrition. They review it, and confirming saves the recipes and planned meals.",
  inputSchema: z.toJSONSchema(CoachMenuDraft, { io: "input" }),
  readOnly: true,
};

type DraftKind = z.infer<typeof CoachLogProposal>["kind"];

const DRAFT_TOOLS = {
  meal: PROPOSE_COACH_MEAL,
  water: PROPOSE_COACH_WATER,
  workout: PROPOSE_COACH_WORKOUT,
  recipe: PROPOSE_COACH_RECIPE,
  menu: PROPOSE_COACH_MENU,
} satisfies Record<DraftKind, string>;

/** The tool that proposes a chat draft of this kind, so a card is shown only where it is offered. */
export function coachDraftTool(kind: DraftKind): string {
  return DRAFT_TOOLS[kind];
}
