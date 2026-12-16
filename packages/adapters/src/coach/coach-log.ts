import { CoachLogProposal } from "@rakazo/contracts";
import { containsSecret, newClientId } from "@rakazo/core";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { canShowCoachCard } from "./coach-chat.js";
import { PROPOSE_COACH_MEAL } from "./coach-log.tool-definition.js";

export const proposeCoachLog: ToolHandler = async (ctx, call) => {
  const kind = call.name === PROPOSE_COACH_MEAL ? "meal" : "workout";
  const input = CoachLogProposal.safeParse({ ...call.args, kind });
  if (!input.success)
    return call.finish({ error: "Provide a meal with foods or a workout with completed sets." });
  if (!(await canShowCoachCard(ctx, call.name)))
    return call.finish({ error: "A private Coach chat is required." });
  if (containsSecret(input.data, ctx.secrets))
    return call.finish({ error: "Remove protected values from the draft." });

  const segments = ctx.state.reply.messageSegments;
  if (segments.some(({ kind }) => kind === "coach_log")) return call.finish({ shown: true });
  segments.push({ kind: "coach_log", id: newClientId(), proposal: input.data });
  return call.finish({ shown: true });
};
