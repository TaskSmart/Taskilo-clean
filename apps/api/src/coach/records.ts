import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { JobPublisher } from "@rakazo/adapter-kit";
import { queueCoachFollowUp } from "@rakazo/adapters";
import type {
  Actor,
  CoachEntry,
  CoachKind,
  CoachRunManualCardio,
  RpcInput,
  RpcOutput,
} from "@rakazo/contracts";
import {
  COACH_ACTIVE_PLAN_ID,
  COACH_PREFERENCES_RECORD_ID,
  CoachPayload,
  CoachPreferences,
} from "@rakazo/contracts";
import {
  ClientError,
  coachBarcodeDigits,
  coachDate,
  coachEntryTitle,
  coachExerciseRecords,
  coachHealthDay,
  coachPlanRecipe,
  coachRouteKilometers,
  coachRunCardio,
  coachSameBarcode,
} from "@rakazo/core";
import type { CoachRecord, PrismaClient } from "@rakazo/db";
import {
  JsonColumnMismatchError,
  loadSpaceContentKeys,
  Prisma,
  readJsonColumn,
  reportJsonColumnOnce,
} from "@rakazo/db";
import { confirmCoachDraft } from "./drafts.js";
import { withNamedExercisesResolved } from "./exercise-ids.js";

const PAGE_SIZE = 30;
const CARDIO_PAGE_SIZE = 5;

function owner(actor: Actor) {
  return { spaceId: actor.spaceId, userId: actor.userId };
}

function asEntry(row: CoachRecord): CoachEntry {
  return {
    id: row.recordId,
    date: row.date,
    revision: row.revision,
    entry: readJsonColumn(
      CoachPayload,
      row.content,
      {
        table: "CoachRecord",
        column: "content",
        id: row.id,
      },
      "reject",
    ),
  };
}

/** A stored row as an entry, or null after reporting a row that no longer reads. */
export function readableEntry(row: CoachRecord) {
  try {
    return asEntry(row);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("A Coach entry cannot be read", error.row);
    return null;
  }
}

export async function readCoachEntry(
  prisma: Pick<PrismaClient, "coachRecord">,
  actor: Actor,
  recordId: string,
) {
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: { ...owner(actor), recordId } },
  });
  return row ? readableEntry(row) : null;
}

const entryKinds = new Set<string>(CoachPayload.options.map((option) => option.shape.kind.value));

/** One of the owner's saved entries, never a report or preference record. */
export async function readOwnCoachEntry(prisma: PrismaClient, actor: Actor, recordId: string) {
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: { ...owner(actor), recordId } },
  });
  return row && entryKinds.has(row.kind) ? readableEntry(row) : null;
}

/** The entry with its stored row id, which changes when a record is deleted and created again. */
export async function readCoachRow(prisma: PrismaClient, actor: Actor, recordId: string) {
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: { ...owner(actor), recordId } },
  });
  const entry = row && readableEntry(row);
  return row && entry ? { rowId: row.id, entry } : null;
}

export function readActiveCoachPlan(prisma: Pick<PrismaClient, "coachRecord">, actor: Actor) {
  return readCoachEntry(prisma, actor, COACH_ACTIVE_PLAN_ID);
}

function asPreferences(row: CoachRecord) {
  return {
    revision: row.revision,
    preferences: readJsonColumn(
      CoachPreferences,
      row.content,
      { table: "CoachRecord", column: "content", id: row.id },
      "reject",
    ),
  };
}

export async function readCoachPreferences(prisma: PrismaClient, actor: Actor) {
  const row = await prisma.coachRecord.findUnique({
    where: { spaceId_userId_recordId: { ...owner(actor), recordId: COACH_PREFERENCES_RECORD_ID } },
  });
  return row ? asPreferences(row) : null;
}

