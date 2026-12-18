import { randomUUID } from "node:crypto";
import type { Actor, RpcInput, RpcOutput } from "@rakazo/contracts";
import { ClientError, coachMenuMatches, coachMenuRecords } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { loadSpaceContentKeys, requireCoach } from "@rakazo/db";
import { coachDraftStatus, confirmCoachDraft, readCoachDraft } from "./drafts.js";
import { readableEntry } from "./records.js";

const RECIPE_READ = 500;
const owner = (actor: Actor) => ({ spaceId: actor.spaceId, userId: actor.userId });

async function savedRecipes(db: Pick<PrismaClient, "coachRecord">, actor: Actor) {
  const rows = await db.coachRecord.findMany({
    where: { ...owner(actor), kind: "recipe" },
    orderBy: { updatedAt: "desc" },
    take: RECIPE_READ,
  });
  return rows.flatMap((row) => {
    const read = readableEntry(row);
    return read?.entry.kind === "recipe" ? [{ id: read.id, entry: read.entry }] : [];
  });
}

async function menuDraft(
  db: Parameters<typeof readCoachDraft>[0],
  actor: Actor,
  ref: { botId: string; messageId: string; draftId: string },
) {
  const found = await readCoachDraft(db, actor, ref, "coach_log");
  const menu = found?.draft.kind === "coach_log" ? found.draft.proposal : undefined;
  if (!found || menu?.kind !== "menu")
    throw new ClientError("NOT_FOUND", "This menu draft is unavailable.");
  return { found, menu };
}

export async function reviewCoachMenu(
  prisma: PrismaClient,
  actor: Actor,
  ref: RpcInput<"coach/nutrition/reviewMenu">,
): Promise<RpcOutput<"coach/nutrition/reviewMenu">> {
  await requireCoach(prisma, actor, ref.botId);
  const { found, menu } = await menuDraft(prisma, actor, ref);
  // The first planned meal is saved under the draft's id, so it is the menu's receipt.
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: { ...owner(actor), recordId: found.draft.id } },
    select: { id: true, revision: true },
  });
  return {
    status: coachDraftStatus(found, row),
    name: menu.name,
    meals: coachMenuMatches(menu.meals, await savedRecipes(prisma, actor)),
  };
}

/** Saves a confirmed menu's new recipes and planned meals in one transaction with the card's receipt. */
export async function saveCoachMenu(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/saveMenu">,
) {
  await requireCoach(prisma, actor, input.botId);
  await loadSpaceContentKeys(prisma, actor.spaceId);
  return prisma.$transaction(async (tx) => {
    const receipt = await confirmCoachDraft(tx, actor, {
      ...input,
      id: input.draftId,
      kind: "menu",
    });
    const scope = owner(actor);
    if (
      await tx.coachRecord.findUnique({
        where: { spaceId_userId_recordId: { ...scope, recordId: input.draftId } },
        select: { id: true },
      })
    )
      return { planned: 0, event: null };
    const saved = await savedRecipes(tx, actor);
    if (input.meals.some(({ recipeId }) => recipeId && !saved.some(({ id }) => id === recipeId)))
      throw new ClientError("NOT_FOUND", "A chosen recipe is unavailable.");
    const { recipes, planned } = coachMenuRecords(input.meals, saved, randomUUID);
    if (recipes.length)
      await tx.coachRecord.createMany({
        data: recipes.map(({ id, entry }) => ({
          ...scope,
          recordId: id,
          kind: "recipe",
          date: planned[0]!.date,
          content: entry,
        })),
      });
    const [first, ...rest] = planned;
    const head = await tx.coachRecord.create({
      data: {
        ...scope,
        recordId: input.draftId,
        kind: "planned_meal",
        date: first!.date,
        content: first!.entry,
      },
    });
    if (rest.length)
      await tx.coachRecord.createMany({
        data: rest.map(({ date, entry }) => ({
          ...scope,
          recordId: randomUUID(),
          kind: "planned_meal",
          date,
          content: entry,
        })),
      });
    const event = await receipt(
      { recordId: head.recordId, rowId: head.id, revision: head.revision, date: head.date },
      first!.entry,
    );
    return { planned: planned.length, event };
  });
}
