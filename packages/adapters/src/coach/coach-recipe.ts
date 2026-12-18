import { CoachLogProposal } from "@rakazo/contracts";
import { containsSecret, newClientId } from "@rakazo/core";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";
import { PROPOSE_COACH_RECIPE } from "./coach-recipe.tool-definition.js";

/** Shows a drafted recipe or menu as a review card; nothing is saved until the person confirms. */
export const proposeCoachRecipe: ToolHandler = async (ctx, call) => {
  const kind = call.name === PROPOSE_COACH_RECIPE ? "recipe" : "menu";
  const input = CoachLogProposal.safeParse({ ...call.args, kind });
  if (!input.success)
    return call.finish({
      error:
        kind === "recipe"
          ? "Provide a recipe with ingredients, servings and instructions."
          : "Provide a menu with dated meals, each with a recipe.",
    });
  if (!(await canShowCoachCard(ctx, call.name)))
    return call.finish({ error: "A private Coach chat is required." });
  if (containsSecret(input.data, ctx.secrets))
    return call.finish({ error: "Remove protected values from the draft." });

  const segments = ctx.state.reply.messageSegments;
  if (segments.some((segment) => segment.kind === "coach_log" && segment.proposal.kind === kind))
    return call.finish({ shown: true });
  segments.push({ kind: "coach_log", id: newClientId(), proposal: input.data });
  return call.finish({ shown: true });
};
