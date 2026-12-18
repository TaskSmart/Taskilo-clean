import * as z from "zod";

export const COACH_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CoachImportKind = z.enum(["meal", "cardio"]);
export type CoachImportKind = z.infer<typeof CoachImportKind>;
export const CoachImportFile = z.string().min(2).max(COACH_IMPORT_MAX_BYTES);

const ImportCount = z.object({
  ready: z.number().int().nonnegative(),
  existing: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});

export const CoachImportPreview = z.object({
  fingerprint: z.string().length(64),
  counts: z.record(CoachImportKind, ImportCount),
});
export type CoachImportPreview = z.infer<typeof CoachImportPreview>;
