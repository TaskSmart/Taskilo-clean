import type { JobPublisher } from "@rakazo/adapter-kit";
import type { Actor, RpcInput } from "@rakazo/contracts";
import { ClientError, coachTemplateFrom } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { readOwnCoachEntry, saveCoachEntry } from "./records.js";

/** Keeps a confirmed meal, or one serving of a recipe, as a template. Saving the same id again returns it. */
export async function saveCoachTemplate(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/nutrition/saveTemplate">,
  jobs: JobPublisher,
) {
  const source = await readOwnCoachEntry(prisma, actor, input.sourceId);
  if (source?.entry.kind !== "meal" && source?.entry.kind !== "recipe")
    throw new ClientError("NOT_FOUND", "This meal is unavailable.");
  const { entry } = await saveCoachEntry(
    prisma,
    actor,
    {
      botId: input.botId,
      id: input.id,
      date: input.date,
      expectedRevision: 0,
      entry: coachTemplateFrom(source.entry),
    },
    jobs,
  );
  if (entry.entry.kind !== "meal_template") throw new Error("A template saved as another kind.");
  return { ...entry, entry: entry.entry };
}
