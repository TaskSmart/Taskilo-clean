import { COACH_IMPORT_MAX_BYTES } from "@rakazo/contracts";
import { isRecord } from "../primitives/records.js";

export const coachHistoryTables = {
  food_log: "meal",
  runs: "cardio",
  manual_activity_sessions: "cardio",
} as const;

const fields = {
  food_log: [
    "food_name",
    "name",
    "meal_name",
    "serving_size",
    "quantity",
    "serving_unit",
    "calories",
    "protein",
    "carbs",
    "fats",
    "logged_at",
  ],
  runs: [
    "activity_type",
    "activity_date",
    "started_at",
    "duration_seconds",
    "distance_meters",
    "gps_points",
    "notes",
  ],
  manual_activity_sessions: [
    "activity_type",
    "activity_label",
    "session_title",
    "started_at",
    "duration_seconds",
    "duration_minutes",
    "estimated_distance_meters",
    "interval_work_seconds",
    "interval_rest_seconds",
    "interval_sets",
    "notes",
  ],
} as const;

/** Select only the fields the Coach importer needs before uploading an account export. */
export function coachHistoryFile(source: string) {
  if (new TextEncoder().encode(source).length > COACH_IMPORT_MAX_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed.ok !== true ||
    typeof parsed.userId !== "string" ||
    typeof parsed.exportedAt !== "string" ||
    !isRecord(parsed.tables)
  )
    return null;
  const sourceTables = parsed.tables;
  const tables = Object.fromEntries(
    (Object.keys(coachHistoryTables) as (keyof typeof coachHistoryTables)[]).flatMap<
      [string, unknown]
    >((table) => {
      const rows = sourceTables[table];
      if (rows === undefined) return [];
      if (!Array.isArray(rows)) return [[table, null]];
      const allowedFields = ["id", "legacy_id", "user_id", "date", "created_at", ...fields[table]];
      return [
        [
          table,
          rows.map((row) => {
            if (!isRecord(row) || row.user_id !== parsed.userId) return null;
            return Object.fromEntries(
              allowedFields
                .filter((name) => Object.hasOwn(row, name))
                .map((name) => [name, row[name]]),
            );
          }),
        ],
      ];
    }),
  );
  return JSON.stringify({ ok: true, userId: parsed.userId, exportedAt: parsed.exportedAt, tables });
}
