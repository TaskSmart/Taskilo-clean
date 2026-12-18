import { createHash } from "node:crypto";
import type {
  Actor,
  CoachImportKind,
  CoachImportPreview,
  CoachPayload,
  RpcInput,
} from "@rakazo/contracts";
import {
  COACH_IMPORT_MAX_BYTES,
  COACH_ROUTE_MAX_POINTS,
  CoachEntry,
  CoachRoute,
  CoachRoutePoint,
} from "@rakazo/contracts";
import {
  ClientError,
  coachRouteKilometers,
  isRecord,
  coachHistoryTables as tables,
} from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { canOpenCoach, loadSpaceContentKeys } from "@rakazo/db";

type Row = Record<string, unknown>;
const maxRows = 5_000;
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const key = (value: unknown) => text(value) ?? number(value)?.toString();
const date = (value: unknown) => text(value)?.slice(0, 10);

function decoded(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function archiveError() {
  return new ClientError("BAD_REQUEST", "Choose a complete activity export in JSON format.");
}

function recordId(owner: string, table: string, id: string) {
  const h = createHash("sha256")
    .update(JSON.stringify(["coach-history-v1", owner, table, id]))
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function meal(row: Row): CoachPayload | null {
  const name = text(row.food_name) ?? text(row.name) ?? text(row.meal_name);
  if (!name) return null;
  const label = text(row.meal_name) ?? name;
  const portion = text(row.serving_size) ?? number(row.quantity)?.toString() ?? "";
  return {
    kind: "meal",
    name: label.slice(0, 120),
    source: "imported",
    items: [
      {
        name: name.slice(0, 120),
        portion: [portion, text(row.serving_unit)].filter(Boolean).join(" ").slice(0, 240),
        kcal: number(row.calories) ?? null,
        protein: number(row.protein) ?? null,
        carbs: number(row.carbs) ?? null,
        fat: number(row.fats) ?? null,
      },
    ],
  };
}

function runRoute(value: unknown) {
  const points = decoded(value);
  if (!Array.isArray(points) || points.length > COACH_ROUTE_MAX_POINTS) return undefined;
  const parsed: CoachRoutePoint[] = [];
  for (const raw of points) {
    if (!isRecord(raw)) continue;
    const when = number(raw.timestamp);
    if (!when) continue;
    const timestamp = Math.round(when < 1e11 ? when * 1000 : when);
    const previous = parsed.at(-1);
    if (previous && timestamp <= previous.timestamp) continue;
    const point = CoachRoutePoint.safeParse({
      latitude: raw.latitude,
      longitude: raw.longitude,
      timestamp,
      startsSegment: !previous || timestamp - previous.timestamp > 90_000,
    });
    if (point.success) parsed.push(point.data);
  }
  return CoachRoute.safeParse({ points: parsed }).data;
}

function cardio(table: "runs" | "manual_activity_sessions", row: Row): CoachPayload | null {
  const run = table === "runs";
  const kind = text(row.activity_type);
  const name = run
    ? kind === "walk" || kind === "walking"
      ? "Walk"
      : "Run"
    : (text(row.session_title) ?? text(row.activity_label) ?? kind);
  const seconds = number(row.duration_seconds);
  const minutes =
    seconds === undefined ? number(row.duration_minutes) : Math.round(seconds / 0.6) / 100;
  if (!name || !minutes) return null;
  const meters = number(run ? row.distance_meters : row.estimated_distance_meters);
  const route = run ? runRoute(row.gps_points) : undefined;
  const work = number(row.interval_work_seconds);
  const rest = number(row.interval_rest_seconds);
  const repeats = number(row.interval_sets);
  const intervals =
    work &&
    rest !== undefined &&
    repeats &&
    Number.isInteger(repeats) &&
    repeats > 0 &&
    repeats <= 60
      ? Array.from({ length: repeats }, () => ({ workSeconds: work, restSeconds: rest }))
      : [];
  return {
    kind: "cardio",
    name: name.slice(0, 120),
    ...(run ? { exerciseId: name === "Walk" ? "walk" : "run" } : {}),
    minutes,
    kilometers:
      meters === undefined ? (route ? coachRouteKilometers(route.points) : null) : meters / 1000,
    ...(route ? { route } : {}),
    intervals,
    notes: text(row.notes)?.slice(0, 2000) ?? "",
  };
}

function planImport(actor: Actor, botId: string, archive: string) {
  if (Buffer.byteLength(archive) > COACH_IMPORT_MAX_BYTES)
    throw new ClientError("BAD_REQUEST", "Choose an activity export smaller than 5 MB.");
  const doc = decoded(archive);
  if (!isRecord(doc) || doc.ok !== true || !text(doc.exportedAt) || !isRecord(doc.tables))
    throw archiveError();
  const owner = text(doc.userId);
  if (!owner) throw archiveError();
  const rows = new Map<
    string,
    { id: string; date: string; entry: CoachPayload; kind: CoachImportKind }
  >();
  const counts: CoachImportPreview["counts"] = {
    meal: { ready: 0, existing: 0, skipped: 0 },
    cardio: { ready: 0, existing: 0, skipped: 0 },
  };
  let total = 0;
  for (const table of Object.keys(tables) as (keyof typeof tables)[]) {
    const items = doc.tables[table];
    if (items === undefined) continue;
    if (!Array.isArray(items)) throw archiveError();
    total += items.length;
    if (total > maxRows)
      throw new ClientError("BAD_REQUEST", "Choose an export with at most 5,000 history entries.");
    const kind = tables[table];
    for (const row of items) {
      const sourceId = isRecord(row) ? (key(row.id) ?? key(row.legacy_id)) : undefined;
      if (!isRecord(row) || row.user_id !== owner || !sourceId || sourceId.length > 240) {
        counts[kind].skipped++;
        continue;
      }
      const id = recordId(owner, table, sourceId);
      const when =
        date(row.activity_date) ??
        date(row.date) ??
        date(row.logged_at) ??
        date(row.started_at) ??
        date(row.created_at);
      const entry = table === "food_log" ? meal(row) : cardio(table, row);
      const valid = CoachEntry.safeParse({ id, date: when, entry, revision: 1 });
      if (!valid.success || rows.has(id)) counts[kind].skipped++;
      else rows.set(id, { id, date: valid.data.date, entry: valid.data.entry, kind });
    }
  }
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(["v1", actor.userId, actor.spaceId, botId]))
    .update(archive)
    .digest("hex");
  return { fingerprint, counts, rows: [...rows.values()] };
}

export async function previewCoachImport(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/previewImport">,
) {
  const { fingerprint, counts, rows } = planImport(actor, input.botId, input.archive);
  const saved = await prisma.coachRecord.findMany({
    where: {
      userId: actor.userId,
      spaceId: actor.spaceId,
      recordId: { in: rows.map(({ id }) => id) },
    },
    select: { recordId: true },
  });
  const existing = new Set(saved.map(({ recordId }) => recordId));
  for (const row of rows) counts[row.kind][existing.has(row.id) ? "existing" : "ready"]++;
  return { fingerprint, counts };
}

export async function importCoachHistory(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/importHistory">,
) {
  const { fingerprint, rows } = planImport(actor, input.botId, input.archive);
  if (input.fingerprint !== fingerprint)
    throw new ClientError("CONFLICT", "This file changed. Preview it again before importing.");
  const selected = new Set(input.kinds);
  const data = rows
    .filter(({ kind }) => selected.has(kind))
    .map(({ id, date, entry }) => ({
      recordId: id,
      userId: actor.userId,
      spaceId: actor.spaceId,
      date,
      kind: entry.kind,
      content: entry as Prisma.InputJsonObject,
    }));
  if (!data.length) return { imported: 0 };
  await loadSpaceContentKeys(prisma, actor.spaceId);
  return prisma.$transaction(
    async (tx) => {
      if (!(await canOpenCoach(tx, actor, input.botId)))
        throw new ClientError("NOT_FOUND", "Coach is unavailable in this Space.");
      const result = await tx.coachRecord.createMany({ data, skipDuplicates: true });
      return { imported: result.count };
    },
    { timeout: 25_000 },
  );
}
