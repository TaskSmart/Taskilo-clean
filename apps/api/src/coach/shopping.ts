import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { ClientError, coachDate, coachGroceryAmount, coachPantryRecipes } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { loadSpaceContentKeys } from "@rakazo/db";
import { readableEntry, readOwnCoachEntry } from "./records.js";

const PANTRY_READ = 2000;

async function recipeItems(prisma: PrismaClient, actor: Actor, recipeId: string) {
  const record = await readOwnCoachEntry(prisma, actor, recipeId);
  if (record?.entry.kind !== "recipe")
    throw new ClientError("NOT_FOUND", "This recipe is unavailable.");
  const stock = await prisma.coachRecord.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      kind: { in: ["pantry_item", "shopping_item"] },
    },
    take: PANTRY_READ,
  });
  const have = new Map<string, "pantry" | "list">();
  for (const row of stock) {
    const entry = readableEntry(row)?.entry;
    const key = entry && "name" in entry ? entry.name.trim().toLocaleLowerCase() : null;
    if (!key) continue;
    // Already on the open list decides first: it is what keeps an ingredient from being added twice.
    if (entry?.kind === "shopping_item" && !entry.purchased) have.set(key, "list");
    else if (entry?.kind === "pantry_item" && !have.has(key)) have.set(key, "pantry");
  }
  const seen = new Set<string>();
  return record.entry.items.flatMap((item) => {
    const key = item.name.trim().toLocaleLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ name: item.name, ...coachGroceryAmount(item.portion), have: have.get(key) ?? null }];
  });
}

export async function recipeShopping(prisma: PrismaClient, actor: Actor, recipeId: string) {
  return { items: await recipeItems(prisma, actor, recipeId) };
}

export async function addRecipeShopping(
  prisma: PrismaClient,
  actor: Actor,
  { recipeId, names }: { recipeId: string; names: string[] },
) {
  const chosen = new Set(names.map((name) => name.trim().toLocaleLowerCase()));
  const items = (await recipeItems(prisma, actor, recipeId)).filter(
    (item) => item.have !== "list" && chosen.has(item.name.trim().toLocaleLowerCase()),
  );
  if (!items.length) return { added: 0 };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  const date = coachDate();
  await prisma.coachRecord.createMany({
    data: items.map(({ name, quantity, unit }) => ({
      spaceId: actor.spaceId,
      userId: actor.userId,
      recordId: randomUUID(),
      kind: "shopping_item",
      date,
      content: { kind: "shopping_item", name, quantity, unit, purchased: false },
    })),
  });
  return { added: items.length };
}

const RECIPE_READ = 500;

export async function pantryRecipes(prisma: PrismaClient, actor: Actor, date: string) {
  const own = { spaceId: actor.spaceId, userId: actor.userId };
  const [recipeRows, pantryRows] = await Promise.all([
    prisma.coachRecord.findMany({
      where: { ...own, kind: "recipe" },
      orderBy: { updatedAt: "desc" },
      take: RECIPE_READ,
    }),
    prisma.coachRecord.findMany({ where: { ...own, kind: "pantry_item" }, take: PANTRY_READ }),
  ]);
  const recipes = recipeRows.flatMap((row) => {
    const read = readableEntry(row);
    return read?.entry.kind === "recipe" ? [{ ...read, entry: read.entry }] : [];
  });
  const pantry = pantryRows.flatMap((row) => {
    const entry = readableEntry(row)?.entry;
    return entry?.kind === "pantry_item" ? [entry] : [];
  });
  return { recipes: coachPantryRecipes(recipes, pantry, date).slice(0, 10) };
}
