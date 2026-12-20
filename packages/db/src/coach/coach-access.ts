import type { Actor } from "@rakazo/contracts";
import { BOT_TEMPLATE_IMPORT_KEY_PREFIX, COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";

export const coachImportKey = `${BOT_TEMPLATE_IMPORT_KEY_PREFIX}${COACH_TEMPLATE_ID}`;

/** Cross-Space rosters read as system, so filter before loading chat previews too. */
export function visibleCoachFilter(userId: string) {
  return {
    agentImports: {
      none: { source: "template", importKey: coachImportKey, userId: { not: userId } },
    },
  };
}
type CoachOwner = Pick<Actor, "spaceId" | "userId">;
type CoachAccessDb = Pick<PrismaClient, "space" | "agentImport">;

export async function isPrivateCoachSpace(prisma: CoachAccessDb, actor: CoachOwner) {
  return Boolean(
    await prisma.space.findFirst({
      where: {
        id: actor.spaceId,
        deletingAt: null,
        memberships: {
          some: { userId: actor.userId, role: "owner" },
          none: { userId: { not: actor.userId } },
        },
      },
      select: { id: true },
    }),
  );
}

export async function canOpenCoach(prisma: CoachAccessDb, actor: CoachOwner, botId: string) {
  const owned = await prisma.agentImport.findFirst({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      botId,
      importKey: coachImportKey,
      source: "template",
      bot: { spaceId: actor.spaceId, userId: actor.userId, archivedAt: null },
    },
    select: { id: true },
  });
  return Boolean(owned && (await isPrivateCoachSpace(prisma, actor)));
}

/** The owner's Coach in this Space when they can open it, for links back to their records. */
export async function openableCoachBot(prisma: CoachAccessDb, actor: CoachOwner) {
  const owned = await prisma.agentImport.findFirst({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      importKey: coachImportKey,
      source: "template",
      bot: { spaceId: actor.spaceId, userId: actor.userId, archivedAt: null },
    },
    select: { botId: true },
  });
  return owned?.botId && (await isPrivateCoachSpace(prisma, actor)) ? owned.botId : null;
}

export async function requireCoach(prisma: PrismaClient, actor: Actor, botId: string) {
  if (!(await canOpenCoach(prisma, actor, botId))) {
    throw new ClientError("NOT_FOUND", "Coach is unavailable in this Space.");
  }
}

type RoutineAccessRow = { handler: string | null; userId: string; botId: string };

/**
 * A built-in check belongs to its owner's private Coach: nobody else sees, runs or changes it, and
 * its owner loses it too once the Space is shared. Ordinary routines are left to the Space.
 */
export async function routineOpenTo(
  prisma: CoachAccessDb,
  actor: CoachOwner,
  routine: RoutineAccessRow,
) {
  return (
    !routine.handler ||
    (routine.userId === actor.userId && (await canOpenCoach(prisma, actor, routine.botId)))
  );
}

/** The routines of `rows` the actor may see, as `routineOpenTo` decides. */
export async function routinesOpenTo<Row extends RoutineAccessRow>(
  prisma: CoachAccessDb,
  actor: CoachOwner,
  rows: Row[],
): Promise<Row[]> {
  const coaches = new Map<string, Promise<boolean>>();
  const open = await Promise.all(
    rows.map((row) => {
      if (!row.handler) return true;
      if (row.userId !== actor.userId) return false;
      let opened = coaches.get(row.botId);
      if (!opened) {
        opened = canOpenCoach(prisma, actor, row.botId);
        coaches.set(row.botId, opened);
      }
      return opened;
    }),
  );
  return rows.filter((_, index) => open[index]);
}
