import { ownerTimezone } from "@rakazo/adapters";
import type { Actor, CoachPlanProposal, RpcInput, RpcOutput } from "@rakazo/contracts";
import { CoachLogEntry } from "@rakazo/contracts";
import { ClientError, wallClock } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { requireCoach } from "@rakazo/db";
import type { CoachDraftRef } from "./drafts.js";
import { coachDraftRecordId, coachDraftStatus, readCoachDraft } from "./drafts.js";
import { coachExerciseId } from "./exercise-ids.js";
import { readCoachRow } from "./records.js";

async function openDraft(
  prisma: PrismaClient,
  actor: Actor,
  ref: CoachDraftRef,
  kind: "coach_log" | "coach_plan",
) {
  await requireCoach(prisma, actor, ref.botId);
  const found = await readCoachDraft(prisma, actor, ref, kind);
  if (!found) return null;
  const stored = await readCoachRow(prisma, actor, coachDraftRecordId(found));
  const saved = stored?.entry ?? null;
  const row = stored && { id: stored.rowId, revision: stored.entry.revision };
  return { found, saved, status: coachDraftStatus(found, row) };
}

export async function reviewCoachPlan(
  prisma: PrismaClient,
  actor: Actor,
  ref: RpcInput<"coach/reviewPlan">,
): Promise<RpcOutput<"coach/reviewPlan">> {
  const opened = await openDraft(prisma, actor, ref, "coach_plan");
  const draft = opened?.found.draft;
  if (!opened || draft?.kind !== "coach_plan")
    throw new ClientError("NOT_FOUND", "This training plan draft is unavailable.");
  const { saved, status } = opened;
  const { outcome } = draft;
  // The plan as it was activated, even after the active plan is edited or replaced.
  if (
    outcome?.status === "saved" &&
    outcome.plan &&
    (status === "saved" || status === "superseded")
  )
    return {
      id: outcome.recordId,
      date: outcome.date,
      revision: outcome.revision,
      entry: outcome.plan,
      status,
    };
  if (status === "saved" && saved?.entry.kind === "plan")
    return { ...saved, entry: saved.entry, status };
  return { ...(await draftCoachPlan(draft.id, draft.proposal)), status };
}

export async function draftCoachPlan(
  id: string,
  proposal: CoachPlanProposal,
): Promise<RpcOutput<"coach/reviewPlan">> {
  const exerciseId = await coachExerciseId();
  return {
    id,
    revision: 0,
    status: "open",
    entry: {
      ...proposal,
      kind: "plan",
      active: false,
      days: proposal.days.map((day) => ({
        ...day,
        exercises: day.exercises.map((exercise) => ({
          ...exercise,
          exerciseId: exerciseId(exercise.exerciseName),
        })),
      })),
    },
  };
}

export async function reviewCoachLog(
  prisma: PrismaClient,
  actor: Actor,
  ref: RpcInput<"coach/reviewLog">,
): Promise<RpcOutput<"coach/reviewLog">> {
  const opened = await openDraft(prisma, actor, ref, "coach_log");
  const draft = opened?.found.draft;
  if (!opened || draft?.kind !== "coach_log")
    throw new ClientError("NOT_FOUND", "This log draft is unavailable.");
  const { id, proposal, outcome } = draft;
  const { saved, status } = opened;
  const savedEntry = CoachLogEntry.safeParse(saved?.entry);
  if (status === "saved" && saved && savedEntry.success && savedEntry.data.kind === proposal.kind)
    return { ...saved, entry: savedEntry.data, status };
  if (proposal.kind === "menu")
    throw new ClientError("BAD_REQUEST", "Open this menu from its card to review it.");
  const date =
    outcome?.status === "saved" ? outcome.date : "date" in proposal ? proposal.date : undefined;
  if (proposal.kind === "water") {
    const day =
      date ??
      wallClock(opened.found.message.createdAt, await ownerTimezone(prisma, actor.userId)).slice(
        0,
        10,
      );
    return { id, date: day, revision: 0, status, entry: { kind: "water", ml: proposal.ml } };
  }
  const { name } = proposal;
  if (proposal.kind === "meal" || proposal.kind === "recipe") {
    // A meal reported without a date was eaten on the day it was reported, by then at the latest.
    const reported = wallClock(
      opened.found.message.createdAt,
      await ownerTimezone(prisma, actor.userId),
    );
    const day = date ?? reported.slice(0, 10);
    if (proposal.kind === "recipe") {
      const { servings, items, instructions } = proposal;
      return {
        id,
        date: day,
        revision: 0,
        status,
        entry: { kind: "recipe", name, servings, items, instructions },
      };
    }
    const time =
      proposal.time ?? (day === reported.slice(0, 10) ? reported.slice(11, 16) : undefined);
    return {
      id,
      date: day,
      revision: 0,
      status,
      entry: { kind: "meal", name, items: proposal.items, source: "text_estimate", time },
    };
  }

  const exerciseId = await coachExerciseId();
  return {
    id,
    date,
    revision: 0,
    status,
    entry: {
      kind: "workout",
      name,
      status: "complete",
      sets: proposal.sets.map((set) => ({
        ...set,
        exerciseId: exerciseId(set.exerciseName),
        done: true,
      })),
    },
  };
}
