import type { HistoryScope, PrismaClient } from "@rakazo/db";

type Source = { role: string; threadId: string; blocks: unknown };
function appHumanSource(source: Source | null, threadId: string): boolean {
  return (
    source?.role === "user" &&
    source.threadId === threadId &&
    Array.isArray(source.blocks) &&
    source.blocks.every(
      (block: unknown) =>
        block !== null &&
        typeof block === "object" &&
        "kind" in block &&
        ["text", "file", "image"].includes(String(block.kind)),
    )
  );
}
/** Only a surviving direct human app request may broaden retrieval beyond its own thread. */
export function historyMyChatsAllowed(
  run: { trigger: string; threadId: string },
  source: Source | null,
  external: boolean,
): boolean {
  return (
    !external && ["user", "follow_up"].includes(run.trigger) && appHumanSource(source, run.threadId)
  );
}
/** Models commonly fill unused optional fields with blank values. */
export function withoutBlankHistoryFields(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).filter(
      ([, value]) => value !== null && !(typeof value === "string" && !value.trim()),
    ),
  );
}

/** Re-evaluate every cross-chat call, including resumed runs and claimed external steering. */
export async function grantHistoryScope(
  prisma: Pick<PrismaClient, "message" | "steeringMessage" | "spaceMember">,
  run: {
    id: string;
    spaceId: string;
    userId: string;
    botId: string;
    threadId: string;
    trigger: string;
    sourceMessageId: string | null;
    createdAt: Date;
  },
  scope: Omit<HistoryScope, "allowMyChats" | "searchAt">,
  crossChat: boolean,
): Promise<HistoryScope> {
  const denied = { ...scope, allowMyChats: false, searchAt: run.createdAt };
  if (
    !crossChat ||
    scope.channelId ||
    !["user", "follow_up"].includes(run.trigger) ||
    !run.sourceMessageId
  )
    return denied;
  const [source, member, steering] = await Promise.all([
    prisma.message.findFirst({
      where: { id: run.sourceMessageId, threadId: run.threadId },
      select: { role: true, threadId: true, blocks: true },
    }),
    prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
      select: { id: true },
    }),
    prisma.steeringMessage.findMany({
      where: { runId: run.id, botId: run.botId },
      select: {
        originTrigger: true,
        message: { select: { role: true, threadId: true, blocks: true } },
      },
    }),
  ]);
  if (!member || !historyMyChatsAllowed(run, source, false)) return denied;
  if (
    steering.some(
      (item) =>
        (item.originTrigger !== null && !["user", "follow_up"].includes(item.originTrigger)) ||
        !appHumanSource(item.message, run.threadId),
    )
  )
    return denied;
  return { ...denied, allowMyChats: true };
}
