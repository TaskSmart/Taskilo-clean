import type { BackgroundJobPayloads, JobPublisher } from "@rakazo/adapter-kit";
import { coachFollowUpJob } from "@rakazo/adapter-kit";
import type {
  Actor,
  CoachCheckInBlock,
  CoachReminderChoices,
  CoachSummaryBlock,
  MessageBlock,
} from "@rakazo/contracts";
import { CoachPayload, CoachReminderSettings } from "@rakazo/contracts";
import {
  ClientError,
  coachMealWindow,
  coachQuietAt,
  defaultCoachReminders,
  validTimezoneOrUtc,
  wallClock,
  zonedDateTime,
} from "@rakazo/core";
import type { CoachReminder, Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  accountDeactivated,
  appendEventInTransaction,
  canOpenCoach,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  JsonColumnMismatchError,
  loadSpaceContentKeys,
  readJsonColumn,
  readMessageBlocks,
  reportJsonColumnOnce,
  requireCoach,
} from "@rakazo/db";

type Owner = Pick<Actor, "spaceId" | "userId">;
type Db = Prisma.TransactionClient | PrismaClient;
const MAX_SCHEDULE_DELAY_MS = 90 * 60_000;
const DAY_MS = 86_400_000;
const ledgerKinds = ["meal", "workout", "cardio", "steps", "check_in"] as const;

function readSettings(row: CoachReminder) {
  return readJsonColumn(
    CoachReminderSettings,
    row.settings,
    { table: "coach_reminders", column: "settings", id: row.botId },
    "reject",
  );
}

/** The owner's settings, the defaults before they chose any, or null when they cannot be read. */
async function deliverySettings(db: Db, owner: Owner, botId: string) {
  const row = await db.coachReminder.findFirst({ where: { ...owner, botId } });
  if (!row) return defaultCoachReminders();
  try {
    return readSettings(row);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("Coach reminder settings are invalid", error.row);
    return null;
  }
}

export async function ownerTimezone(db: Db, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return validTimezoneOrUtc(user?.timezone ?? "UTC");
}

export async function getCoachReminders(prisma: PrismaClient, actor: Actor, botId: string) {
  await requireCoach(prisma, actor, botId);
  const row = await prisma.coachReminder.findFirst({
    where: { botId, spaceId: actor.spaceId, userId: actor.userId },
  });
  return row ? readSettings(row) : defaultCoachReminders();
}

export async function saveCoachReminders(
  prisma: PrismaClient,
  actor: Actor,
  botId: string,
  choices: CoachReminderChoices,
) {
  if (choices.quietHours && choices.quietHours.start === choices.quietHours.end)
    throw new ClientError("BAD_REQUEST", "Quiet hours need different start and end times.");
  await requireCoach(prisma, actor, botId);
  return prisma.$transaction(async (tx) => {
    const owner = { botId, spaceId: actor.spaceId, userId: actor.userId };
    await tx.$queryRaw`SELECT "botId" FROM coach_reminders WHERE "botId" = ${botId} FOR UPDATE`;
    const row = await tx.coachReminder.findFirst({ where: owner });
    // A skip stays for its day whatever else changes.
    const settings: CoachReminderSettings = {
      ...choices,
      skipFoodOn: row ? readSettings(row).skipFoodOn : null,
    };
    await tx.coachReminder.upsert({
      where: owner,
      create: { ...owner, settings },
      update: { settings, revision: { increment: 1 } },
    });
    return settings;
  });
}

/** The owner's private Coach chat, while they can still open Coach and their account is active. */
async function privateCoachThread(tx: Prisma.TransactionClient, owner: Owner, botId: string) {
  if (!(await canOpenCoach(tx, owner, botId)) || (await accountDeactivated(tx, owner.userId)))
    return null;
  return tx.thread.findFirst({
    where: { botId, ...owner, groupId: null, externalConversationId: null },
    select: { id: true },
  });
}

async function postCoachCard(
  tx: Prisma.TransactionClient,
  owner: Owner,
  botId: string,
  threadId: string,
  content: { blocks: MessageBlock[]; nonce: string; runId?: string },
) {
  // Serialize comparison of the nonce with creation and keep the normal chat write order.
  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
  const existing = await tx.message.findUnique({
    where: { threadId_clientNonce: { threadId, clientNonce: content.nonce } },
    select: { id: true },
  });
  if (existing) return null;
  const message = await createThreadMessageInTransaction(tx, {
    threadId,
    role: "bot",
    botId,
    blocks: content.blocks,
    clientNonce: content.nonce,
    runId: content.runId,
  });
  return appendEventInTransaction(tx, {
    spaceId: owner.spaceId,
    threadId,
    botId,
    runId: content.runId,
    type: "thread.message.created",
    payload: { messageId: message.id, role: "bot", blocks: content.blocks },
  });
}