export async function saveCoachPreferences(
  prisma: PrismaClient,
  actor: Actor,
  { expectedRevision, preferences }: RpcInput<"coach/savePreferences">,
) {
  const scope = { ...owner(actor), recordId: COACH_PREFERENCES_RECORD_ID };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  try {
    if (expectedRevision === 0) {
      return asPreferences(
        await prisma.coachRecord.create({
          data: { ...scope, kind: "preferences", date: coachDate(), content: preferences },
        }),
      );
    }
    const existing = await prisma.coachRecord.findUnique({
      where: { spaceId_userId_recordId: scope },
    });
    if (existing?.revision === expectedRevision) {
      const [saved] = await prisma.coachRecord.updateManyAndReturn({
        where: { ...scope, id: existing.id, revision: expectedRevision },
        data: { content: preferences, revision: { increment: 1 } },
      });
      if (saved) return asPreferences(saved);
    }
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))
      throw error;
  }
  const current = await readCoachPreferences(prisma, actor);
  if (
    current?.revision === expectedRevision + 1 &&
    isDeepStrictEqual(current.preferences, preferences)
  )
    return current;
  throw new ClientError("CONFLICT", "Coach preferences changed. Reopen them before editing.");
}

export async function listCoachEntries(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/entries">,
) {
  const pageSize = input.kind === "cardio" ? CARDIO_PAGE_SIZE : PAGE_SIZE;
  const where = {
    ...owner(actor),
    kind: input.kind,
    date: { gte: input.from, lte: input.through },
  };
  const cursor = input.cursor
    ? await prisma.coachRecord.findFirst({
        where: { ...where, recordId: input.cursor },
        select: { id: true },
      })
    : null;
  if (input.cursor && !cursor)
    throw new ClientError("BAD_REQUEST", "This page expired. Open the latest entries.");
  const rows = await prisma.coachRecord.findMany({
    where,
    orderBy: [{ date: "desc" }, { recordId: "desc" }],
    ...(cursor ? { cursor, skip: 1 } : {}),
    take: pageSize + 1,
  });
  const page = rows.slice(0, pageSize);
  const entries = page.map(readableEntry).filter((entry) => entry !== null);
  return { entries, cursor: rows.length > pageSize ? page.at(-1)!.recordId : null };
}

const WORKOUTS_FOR_RECORDS = 500;

/** Records and next loads from the owner's most recent workouts. */
export async function readCoachExerciseRecords(prisma: PrismaClient, actor: Actor) {
  const rows = await prisma.coachRecord.findMany({
    where: { ...owner(actor), kind: "workout" },
    orderBy: [{ date: "desc" }, { recordId: "desc" }],
    take: WORKOUTS_FOR_RECORDS,
  });
  const workouts = rows.flatMap((row) => {
    const record = readableEntry(row);
    return record?.entry.kind === "workout"
      ? [{ id: record.id, date: record.date, entry: record.entry }]
      : [];
  });
  return { exercises: coachExerciseRecords(workouts) };
}

const FOOD_MATCHES = 20;
const FOODS_SEARCHED = 2000;

export async function searchCoachFoods(prisma: PrismaClient, actor: Actor, query: string) {
  const rows = await prisma.coachRecord.findMany({
    where: { ...owner(actor), kind: "food" },
    orderBy: { recordId: "asc" },
    take: FOODS_SEARCHED,
  });
  const barcode = coachBarcodeDigits(query);
  const needle = query.toLocaleLowerCase();
  const foods = rows.map(readableEntry).filter((record) => {
    const food = record?.entry;
    if (food?.kind !== "food") return false;
    return barcode
      ? food.barcode !== undefined && coachSameBarcode(food.barcode, barcode)
      : food.name.toLocaleLowerCase().includes(needle);
  });
  return {
    foods: foods
      .filter((record) => record !== null)
      .sort((a, b) => coachEntryTitle(a).localeCompare(coachEntryTitle(b)))
      .slice(0, FOOD_MATCHES),
  };
}

