import type { MessageBlock } from "@rakazo/contracts";
import { CoachMessageBlock, isCoachBlock } from "../coach/coach-message-block";
import { NativeSkillDraftCard } from "./skill-draft-card";

type CardBlock = Extract<
  MessageBlock,
  { kind: "coach_summary" | "coach_check_in" | "coach_plan" | "coach_log" | "skill_draft" }
>;

/** Blocks drawn as a card of their own, such as a draft waiting for review. */
export function isCardBlock(block: MessageBlock): block is CardBlock {
  return isCoachBlock(block) || block.kind === "skill_draft";
}

export function CardMessageBlock({
  block,
  message,
  chat,
}: {
  block: CardBlock;
  message: { id: string; role: string };
  chat: { botId: string; groupId?: string | null };
}) {
  if (block.kind === "skill_draft") return <NativeSkillDraftCard block={block} />;
  return <CoachMessageBlock block={block} message={message} chat={chat} />;
}
