import { ph, t } from "@lingui/core/macro";

import type { MessageBlock } from "@rakazo/contracts";

import { isSpaceApproval, selectedAskActionLabel } from "@rakazo/core";

type AskAction = NonNullable<Extract<MessageBlock, { kind: "ask" }>["actions"]>[number];

export function formatApprovalAnswer(
  answer: string | undefined,
  actions: AskAction[] | undefined,
  approval: boolean,
): string {
  if (!answer) return t`Answered`;
  const selectedAction = actions?.find((action) => action.id === answer);
  const outcome = selectedAction?.outcome;
  if (approval && outcome === "created") return t`Created`;
  if (approval && outcome === "cancelled") return t`Cancelled`;
  if (approval && isSpaceApproval(answer, selectedAction?.label)) return t`Allowed in this space`;
  if (approval && answer === "allow") return t`Allowed once`;
  if (approval && answer === "always") return t`Always allowed`;
  if (approval && answer === "deny") return t`Denied`;
  return t`Answered: ${ph({ answer: selectedAskActionLabel(answer, actions) })}`;
}
