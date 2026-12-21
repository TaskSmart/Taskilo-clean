import { useLingui } from "@lingui/react/macro";
import { CoachMapMessageId } from "@rakazo/chat-ui/coach-map-session";
import type { MessageBlock } from "@rakazo/contracts";
import { CoachCheckInCard } from "./coach-check-in-card";
import { NativeCoachDraftCard } from "./coach-native-draft-card";
import { CoachSummaryCard } from "./coach-summary-card";
import { NativeMenuDraftCard } from "./meals/coach-native-menu-draft";

type CoachBlock = Extract<
  MessageBlock,
  { kind: "coach_summary" | "coach_check_in" | "coach_plan" | "coach_log" }
>;

export function isCoachBlock(block: MessageBlock): block is CoachBlock {
  return (
    block.kind === "coach_summary" ||
    block.kind === "coach_check_in" ||
    block.kind === "coach_plan" ||
    block.kind === "coach_log"
  );
}

/** Coach cards render only in the owner's private chat with Coach, never in a group. */
export function CoachMessageBlock({
  block,
  message,
  chat: { botId, groupId },
}: {
  block: CoachBlock;
  message: { id: string; role: string };
  chat: { botId: string; groupId?: string | null };
}) {
  const { t } = useLingui();
  if (message.role !== "bot" || groupId) return null;
  if (block.kind === "coach_summary")
    return (
      <CoachMapMessageId.Provider value={message.id}>
        <CoachSummaryCard block={block} botId={botId} />
      </CoachMapMessageId.Provider>
    );
  if (block.kind === "coach_check_in")
    return <CoachCheckInCard block={block} botId={botId} messageId={message.id} />;
  if (message.id.startsWith("progress:")) return null;
  const kind = block.kind === "coach_plan" ? "plan" : block.proposal.kind;
  const name = "name" in block.proposal ? block.proposal.name : t`${block.proposal.ml} mL`;
  if (kind === "menu")
    return (
      <NativeMenuDraftCard botId={botId} messageId={message.id} draftId={block.id} name={name} />
    );
  return (
    <NativeCoachDraftCard
      botId={botId}
      messageId={message.id}
      draftId={block.id}
      name={name}
      kind={kind}
    />
  );
}
