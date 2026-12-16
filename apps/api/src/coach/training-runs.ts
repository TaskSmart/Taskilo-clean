import type { JobPublisher } from "@rakazo/adapter-kit";
import type {
  Actor,
  CoachEntry,
  CoachKind,
  CoachPayload,
  CoachRouteRecord,
  CoachRunRecord,
  RpcInput,
} from "@rakazo/contracts";
import {
  ClientError,
  coachRouteSummary,
  coachRunCardio,
  completeCoachRun,
  planCoachRun,
  requirePlannedCoachRun,
  skipCoachRun,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listCoachEntries, readCoachEntry, saveCoachEntry } from "./records.js";

/** How many of the latest runs or routes a list reads; older ones stay saved but unlisted. */
const LISTED_RECORDS = 300;

type Kinded<K extends CoachKind> = Omit<CoachEntry, "entry"> & {
  entry: Extract<CoachPayload, { kind: K }>;
};

function isKind<K extends CoachKind>(record: CoachEntry, kind: K): record is Kinded<K> {
  return record.entry.kind === kind;
}

async function listOwn<K extends CoachKind>(
  prisma: PrismaClient,
  actor: Actor,
  botId: string,
  kind: K,
) {
  const records: Kinded<K>[] = [];
  let cursor: string | undefined;
  do {
    const page = await listCoachEntries(prisma, actor, { botId, kind, cursor });
    for (const record of page.entries) if (isKind(record, kind)) records.push(record);
    cursor = page.cursor ?? undefined;
  } while (cursor && records.length < LISTED_RECORDS);
  return records.slice(0, LISTED_RECORDS);
}

async function readOwn<K extends CoachKind>(
  prisma: PrismaClient,
  actor: Actor,
  id: string,
  kind: K,
  unavailable: string,
) {
  const record = await readCoachEntry(prisma, actor, id);
  if (!record || !isKind(record, kind)) throw new ClientError("NOT_FOUND", unavailable);
  return record;
}

const readRun = (prisma: PrismaClient, actor: Actor, id: string) =>
  readOwn(prisma, actor, id, "run_session", "This run is unavailable.");
const readRoute = (prisma: PrismaClient, actor: Actor, id: string) =>
  readOwn(prisma, actor, id, "route", "This route is unavailable.");

async function store<K extends "run_session" | "route">(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  kind: K,
  input: Omit<RpcInput<"coach/save">, "entry"> & { entry: Extract<CoachPayload, { kind: K }> },
) {
  const { entry } = await saveCoachEntry(prisma, actor, input, jobs);
  if (!isKind(entry, kind)) throw new Error("A Coach save returned another kind.");
  return entry;
}

export async function listCoachRuns(prisma: PrismaClient, actor: Actor, botId: string) {
  return { runs: (await listOwn(prisma, actor, botId, "run_session")) satisfies CoachRunRecord[] };
}

export async function planCoachRunRecord(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, date, expectedRevision, run }: RpcInput<"coach/training/planRun">,
) {
  const previous = expectedRevision ? (await readRun(prisma, actor, id)).entry : undefined;
  if (run.routeId) await readRoute(prisma, actor, run.routeId);
  const entry = planCoachRun(previous, run);
  return store(prisma, actor, jobs, "run_session", { botId, id, date, expectedRevision, entry });
}

export async function moveCoachRun(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, date, expectedRevision }: RpcInput<"coach/training/moveRun">,
) {
  const run = await readRun(prisma, actor, id);
  const entry = requirePlannedCoachRun(run.entry);
  return store(prisma, actor, jobs, "run_session", { botId, id, date, expectedRevision, entry });
}

export async function skipCoachRunRecord(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, expectedRevision }: RpcInput<"coach/training/skipRun">,
) {
  const run = await readRun(prisma, actor, id);
  const entry = skipCoachRun(run.entry);
  return store(prisma, actor, jobs, "run_session", {
    botId,
    id,
    date: run.date,
    expectedRevision,
    entry,
  });
}

/** Links the cardio that completed a run, saving one entered by hand first, and dates the run by it. */
export async function completeCoachRunRecord(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, expectedRevision, done }: RpcInput<"coach/training/completeRun">,
) {
  const run = await readRun(prisma, actor, id);
  const cardioId = "cardioId" in done ? done.cardioId : done.cardio.id;
  const entry = completeCoachRun(run.entry, cardioId);
  let date: string;
  if ("cardioId" in done) {
    ({ date } = await readOwn(
      prisma,
      actor,
      cardioId,
      "cardio",
      "This cardio record is unavailable.",
    ));
  } else {
    ({ date } = done.cardio);
    await saveCoachEntry(
      prisma,
      actor,
      {
        botId,
        id: cardioId,
        date,
        expectedRevision: 0,
        entry: coachRunCardio(run.entry, done.cardio),
      },
      jobs,
    );
  }
  return store(prisma, actor, jobs, "run_session", { botId, id, date, expectedRevision, entry });
}

export async function listCoachRoutes(prisma: PrismaClient, actor: Actor, botId: string) {
  return { routes: (await listOwn(prisma, actor, botId, "route")).map(coachRouteSummary) };
}

export async function readCoachRoute(
  prisma: PrismaClient,
  actor: Actor,
  id: string,
): Promise<CoachRouteRecord | null> {
  const record = await readCoachEntry(prisma, actor, id);
  return record && isKind(record, "route") ? record : null;
}

/** Keeps the route recorded in one of the owner's cardio records. */
export async function saveCoachRoute(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, cardioId, name }: RpcInput<"coach/training/saveRoute">,
) {
  const cardio = await readOwn(
    prisma,
    actor,
    cardioId,
    "cardio",
    "This cardio record is unavailable.",
  );
  if (!cardio.entry.route)
    throw new ClientError("BAD_REQUEST", "This cardio record has no recorded route.");
  return store(prisma, actor, jobs, "route", {
    botId,
    id,
    date: cardio.date,
    expectedRevision: 0,
    entry: { kind: "route", name, route: cardio.entry.route, notes: "" },
  });
}

export async function renameCoachRoute(
  prisma: PrismaClient,
  actor: Actor,
  jobs: JobPublisher,
  { botId, id, expectedRevision, name }: RpcInput<"coach/training/renameRoute">,
) {
  const route = await readRoute(prisma, actor, id);
  return store(prisma, actor, jobs, "route", {
    botId,
    id,
    date: route.date,
    expectedRevision,
    entry: { ...route.entry, name },
  });
}
