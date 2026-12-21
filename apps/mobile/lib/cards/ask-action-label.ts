import { t } from "@lingui/core/macro";

import { isSpaceApproval } from "@rakazo/core";

export type AskAction = { id: string; label: string; outcome?: "created" | "cancelled" };

export function askActionLabel(
  action: AskAction,
  { approval, site }: { approval: boolean; site?: string },
): string {
  if (!approval) return action.label;
  if (action.outcome === "created") return t`Create space`;
  if (action.outcome === "cancelled") return t`Cancel`;
  if (isSpaceApproval(action.id, action.label)) return t`Allow in this space`;
  // The server's label when approving makes the change itself, as replacing another bot's instructions.
  if (action.id === "allow" && action.label === "Apply now") return t`Apply now`;
  if (action.id === "allow") return t`Allow once`;
  if (action.id === "always") return site ? t`Always allow ${site}` : t`Always allow this tool`;
  if (action.id === "deny") return t`Deny`;
  return action.label;
}
