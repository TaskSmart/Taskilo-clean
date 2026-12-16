import type {
  Actor,
  CoachDraftStatus,
  CoachPayload,
  CoachPlanOutcome,
  MessageBlock,
} from "@rakazo/contracts";
import {
  COACH_ACTIVE_PLAN_ID,
  COACH_DRAFT_TTL_MS,
  CoachLogBlock,
  CoachPlanBlock,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  loadSpaceContentKeys,
  readMessageBlocks,
  requireCoach,
} from "@rakazo/db";

type Db = PrismaClient | Prisma.TransactionClient;
type DraftKind = "coach_log" | "coach_plan";

function parseDraft(block: MessageBlock) {
  if (block.kind === "coach_log") {
    const parsed = CoachLogBlock.safeParse(block);
    return parsed.success ? parsed.data : null;
  }
  if (block.kind === "coach_plan") {
    const parsed = CoachPlanBlock.safeParse(block);
    return parsed.success ? parsed.data : null;
  }
  return null;
}

export type CoachDraftRef = { botId: string; messageId: string; draftId?: string };

/**
 * One draft card in the owner's own private Coach chat. Another person's, a group's or a
 * channel's message reads as missing, so a stale card cannot act in another account or Space.
 * A message can hold several cards, so the card is chosen by its id; a request without one
 * (an older client) is answered only when the message holds a single draft.
 */
export async function readCoachDraft(
  db: Db,
  actor: Actor,
  { botId, messageId, draftId }: CoachDraftRef,
  kind?: DraftKind,
) {
  const message = await db.message.findFirst({
    where: {
      id: messageId,
      role: "bot",
      botId,
      thread: {
        botId,
        spaceId: actor.spaceId,
        userId: actor.userId,
        groupId: null,
        externalConversationId: null,
      },
    },
    select: { id: true, threadId: true, blocks: true, createdAt: true },
  });
  if (!message) return null;
  const stored = readMessageBlocks(message);
  if (!stored.intact) return null;
  const drafts = stored.blocks.flatMap((entry) => {
    const draft = parseDraft(entry);
    return draft ? [{ message, draft, entry }] : [];
  });
  const found = draftId
    ? drafts.find(({ draft }) => draft.id === draftId)
    : drafts.length === 1
      ? drafts[0]
      : undefined;
  return found && (!kind || found.draft.kind === kind) ? found : null;
}

export type CoachDraft = NonNullable<Awaited<ReturnType<typeof readCoachDraft>>>;

function expired({ message }: CoachDraft, now: Date) {
  return now.getTime() - message.createdAt.getTime() > COACH_DRAFT_TTL_MS;
}

/** The record a saved draft points at: its own id, or the active plan it became. */
export function coachDraftRecordId({ draft }: CoachDraft) {
  return draft.outcome?.status === "saved" ? draft.outcome.recordId : draft.id;
}

/**
 * The card's state from the server's records, never from the client. A record saved under the
 * draft's id without an outcome still counts as saved. The active plan is one record that every
 * activation rewrites, so a receipt for it is current only while that record keeps the exact
 * revision the draft confirmed.
 */
type StoredRow = { id: string; revision: number } | null;

/**
 * Whether a saved receipt still names the row it saved. The active plan is one slot that later
 * plans replace, so its receipt is current only at the same row and revision; a receipt from
 * before rows were recorded cannot prove that and counts as replaced.
 */
function receiptIsCurrent(outcome: Extract<CoachPlanOutcome, { status: "saved" }>, row: StoredRow) {
  if (!row) return false;
  if (outcome.recordId === COACH_ACTIVE_PLAN_ID)
    return outcome.rowId === row.id && outcome.revision === row.revision;
  return !outcome.rowId || outcome.rowId === row.id;
}

export function coachDraftStatus(
  found: CoachDraft,
  row: StoredRow,
  now = new Date(),
): CoachDraftStatus {
  const { outcome } = found.draft;
  if (outcome?.status === "cancelled") return "cancelled";
  if (outcome?.status === "saved") {
    if (receiptIsCurrent(outcome, row)) return "saved";
    return outcome.recordId === COACH_ACTIVE_PLAN_ID ? "superseded" : "removed";
  }
  if (row) return "saved";
  return expired(found, now) ? "expired" : "open";
}

