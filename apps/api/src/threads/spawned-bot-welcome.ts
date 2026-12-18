import type { Actor, MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@rakazo/db";
import type { ThreadTarget } from "./thread-target.js";

export async function createSpawnedBotWelcome(
  prisma: PrismaClient,
  actor: Actor,
  target: ThreadTarget,
): Promise<number | null> {
  if (target.kind !== "bot" || !target.bot.spawnKey || target.bot.thread?.nextMessageSeq !== 1) {
    return null;
  }

  const { bot, botId, threadId } = target;
  const { spaceId } = actor;
  const blocks: MessageBlock[] = [
    {
      kind: "text",
      text: [`Hi, I’m ${bot.name}.`, bot.description.trim(), "What would you like to start with?"]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];

  return withTransactionRetry(() =>
    prisma.$transaction(async (tx) => {
      // Serialize with the first send and other opens. The sole message must be the spawn note.
      const [unstarted] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM threads
        WHERE id = ${threadId} AND "spaceId" = ${spaceId} AND "nextMessageSeq" = 1
        FOR UPDATE`;
      if (!unstarted) return null;
      const creationNote = await tx.message.findFirst({
        where: { threadId, seq: 0, role: "system", runId: { not: null } },
        select: { id: true },
      });
      if (!creationNote) return null;

      const message = await createThreadMessageInTransaction(tx, {
        threadId,
        botId,
        role: "bot",
        blocks,
        markUnread: false,
      });
      const event = await appendEventInTransaction(tx, {
        spaceId,
        threadId,
        botId,
        type: "thread.message.created",
        payload: { messageId: message.id, seq: message.seq, role: "bot", blocks },
      });
      return event.seq;
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );
}
