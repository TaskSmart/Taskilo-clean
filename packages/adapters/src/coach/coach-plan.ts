import { CoachPlanProposal } from "@rakazo/contracts";
import { containsSecret, newClientId } from "@rakazo/core";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";

export const proposeCoachPlan: ToolHandler = async (ctx, call) => {
  const input = CoachPlanProposal.safeParse(call.args);
  if (!input.success)
    return call.finish({
      error: "Provide training days with valid exercises, sets, reps and rest times.",
    });
  if (!(await canShowCoachCard(ctx, call.name)))
    return call.finish({ error: "A private Coach chat is required." });
  if (containsSecret(input.data, ctx.secrets))
    return call.finish({ error: "Remove protected values from the plan." });

  const segments = ctx.state.reply.messageSegments;
  if (segments.some(({ kind }) => kind === "coach_plan")) return call.finish({ shown: true });
  segments.push({ kind: "coach_plan", id: newClientId(), proposal: input.data });
  return call.finish({ shown: true });
};