/** Whether a meal was logged for the window's day while it was open; null when one can't be read. */
/**
 * Whether a meal was eaten in the window, by the time recorded on it, not when it was entered. A
 * meal saved without a time might fall in the window, so it keeps the check-in quiet rather than
 * have a time guessed for it. Null when a meal that day cannot be read.
 */
async function mealInWindow(
  tx: Prisma.TransactionClient,
  owner: Owner,
  window: ReturnType<typeof coachMealWindow>,
  timezone: string,
) {
  const rows = await tx.coachRecord.findMany({
    where: { ...owner, kind: "meal", date: window.date },
    select: { id: true, content: true },
  });
  let covered = false;
  for (const row of rows) {
    let meal: CoachPayload;
    try {
      meal = readJsonColumn(
        CoachPayload,
        row.content,
        { table: "CoachRecord", column: "content", id: row.id },
        "reject",
      );
    } catch (error) {
      if (!(error instanceof JsonColumnMismatchError)) throw error;
      reportJsonColumnOnce("A Coach entry cannot be read", error.row);
      return null;
    }
    if (meal.kind !== "meal") continue;
    if (!meal.time) {
      covered = true;
      continue;
    }
    const eaten = zonedDateTime(`${window.date}T${meal.time}`, timezone);
    if (eaten && eaten >= window.from && eaten <= window.to) covered = true;
  }
  return covered;
}

/**
 * Posts a due check-in from its routine's run, after rechecking in the same transaction that the
 * owner can open Coach in their private chat, that it is not quiet hours, that the occurrence is
 * not stale, and that there is something to say: a week with entries to review, or a meal window
 * with no meal logged that was not skipped. Anything unreadable keeps it quiet.
 */
export async function deliverCoachCheckIn(
  tx: Prisma.TransactionClient,
  input: {
    owner: Owner;
    botId: string;
    threadId: string;
    runId: string;
    check: CoachCheckInBlock["check"];
    timezone: string;
    scheduledAt: Date;
    now: Date;
  },
) {
  const { owner, botId, check, timezone, scheduledAt, now } = input;
  if (now.getTime() - scheduledAt.getTime() > MAX_SCHEDULE_DELAY_MS) return null;
  const thread = await privateCoachThread(tx, owner, botId);
  if (thread?.id !== input.threadId) return null;
  const settings = await deliverySettings(tx, owner, botId);
  if (!settings || coachQuietAt(settings.quietHours, timezone, now)) return null;
  const date = wallClock(scheduledAt, timezone).slice(0, 10);
  if (check === "shopping") {
    const rows = await tx.coachRecord.findMany({
      where: { ...owner, kind: "shopping_item" },
      select: { id: true, content: true },
    });
    const outstanding = rows.some((row) => {
      try {
        const item = readJsonColumn(
          CoachPayload,
          row.content,
          { table: "CoachRecord", column: "content", id: row.id },
          "reject",
        );
        return item.kind === "shopping_item" && !item.purchased;
      } catch (error) {
        if (!(error instanceof JsonColumnMismatchError)) throw error;
        reportJsonColumnOnce("A shopping item cannot be read", error.row);
        return false;
      }
    });
    if (!outstanding) return null;
  } else if (check === "weekly") {
    const from = new Date(Date.parse(`${date}T00:00:00Z`) - 6 * DAY_MS).toISOString().slice(0, 10);
    const entry = await tx.coachRecord.findFirst({
      where: { ...owner, kind: { in: [...ledgerKinds] }, date: { gte: from, lte: date } },
      select: { id: true },
    });
    if (!entry) return null;
  } else {
    if (settings.skipFoodOn === date) return null;
    const covered = await mealInWindow(
      tx,
      owner,
      coachMealWindow(settings.foodWindowStart, scheduledAt, timezone),
      timezone,
    );
    if (covered !== false) return null;
  }
  return postCoachCard(tx, owner, botId, thread.id, {
    blocks: [
      {
        kind: "text",
        text:
          check === "shopping"
            ? "Your shopping list has items left to buy."
            : check === "weekly"
              ? "Your weekly review is ready."
              : "Time for your food check-in.",
        fallback: true,
      },
      { kind: "coach_check_in", check, date },
    ],
    // Each routine's occurrence posts once, so two checks due the same minute both post.
    nonce: `coach-check-in:${input.runId}`,
    runId: input.runId,
  });
}

