import type { MessageBlock } from "@rakazo/contracts";

export function isSecretAskBlock(block: {
  kind: string;
  input?: string;
  approvalEffectId?: string;
}): boolean {
  return block.kind === "ask" && block.input === "secret" && !block.approvalEffectId;
}

/** A conversational question, separate from permission and protected-input requests. */
export function isQuestionAskBlock(block: MessageBlock): boolean {
  return (
    block.kind === "ask" &&
    !isSecretAskBlock(block) &&
    !block.approvalEffectId &&
    !block.instructionUpdate
  );
}

/** The letter a question card shows beside its option at `index`, so a typed "B" means that option. */
export function askOptionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

// Older cards stored the checker's diagnostic as the first line of the request details.
const LEGACY_REVIEW_FAILURES = new Set([
  "Checker failed.",
  "Checker timed out.",
  "Checker timed out or failed.",
  "Checker returned no decision.",
  "Checker could not complete the review.",
  "Checker needs model credits.",
  "Checker connection is unavailable.",
  "Checker model is unavailable.",
  "Checker could not authenticate.",
  "Checker is not set up.",
  "Checker connection could not be read.",
  "Checker request was invalid.",
  "Checker is busy.",
]);

export function approvalReviewDetail(block: Extract<MessageBlock, { kind: "ask" }>): {
  unavailable: boolean;
  detail: string | undefined;
} {
  const { detail } = block;
  if (block.approvalReviewUnavailable) return { unavailable: true, detail };
  if (block.approvalEffectId && !block.detailFormat && detail) {
    const firstLine = detail.split("\n", 1)[0];
    if (firstLine && LEGACY_REVIEW_FAILURES.has(firstLine)) {
      return { unavailable: true, detail: detail.slice(firstLine.length + 1) || undefined };
    }
  }
  return { unavailable: false, detail };
}
