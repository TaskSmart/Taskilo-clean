import { CoachLogProposal } from "@rakazo/contracts";
import { containsSecret, newClientId } from "@rakazo/core";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";
import { PROPOSE_COACH_MEAL, PROPOSE_COACH_WATER } from "./coach-log.tool-definition.js";

export const proposeCoachLog: ToolHandler = async (ctx, call) => {
  const kind =
    call.name === PROPOSE_COACH_MEAL
      ? "meal"
      : call.name === PROPOSE_COACH_WATER
        ? "water"
        : "workout";
  const input = CoachLogProposal.safeParse({ ...call.args, kind });
  if (!input.success)
    return call.finish({
      error:
        kind === "water"
          ? "Provide the volume of one drink in whole milliliters (1 to 5000)."
          : "Provide a meal with foods or a workout with completed sets.",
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
