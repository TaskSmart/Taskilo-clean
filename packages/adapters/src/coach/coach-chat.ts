import type { CoachUnits, MessageBlock } from "@rakazo/contracts";
import { COACH_PREFERENCES_RECORD_ID, CoachPreferences } from "@rakazo/contracts";
import type { Message, PrismaClient, Run, Thread } from "@rakazo/db";
import { canOpenCoach, mayBeChannelMessage, readJsonColumn } from "@rakazo/db";
import type { RunContext } from "../runs/assembly/run-context.js";

export async function privateCoachChatAvailable(
  prisma: PrismaClient,
  run: Pick<Run, "botId" | "spaceId" | "userId" | "trigger" | "threadId" | "sourceMessageId">,
  thread: Pick<Thread, "id" | "botId" | "userId" | "groupId" | "externalConversationId">,
  source: Pick<Message, "id" | "role" | "threadId" | "authorUserId" | "blocks"> | null,
) {
  return Boolean(
    (run.trigger === "user" || run.trigger === "follow_up") &&
      run.threadId === thread.id &&
      thread.botId === run.botId &&
      thread.userId === run.userId &&
      !thread.groupId &&
      !thread.externalConversationId &&
      source?.role === "user" &&
      source.authorUserId === run.userId &&
      source.id === run.sourceMessageId &&
      source.threadId === thread.id &&
      !mayBeChannelMessage(source) &&
      (await canOpenCoach(prisma, run, run.botId)),
  );
}

/** The units the owner reads Coach in, as their clients show them: metric unless they chose otherwise. */
export async function coachOwnerUnits(
  prisma: PrismaClient,
  owner: Pick<Run, "spaceId" | "userId">,
): Promise<CoachUnits> {
  const row = await prisma.coachRecord.findUnique({
    where: {
      spaceId_userId_recordId: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        recordId: COACH_PREFERENCES_RECORD_ID,
      },
    },
    select: { id: true, content: true },
  });
  if (!row) return "metric";
  const where = { table: "CoachRecord", column: "content", id: row.id };
  return readJsonColumn(CoachPreferences, row.content, where, { fallback: {} }).units ?? "metric";
}

export async function canShowCoachCard(ctx: RunContext, tool: string) {
  if (ctx.source.voiceCall || !ctx.tools.builtins.some(({ name }) => name === tool)) return false;
  const { prisma } = ctx.deps;
  const source = ctx.run.sourceMessageId
    ? await prisma.message.findUnique({
        where: { id: ctx.run.sourceMessageId },
        select: { id: true, role: true, threadId: true, authorUserId: true, blocks: true },
      })
    : null;
  return (
    (await privateCoachChatAvailable(prisma, ctx.run, ctx.thread, source)) &&
    !(await ctx.trust.receivedOutsideMessage())
  );
}

/**
 * A reply's draft, plan and summary cards, followed by what a client too old to show them says in
 * their place, as the check-ins do. Current clients leave that line out.
 */
export function withCoachCardFallback(blocks: MessageBlock[]): MessageBlock[] {
  const text = fallbackText(blocks);
  return text ? [...blocks, { kind: "text", text, fallback: true }] : blocks;
}

function fallbackText(blocks: MessageBlock[]): string | null {
  const cards = blocks.filter((block) => block.kind === "coach_plan" || block.kind === "coach_log");
  const [only, ...more] = cards;
  if (only) {
    const subject = more.length
      ? "drafts are"
      : `${only.kind === "coach_plan" ? "plan" : only.proposal.kind} is`;
    return `Your ${subject} ready to review.`;
  }
  const summaries = blocks.filter((block) => block.kind === "coach_summary");
  const [summary, ...others] = summaries;
  if (!summary) return null;
  if (summaries.some((s) => s.map)) return "Open the latest app to use the map.";
  const subject =
    summary.view === "nutrition" || summary.view === "training" ? summary.view : "health";
  return others.length ? "Your summaries are ready." : `Your ${subject} summary is ready.`;
}
