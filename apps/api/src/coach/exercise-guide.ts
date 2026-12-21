import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Actor, RpcInput } from "@rakazo/contracts";
import { CoachGuide } from "@rakazo/contracts";
import { ClientError, coachDate } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { loadSpaceContentKeys, Prisma, readJsonColumn } from "@rakazo/db";
import { coachExerciseId } from "./exercise-ids.js";

// Independent of plan snapshots, workout checkpoints and model context.
async function scope(actor: Actor, id: string) {
  const canonical = id.startsWith("name:") ? (await coachExerciseId())(id.slice(5)) : id;
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    recordId: `guide:${createHash("sha256").update(canonical).digest("hex")}`,
  };
}
export async function readGuide(prisma: PrismaClient, actor: Actor, exerciseId: string) {
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: await scope(actor, exerciseId) },
  });
  return row
    ? {
        revision: row.revision,
        guide: readJsonColumn(
          CoachGuide,
          row.content,
          { table: "CoachRecord", column: "content", id: row.id },
          "reject",
        ),
      }
    : { revision: 0, guide: {} };
}
export async function saveGuide(
  prisma: PrismaClient,
  actor: Actor,
  { exerciseId, expectedRevision, guide }: RpcInput<"coach/saveGuide">,
) {
  const key = await scope(actor, exerciseId);
  await loadSpaceContentKeys(prisma, actor.spaceId);
  if (!expectedRevision) {
    try {
      const row = await prisma.coachRecord.create({
        data: { ...key, kind: "exercise_guide", date: coachDate(), content: guide },
      });
      return { revision: row.revision, guide };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))
        throw error;
    }
  } else {
    const existing = await prisma.coachRecord.findUnique({
      where: { spaceId_userId_recordId: key },
      select: { id: true, revision: true },
    });
    if (existing?.revision === expectedRevision) {
      const [row] = await prisma.coachRecord.updateManyAndReturn({
        where: { ...key, id: existing.id, kind: "exercise_guide", revision: expectedRevision },
        data: { content: guide, revision: { increment: 1 } },
      });
      if (row) return { revision: row.revision, guide };
    }
  }
  const current = await readGuide(prisma, actor, exerciseId);
  if (current.revision === expectedRevision + 1 && isDeepStrictEqual(current.guide, guide))
    return current;
  throw new ClientError("CONFLICT", "This guide changed. Reopen it before editing.");
}
