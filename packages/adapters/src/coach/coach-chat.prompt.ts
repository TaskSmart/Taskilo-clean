import type { CoachUnits } from "@rakazo/contracts";
import { PROPOSE_COACH_MEAL, PROPOSE_COACH_WORKOUT } from "./coach-log.tool-definition.js";
import { PROPOSE_COACH_PLAN } from "./coach-plan.tool-definition.js";
import { coachRecipeInstructions } from "./coach-recipe.prompt.js";
import { SHOW_COACH_SUMMARY } from "./coach-summary.tool-definition.js";

const COACH_TOOLS = [
  PROPOSE_COACH_PLAN,
  PROPOSE_COACH_MEAL,
  PROPOSE_COACH_WORKOUT,
  SHOW_COACH_SUMMARY,
];

export function offersCoachTools(tools: readonly { name: string }[]): boolean {
  return tools.some(({ name }) => COACH_TOOLS.includes(name));
}

export function coachChatInstructions(
  tools: readonly { name: string }[],
  units: CoachUnits = "metric",
): string {
  const offered = new Set(tools.map(({ name }) => name));
  return [
    units === "imperial" && offersCoachTools(tools)
      ? "This person reads Coach in pounds, miles and inches, so use those in replies. Tool inputs stay in kilograms, kilometers and centimeters."
      : "",
    offered.has(PROPOSE_COACH_PLAN)
      ? "When someone asks you to create or revise a training program, call propose_coach_plan to give them a draft they can open and activate."
      : "",
    offered.has(PROPOSE_COACH_MEAL)
      ? "When someone asks to log food they ate, call propose_coach_meal for their review."
      : "",
    offered.has(PROPOSE_COACH_WORKOUT)
      ? "When someone asks to log a completed strength workout, call propose_coach_workout for their review."
      : "",
    ...coachRecipeInstructions(offered),
    offered.has(SHOW_COACH_SUMMARY)
      ? "Use show_coach_summary when asked about saved nutrition or training progress. The app reads the current records."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