async function writeOutcome(
  tx: Prisma.TransactionClient,
  actor: Actor,
  botId: string,
  found: CoachDraft,
  outcome: CoachPlanOutcome,
) {
  const edited = changeMessageBlocks(found.message, (block) =>
    block === found.entry ? { ...found.draft, outcome } : block,
  );
  if (!edited) return null;
  await tx.message.update({ where: { id: found.message.id }, data: { blocks: edited.stored } });
  return appendEventInTransaction(tx, {
    spaceId: actor.spaceId,
    threadId: found.message.threadId,
    botId,
    type: "thread.message.updated",
    payload: { messageId: found.message.id, role: "bot", blocks: edited.blocks },
  });
}

async function lockDraft(tx: Prisma.TransactionClient, messageId: string) {
  await tx.$queryRaw`SELECT id FROM messages WHERE id = ${messageId} FOR UPDATE`;
}

/**
 * Checks inside the save's transaction that the chat draft may still be confirmed. The returned
 * function writes the saved record and its exact revision onto the card, so a correction moves
 * the receipt to the new revision. An activated plan also keeps the plan as confirmed. A
 * discarded or expired draft saves nothing, and a plan receipt whose activation was superseded
 * cannot be pointed at whatever plan is active now.
 */
export async function confirmCoachDraft(
  tx: Prisma.TransactionClient,
  actor: Actor,
  input: CoachDraftRef & { id: string; kind: string },
) {
  await lockDraft(tx, input.messageId);
  const found = await readCoachDraft(tx, actor, input);
  // Read after the lock: a save of the same draft that committed meanwhile is visible here.
  const current = await readStoredRow(tx, actor, input.id);
  if (!found) throw new ClientError("NOT_FOUND", "This draft is unavailable.");
  const { draft } = found;
  const kind = draft.kind === "coach_plan" ? "plan" : draft.proposal.kind;
  const matches =
    input.id === draft.id ||
    (draft.kind === "coach_plan" && input.id === COACH_ACTIVE_PLAN_ID) ||
    (draft.outcome?.status === "saved" && draft.outcome.recordId === input.id);
  if (!matches || input.kind !== kind)
    throw new ClientError("BAD_REQUEST", "This save does not match the draft.");
  if (draft.outcome?.status === "cancelled")
    throw new ClientError("CONFLICT", "This draft was discarded. Ask Coach for a new one.");
  // Only a record saved under this draft's own id shows it was saved before receipts existed.
  const savedBefore = input.id === draft.id && current !== null;
  if (!draft.outcome && !savedBefore && expired(found, new Date()))
    throw new ClientError("CONFLICT", "This draft expired. Ask Coach for a new one.");
  if (
    draft.outcome?.status === "saved" &&
    draft.outcome.recordId === input.id &&
    !receiptIsCurrent(draft.outcome, current)
  )
    throw new ClientError(
      "CONFLICT",
      input.id === COACH_ACTIVE_PLAN_ID
        ? "This plan has changed since. Open the active plan."
        : "This entry was deleted. Ask Coach for a new one.",
    );
  return async (
    saved: { recordId: string; rowId: string; revision: number; date: string },
    entry: CoachPayload,
  ) => {
    const { outcome } = draft;
    if (
      outcome?.status === "saved" &&
      outcome.recordId === saved.recordId &&
      outcome.rowId === saved.rowId &&
      outcome.revision === saved.revision &&
      outcome.date === saved.date
    )
      return null;
    const plan = saved.recordId === COACH_ACTIVE_PLAN_ID && entry.kind === "plan" ? entry : null;
    return writeOutcome(tx, actor, input.botId, found, {
      status: "saved",
      ...saved,
      at: new Date().toISOString(),
      ...(plan ? { plan } : {}),
    });
  };
}

function readStoredRow(db: Db, actor: Actor, recordId: string): Promise<StoredRow> {
  return db.coachRecord.findUnique({
    where: {
      spaceId_userId_recordId: { spaceId: actor.spaceId, userId: actor.userId, recordId },
    },
    select: { id: true, revision: true },
  });
}

export async function cancelCoachDraft(prisma: PrismaClient, actor: Actor, ref: CoachDraftRef) {
  const { botId, messageId } = ref;
  await requireCoach(prisma, actor, botId);
  await loadSpaceContentKeys(prisma, actor.spaceId);
  return prisma.$transaction(async (tx) => {
    await lockDraft(tx, messageId);
    const found = await readCoachDraft(tx, actor, ref);
    if (!found) throw new ClientError("NOT_FOUND", "This draft is unavailable.");
    const record = await readStoredRow(tx, actor, coachDraftRecordId(found));
    const status = coachDraftStatus(found, record);
    if (status !== "open") return { status, event: null };
    const event = await writeOutcome(tx, actor, botId, found, {
      status: "cancelled",
      at: new Date().toISOString(),
    });
    return { status: "cancelled" as const, event };
  });
}
