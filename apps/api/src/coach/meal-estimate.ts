import type { AgentInputImage } from "@rakazo/adapter-kit";
import type { Actor, RpcInput, RpcOutput } from "@rakazo/contracts";
import { CoachMealEstimate as EstimateSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { CoachModel } from "./coach-model.js";
import { coachMealEstimateInstructions } from "./meal-estimate.prompt.js";

export type CoachMealEstimate = (
  actor: Actor,
  input: RpcInput<"coach/mealEstimate">,
  signal?: AbortSignal,
) => Promise<RpcOutput<"coach/mealEstimate">>;

export function mealPhoto(encoded: string): AgentInputImage {
  const data = Buffer.from(encoded, "base64");
  if (
    data.toString("base64") !== encoded ||
    data.length < 4 ||
    data[0] !== 0xff ||
    data[1] !== 0xd8 ||
    data[2] !== 0xff ||
    data.at(-2) !== 0xff ||
    data.at(-1) !== 0xd9
  ) {
    throw new ClientError("BAD_REQUEST", "Choose a valid JPEG photo.");
  }
  return { name: "meal.jpg", mimeType: "image/jpeg", data };
}

export function createCoachMealEstimate(run: CoachModel): CoachMealEstimate {
  return (actor, input, signal) =>
    run(actor, input.botId, {
      operation: "meal",
      instructions: coachMealEstimateInstructions,
      input: { description: input.description },
      image: input.photo ? mealPhoto(input.photo) : undefined,
      schema: EstimateSchema,
      failure: "Coach couldn’t estimate this meal. Try again or enter it manually.",
      signal,
    });
}