/** Skips the food check-in in this message for its day; later days check in again. */
export async function skipCoachCheckIn(
  { prisma, events }: { prisma: PrismaClient; events: ThreadEvents },
  actor: Actor,
  botId: string,
  messageId: string,
) {
  await requireCoach(prisma, actor, botId);
  await loadSpaceContentKeys(prisma, actor.spaceId);
  const event = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM messages WHERE id = ${messageId} FOR UPDATE`;
    const message = await tx.message.findFirst({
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
      select: { id: true, threadId: true, blocks: true },
    });
    const card = message
      ? readMessageBlocks(message).blocks.find(
          (block): block is CoachCheckInBlock =>
            block.kind === "coach_check_in" && block.check === "food",
        )
      : undefined;
    if (!message || !card) throw new ClientError("NOT_FOUND", "This check-in is unavailable.");
    if (card.skipped) return null;
    const owner = { botId, spaceId: actor.spaceId, userId: actor.userId };
    await tx.$queryRaw`SELECT "botId" FROM coach_reminders WHERE "botId" = ${botId} FOR UPDATE`;
    const row = await tx.coachReminder.findFirst({ where: owner });
    const settings = {
      ...(row ? readSettings(row) : defaultCoachReminders()),
      skipFoodOn: card.date,
    };
    await tx.coachReminder.upsert({
      where: owner,
      create: { ...owner, settings },
      update: { settings, revision: { increment: 1 } },
    });
    const edited = changeMessageBlocks(message, (block) =>
      block === card ? { ...card, skipped: true } : block,
    );
    if (!edited) return null;
    await tx.message.update({ where: { id: message.id }, data: { blocks: edited.stored } });
    return appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId: message.threadId,
      botId,
      type: "thread.message.updated",
      payload: { messageId: message.id, role: "bot", blocks: edited.blocks },
    });
  });
  if (event) await events.notify(event.threadId, event.seq);
  return { skipped: true as const };
}

/**
 * Queues one next step for a newly confirmed log dated the owner's today, when they opted in and
 * it is not quiet hours. Backfills, imports and corrections never queue one.
 */
export async function queueCoachFollowUp(
  tx: Prisma.TransactionClient,
  jobs: JobPublisher,
  actor: Owner,
  payload: BackgroundJobPayloads["coach.follow-up"] & { date: string },
) {
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  const settings = await deliverySettings(tx, owner, payload.botId);
  if (!settings?.followUp) return undefined;
  const now = new Date();
  const timezone = await ownerTimezone(tx, owner.userId);
  if (payload.date !== wallClock(now, timezone).slice(0, 10)) return undefined;
  if (coachQuietAt(settings.quietHours, timezone, now)) return undefined;
  const { date: _date, ...job } = payload;
  await jobs.enqueueIn(tx, coachFollowUpJob(job, new Date(now.getTime() + 35_000)));
  return job;
}

export async function deliverCoachFollowUp(
  { prisma, events }: { prisma: PrismaClient; events: ThreadEvents },
  actor: Owner,
  payload: BackgroundJobPayloads["coach.follow-up"],
  now = new Date(),
) {
  // Callers may pass the whole signed-in actor; only these two fields scope the reads below.
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  const { botId, recordId, revision } = payload;
  await loadSpaceContentKeys(prisma, owner.spaceId);
  const event = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "botId" FROM coach_reminders WHERE "botId" = ${botId} FOR UPDATE`;
    const settings = await deliverySettings(tx, owner, botId);
    const timezone = await ownerTimezone(tx, owner.userId);
    if (!settings?.followUp || coachQuietAt(settings.quietHours, timezone, now)) return null;
    const record = await tx.coachRecord.findFirst({
      where: { ...owner, id: recordId, revision, kind: { in: ["meal", "workout"] } },
      select: { kind: true, date: true, updatedAt: true },
    });
    if (!record || now.getTime() - record.updatedAt.getTime() > MAX_SCHEDULE_DELAY_MS) return null;
    const thread = await privateCoachThread(tx, owner, botId);
    if (!thread) return null;
    const meal = record.kind === "meal";
    const summary: CoachSummaryBlock = {
      kind: "coach_summary",
      view: meal ? "nutrition" : "training",
      date: record.date,
    };
    return postCoachCard(tx, owner, botId, thread.id, {
      blocks: [
        {
          kind: "text",
          text: meal
            ? "See how this meal adds to your day."
            : "See how this workout adds to your week.",
        },
        summary,
      ],
      nonce: `coach-follow-up:${recordId}`,
    });
  });
  if (event) await events.notify(event.threadId, event.seq);
}