function emptySummary(): RpcOutput<"coach/today"> {
  return {
    kcal: 0,
    knownItems: 0,
    unknownItems: 0,
    includesEstimates: false,
    estimatedKcal: 0,
    unreadableMeals: 0,
    meals: 0,
    completedWorkouts: 0,
    cardioMinutes: 0,
    steps: null,
    stepSource: null,
    weightKg: null,
    waistCm: null,
    bodyFatPercent: null,
    waterMl: 0,
    sleepMinutes: null,
    distanceMeters: null,
    activeKcal: null,
    healthSources: {},
    target: null,
  };
}

/** Kinds whose day value comes from `coachHealthDay`: device totals and body measurements. */
const healthKinds = new Set<string>(["steps", "distance", "active_energy", "check_in", "sleep"]);

/** Each date as Today and Progress show it; reports read the same totals. */
export async function summarizeDates(prisma: PrismaClient, actor: Actor, dates: string[]) {
  const kinds: CoachKind[] = [
    "meal",
    "workout",
    "cardio",
    "steps",
    "distance",
    "active_energy",
    "check_in",
    "water",
    "sleep",
  ];
  const rows = await prisma.coachRecord.findMany({
    where: { ...owner(actor), date: { in: dates }, kind: { in: kinds } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
  const summaries = new Map(dates.map((date) => [date, emptySummary()]));
  const health = new Map(dates.map((date) => [date, [] as CoachPayload[]]));
  for (const row of rows) {
    const summary = summaries.get(row.date)!;
    const entry = readableEntry(row)?.entry;
    if (!entry && row.kind === "meal") summary.unreadableMeals = (summary.unreadableMeals ?? 0) + 1;
    if (entry && healthKinds.has(entry.kind)) health.get(row.date)!.push(entry);
    switch (entry?.kind) {
      case "meal": {
        summary.meals++;
        summary.macros ??= {
          protein: null,
          carbs: null,
          fat: null,
          partial: false,
          includesEstimates: false,
        };
        const estimated = entry.source === "text_estimate" || entry.source === "photo_estimate";
        for (const item of entry.items) {
          if (item.kcal === null) summary.unknownItems++;
          else {
            summary.knownItems++;
            summary.kcal += item.kcal;
            if (estimated) {
              summary.includesEstimates = true;
              summary.estimatedKcal = (summary.estimatedKcal ?? 0) + item.kcal;
            }
          }
          for (const key of ["protein", "carbs", "fat"] as const) {
            const grams = item[key];
            if (grams == null) summary.macros.partial = true;
            else {
              summary.macros[key] = (summary.macros[key] ?? 0) + grams;
              if (estimated) summary.macros.includesEstimates = true;
            }
          }
        }
        break;
      }
      case "workout":
        if (entry.status === "complete") summary.completedWorkouts++;
        break;
      case "cardio":
        summary.cardioMinutes += entry.minutes;
        break;
      case "water":
        summary.waterMl = (summary.waterMl ?? 0) + entry.ml;
        break;
    }
  }
  for (const [date, entries] of health)
    Object.assign(summaries.get(date)!, coachHealthDay(entries));
  const latest = [...dates].sort().at(-1) ?? "";
  const targets = (
    await prisma.coachRecord.findMany({
      where: { ...owner(actor), kind: "nutrition_target", date: { lte: latest } },
      orderBy: [{ date: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    })
  ).flatMap((row) => {
    const entry = readableEntry(row)?.entry;
    return entry?.kind === "nutrition_target" ? [{ date: row.date, entry }] : [];
  });
  for (const [date, summary] of summaries) {
    const target = targets.find((set) => set.date <= date)?.entry;
    summary.target = target
      ? {
          kcal: target.kcal,
          protein: target.protein,
          carbs: target.carbs,
          fat: target.fat,
          waterMl: target.waterMl ?? null,
        }
      : null;
  }
  return summaries;
}

export async function getCoachToday(prisma: PrismaClient, actor: Actor, date: string) {
  return (await summarizeDates(prisma, actor, [date])).get(date)!;
}

export async function getCoachProgress(
  prisma: PrismaClient,
  actor: Actor,
  { through, days = 7 }: RpcInput<"coach/progress">,
) {
  const day = new Date(`${through}T00:00:00Z`);
  const dates: string[] = [];
  for (let offset = 0; offset < days && day.getUTCFullYear() >= 0; offset++) {
    dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() - 1);
  }
  const summaries = await summarizeDates(prisma, actor, dates);
  return { days: dates.map((date) => ({ date, ...summaries.get(date)! })) };
}

function conflict() {
  return new ClientError("CONFLICT", "This Coach entry changed. Reopen it before editing.");
}

function withRecordedRoute(entry: CoachPayload, previous?: CoachPayload) {
  if (entry.kind !== "cardio") return entry;
  if (previous?.kind === "cardio" && previous.route)
    return { ...entry, route: previous.route, kilometers: previous.kilometers };
  const { route } = entry;
  return route ? { ...entry, route, kilometers: coachRouteKilometers(route.points) } : entry;
}

export async function saveCoachEntry(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/save">,
  jobs: JobPublisher,
  manualCardio?: CoachRunManualCardio,
) {
  const { entry: offered, date, expectedRevision, fromPlan, fromTrainingPlan } = input;
  const submitted = await withNamedExercisesResolved(offered);
  if (
    fromPlan &&
    (submitted.kind !== "meal" || expectedRevision !== 0 || fromPlan.id === input.id)
  ) {
    throw new ClientError("BAD_REQUEST", "Review the planned meal before logging it.");
  }
  if (
    fromTrainingPlan &&
    (submitted.kind !== "workout" || submitted.status !== "in_progress" || expectedRevision !== 0)
  ) {
    throw new ClientError("BAD_REQUEST", "Start a new workout from the training plan.");
  }
  const entry = withRecordedRoute(submitted);
  const recordId = entry.kind === "steps" ? `steps:${entry.source}:${date}` : input.id;
  if ((recordId === COACH_ACTIVE_PLAN_ID) !== (entry.kind === "plan" && entry.active)) {
    throw new ClientError("BAD_REQUEST", "Choose the active plan before saving.");
  }
  if (input.replacePlan && (recordId !== COACH_ACTIVE_PLAN_ID || expectedRevision === 0)) {
    throw new ClientError("BAD_REQUEST", "Open the active plan before replacing it.");
  }
  const scope = { ...owner(actor), recordId };
  const where = { spaceId_userId_recordId: scope };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.coachRecord.findUnique({ where });
      const previous = existing ? asEntry(existing) : null;
      let entry = withRecordedRoute(submitted, previous?.entry);
      if (entry.kind === "workout") {
        const { trainingPlan: _claimedPlan, ...workout } = entry;
        let source = previous?.entry.kind === "workout" ? previous.entry.trainingPlan : undefined;
        if (fromTrainingPlan) {
          const { revision, dayIndex } = fromTrainingPlan;
          if (existing) {
            if (source?.revision !== revision || source.dayIndex !== dayIndex) throw conflict();
          } else {
            const plan = await readActiveCoachPlan(tx, actor);
            const day = plan?.entry.kind === "plan" ? plan.entry.days[dayIndex] : undefined;
            if (plan?.entry.kind !== "plan" || plan.revision !== revision || !day) {
              throw new ClientError(
                "CONFLICT",
                "The active plan changed. Reopen it before starting.",
              );
            }
            source = { name: plan.entry.name, revision, day: day.name, dayIndex };
          }
        }
        entry = source ? { ...workout, trainingPlan: source } : workout;
      }
      if (entry.kind === "planned_meal") {
        const savedPlan = previous?.entry.kind === "planned_meal" ? previous.entry : undefined;
        if (savedPlan?.loggedMealId)
          throw new ClientError("CONFLICT", "This planned meal has already been logged.");
        const recipe = savedPlan
          ? undefined
          : await tx.coachRecord.findUnique({
              where: { spaceId_userId_recordId: { ...owner(actor), recordId: entry.recipeId } },
            });
        const recipeEntry = recipe && asEntry(recipe).entry;
        const plan =
          savedPlan ??
          (recipeEntry?.kind === "recipe" ? coachPlanRecipe(entry.recipeId, recipeEntry) : null);
        if (!plan) throw new ClientError("NOT_FOUND", "This recipe is unavailable.");
        entry = { ...plan, servings: entry.servings, prepared: entry.prepared };
      }
      if (entry.kind === "meal") {
        const plannedMealId =
          fromPlan?.id ??
          (previous?.entry.kind === "meal" ? previous.entry.plannedMealId : undefined);
        const { plannedMealId: _claimedPlan, ...meal } = entry;
        entry = plannedMealId ? { ...meal, plannedMealId } : meal;
      }
      const recordDraft = input.draft
        ? await confirmCoachDraft(tx, actor, {
            ...input.draft,
            botId: input.botId,
            id: recordId,
            kind: entry.kind,
          })
        : undefined;
      const receipt = async (saved: CoachRecord) =>
        recordDraft
          ? await recordDraft(
              { recordId, rowId: saved.id, revision: saved.revision, date: saved.date },
              asEntry(saved).entry,
            )
          : null;
      // A stale or racing completion must roll back its cardio too. A retry may reuse
      // only the exact record previously saved for this completion.
      if (manualCardio) {
        if (entry.kind !== "run_session" || entry.cardioId !== manualCardio.id) throw conflict();
        const cardio = coachRunCardio(entry, manualCardio);
        const identity = { ...owner(actor), recordId: manualCardio.id };
        const row = await tx.coachRecord.findUnique({
          where: { spaceId_userId_recordId: identity },
        });
        if (row) {
          if (
            row.revision !== 1 ||
            row.date !== date ||
            !isDeepStrictEqual(readableEntry(row)?.entry, cardio)
          )
            throw conflict();
        } else {
          if (previous?.entry.kind !== "run_session" || previous.entry.status !== "planned")
            throw conflict();
          await tx.coachRecord.create({
            data: { ...identity, date, kind: "cardio", content: cardio },
          });
        }
      }
      const content = entry as Prisma.InputJsonObject;
      // Device totals are replacements for a source and day. The OS already deduplicates devices.
      const expected = entry.kind === "steps" && existing ? existing.revision : expectedRevision;
      if (
        previous?.date === date &&
        isDeepStrictEqual(previous.entry, entry) &&
        (previous.revision === expected || previous.revision === expected + 1)
      )
        return { entry: previous, followUp: undefined, event: await receipt(existing!) };
      if ((existing?.revision ?? 0) !== expected || (existing && existing.kind !== entry.kind))
        throw conflict();
      if (fromPlan) {
        const plan = await tx.coachRecord.findUnique({
          where: { spaceId_userId_recordId: { ...owner(actor), recordId: fromPlan.id } },
        });
        const planned = plan && asEntry(plan).entry;
        if (!plan || !planned || planned.kind !== "planned_meal")
          throw new ClientError("NOT_FOUND", "This planned meal is unavailable.");
        if (planned.loggedMealId)
          throw new ClientError("CONFLICT", "Reopen the planned meal before logging it.");
        const updated = await tx.coachRecord.updateMany({
          where: { ...owner(actor), id: plan.id, revision: fromPlan.revision },
          data: { content: { ...planned, loggedMealId: input.id }, revision: { increment: 1 } },
        });
        if (!updated.count) throw conflict();
      }
      const [saved] = existing
        ? await tx.coachRecord.updateManyAndReturn({
            where: { ...scope, id: existing.id, revision: expected },
            data: { date, content, revision: { increment: 1 } },
          })
        : [await tx.coachRecord.create({ data: { ...scope, date, kind: entry.kind, content } })];
      if (!saved) {
        if (input.replacePlan) {
          const current = await tx.coachRecord.findUnique({ where });
          if (
            current &&
            current.id === existing?.id &&
            current.revision === expected + 1 &&
            current.date === date
          ) {
            const replay = asEntry(current);
            if (isDeepStrictEqual(replay.entry, entry)) {
              return { entry: replay, followUp: undefined, event: await receipt(current) };
            }
          }
        }
        throw conflict();
      }
      if (
        (input.replacePlan || input.draft) &&
        recordId === COACH_ACTIVE_PLAN_ID &&
        previous?.entry.kind === "plan" &&
        !isDeepStrictEqual(previous.entry, entry)
      ) {
        await tx.coachRecord.create({
          data: {
            ...owner(actor),
            recordId: randomUUID(),
            date: previous.date,
            kind: "plan",
            content: { ...previous.entry, active: false },
          },
        });
      }
      const eligible =
        (!previous && entry.kind === "meal" && entry.source !== "imported") ||
        (entry.kind === "workout" &&
          entry.status === "complete" &&
          (!previous ||
            (previous.entry.kind === "workout" && previous.entry.status === "in_progress")));
      const followUp = eligible
        ? await queueCoachFollowUp(tx, jobs, actor, {
            botId: input.botId,
            recordId: saved.id,
            revision: saved.revision,
            date: saved.date,
          })
        : undefined;
      return { entry: asEntry(saved), followUp, event: await receipt(saved) };
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))
      throw error;
    const replay = await prisma.coachRecord.findUnique({ where });
    if (expectedRevision === 0 && replay?.revision === 1 && replay.date === date) {
      const stored = asEntry(replay);
      let submitted = entry;
      if (entry.kind === "meal" && fromPlan) {
        submitted = { ...entry, plannedMealId: fromPlan.id };
      }
      if (entry.kind === "workout" && stored.entry.kind === "workout") {
        const { trainingPlan: _claimedPlan, ...workout } = entry;
        const source = stored.entry.trainingPlan;
        if (
          source?.revision !== fromTrainingPlan?.revision ||
          source?.dayIndex !== fromTrainingPlan?.dayIndex
        )
          throw conflict();
        submitted = source ? { ...workout, trainingPlan: source } : workout;
      }
      if (isDeepStrictEqual(stored.entry, submitted)) {
        return { entry: stored, followUp: undefined, event: null };
      }
    }
    throw conflict();
  }
}

export async function removeCoachEntry(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/remove">,
) {
  const scope = owner(actor);
  const where = { ...scope, recordId: input.id };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  await prisma.$transaction(async (tx) => {
    const record = await tx.coachRecord.findFirst({ where });
    if (!record) return;
    const deleted = await tx.coachRecord.deleteMany({
      where: { ...where, revision: input.expectedRevision },
    });
    if (!deleted.count) {
      if (await tx.coachRecord.findFirst({ where, select: { id: true } })) throw conflict();
      return;
    }
    if (record.kind !== "meal") return;
    const meal = readableEntry(record)?.entry;
    if (meal?.kind !== "meal" || !meal.plannedMealId) return;
    const plan = await tx.coachRecord.findFirst({
      where: { ...scope, recordId: meal.plannedMealId },
    });
    const planned = plan && readableEntry(plan)?.entry;
    if (!plan || planned?.kind !== "planned_meal" || planned.loggedMealId !== input.id) return;
    const { loggedMealId: _deletedMeal, ...entry } = planned;
    const updated = await tx.coachRecord.updateMany({
      where: { ...scope, id: plan.id, revision: plan.revision },
      data: { content: entry, revision: { increment: 1 } },
    });
    if (!updated.count) throw conflict();
  });
  return { ok: true as const };
}
