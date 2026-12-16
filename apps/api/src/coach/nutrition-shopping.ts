import { randomUUID } from "node:crypto";
import type { JobPublisher } from "@rakazo/adapter-kit";
import type { Actor, CoachEntry, CoachPayload, RpcInput } from "@rakazo/contracts";
import { ClientError, coachShoppingNeeds, coachStockChanges } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { loadSpaceContentKeys } from "@rakazo/db";
import { readableEntry, readOwnCoachEntry, saveCoachEntry } from "./records.js";

const READ = 2000;
type Trip = Extract<CoachPayload, { kind: "shopping_trip" }>;
type Of<K extends CoachPayload["kind"]> = Extract<CoachPayload, { kind: K }>;

const owner = (actor: Actor) => ({ spaceId: actor.spaceId, userId: actor.userId });
const key = (name: string) => name.trim().toLocaleLowerCase();
const conflict = () =>
  new ClientError("CONFLICT", "This trip changed. Reopen it before adding stock.");

async function own<K extends CoachPayload["kind"]>(prisma: PrismaClient, actor: Actor, kind: K) {
  const rows = await prisma.coachRecord.findMany({
    where: { ...owner(actor), kind },
    orderBy: { updatedAt: "desc" },
    take: READ,
  });
  return rows.flatMap((row) => {
    const read = readableEntry(row);
    return read?.entry.kind === kind ? [{ row, ...read, entry: read.entry as Of<K> }] : [];
  });
}

export async function ownTrips(prisma: PrismaClient, actor: Actor) {
  return own(prisma, actor, "shopping_trip");
}

export async function recipesShopping(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/recipesShopping">,
) {
  const recipes = await Promise.all(
    input.recipes.map(async ({ id, servings }) => {
      const record = await readOwnCoachEntry(prisma, actor, id);
      if (record?.entry.kind !== "recipe")
        throw new ClientError("NOT_FOUND", "A chosen recipe is unavailable.");
      return { entry: record.entry, servings: servings ?? record.entry.servings };
    }),
  );
  const [pantry, list] = await Promise.all([
    own(prisma, actor, "pantry_item"),
    own(prisma, actor, "shopping_item"),
  ]);
  const items = coachShoppingNeeds({
    recipes,
    pantry: pantry.map(({ entry }) => entry),
    list: list.map(({ entry }) => entry),
    date: input.date,
  });
  return { items: items.filter((item) => item.quantity > 0) };
}

export async function addShopping(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/addShopping">,
) {
  const listed = new Set(
    (await own(prisma, actor, "shopping_item"))
      .filter(({ entry }) => !entry.purchased)
      .map(({ entry }) => key(entry.name)),
  );
  const items = input.items.filter((item) => {
    if (listed.has(key(item.name))) return false;
    listed.add(key(item.name));
    return true;
  });
  if (!items.length) return { added: 0 };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  await prisma.coachRecord.createMany({
    data: items.map(({ name, quantity, unit }) => ({
      ...owner(actor),
      recordId: randomUUID(),
      kind: "shopping_item",
      date: input.date,
      content: { kind: "shopping_item", name, quantity, unit, purchased: false },
    })),
  });
  return { added: items.length };
}

function asTrip(record: CoachEntry) {
  if (record.entry.kind !== "shopping_trip") throw new Error("A trip saved as another kind.");
  return { ...record, entry: record.entry };
}

/** Saves a trip, refusing a receipt that another saved trip was already imported from. */
export async function saveTrip(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/saveTrip">,
  jobs: JobPublisher,
) {
  const { receipt } = input.entry;
  if (
    receipt &&
    (await ownTrips(prisma, actor)).some(
      ({ id, entry }) => id !== input.id && entry.receipt === receipt,
    )
  )
    throw new ClientError("CONFLICT", "This receipt is already saved as a trip.");
  // A correction never clears what is already in the pantry, so an item is stocked only once.
  const previous = input.expectedRevision ? await readOwnCoachEntry(prisma, actor, input.id) : null;
  const stocked = new Set(
    previous?.entry.kind === "shopping_trip"
      ? previous.entry.items.filter((item) => item.stocked).map((item) => key(item.name))
      : [],
  );
  const items = input.entry.items.map((item) =>
    stocked.has(key(item.name)) ? { ...item, stocked: true } : item,
  );
  const { entry } = await saveCoachEntry(
    prisma,
    actor,
    { ...input, entry: { ...input.entry, items } },
    jobs,
  );
  return asTrip(entry);
}

/** Adds the chosen, not yet stocked items to the pantry and marks them stocked, all or nothing. */
export async function stockTrip(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/stockTrip">,
) {
  await loadSpaceContentKeys(prisma, actor.spaceId);
  return prisma.$transaction(async (tx) => {
    const row = await tx.coachRecord.findFirst({
      where: { ...owner(actor), recordId: input.id, kind: "shopping_trip" },
    });
    const trip = row && readableEntry(row);
    if (!row || trip?.entry.kind !== "shopping_trip")
      throw new ClientError("NOT_FOUND", "This trip is unavailable.");
    if (row.revision !== input.expectedRevision) throw conflict();
    const chosen = new Set(input.names.map(key));
    const buying = trip.entry.items.filter((item) => !item.stocked && chosen.has(key(item.name)));
    if (!buying.length) return asTrip(trip);
    const pantryRows = await tx.coachRecord.findMany({
      where: { ...owner(actor), kind: "pantry_item" },
      take: READ,
    });
    const pantry = pantryRows.flatMap((stock) => {
      const read = readableEntry(stock);
      return read?.entry.kind === "pantry_item" ? [{ id: stock.id, entry: read.entry, stock }] : [];
    });
    const { updates, creates } = coachStockChanges(pantry, buying);
    for (const update of updates) {
      const stock = pantry.find(({ id }) => id === update.id)!.stock;
      const changed = await tx.coachRecord.updateMany({
        where: { ...owner(actor), id: stock.id, revision: stock.revision },
        data: { content: update.entry, revision: { increment: 1 } },
      });
      if (!changed.count) throw conflict();
    }
    if (creates.length)
      await tx.coachRecord.createMany({
        data: creates.map((content) => ({
          ...owner(actor),
          recordId: randomUUID(),
          kind: "pantry_item",
          date: row.date,
          content,
        })),
      });
    const entry: Trip = {
      ...trip.entry,
      items: trip.entry.items.map((item) =>
        buying.includes(item) ? { ...item, stocked: true } : item,
      ),
    };
    const [saved] = await tx.coachRecord.updateManyAndReturn({
      where: { ...owner(actor), id: row.id, revision: row.revision },
      data: { content: entry, revision: { increment: 1 } },
    });
    if (!saved) throw conflict();
    return { id: saved.recordId, date: saved.date, revision: saved.revision, entry };
  });
}
