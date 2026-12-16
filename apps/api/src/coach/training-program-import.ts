import { randomUUID } from "node:crypto";
import { ClientError, parseCoachProgram } from "@rakazo/core";
import { draftCoachPlan } from "./review-plan.js";

/**
 * A pasted program as an unsaved plan for review. Deterministic and offline: no model, no write,
 * and the text and skipped lines go back to the owner only, never to a log.
 */
export async function importCoachProgram(text: string) {
  const { proposal, skipped } = parseCoachProgram(text);
  if (!proposal)
    throw new ClientError(
      "BAD_REQUEST",
      "No exercises with sets and reps were found. Write each one like Squat 3x5.",
    );
  return { plan: await draftCoachPlan(randomUUID(), proposal), skipped };
}
