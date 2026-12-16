import * as z from "zod";

export const CoachIntervalTarget = z.object({
  mode: z.literal("intervals"),
  workSeconds: z.number().int().min(5).max(900),
  restSeconds: z.number().int().min(0).max(900),
  rounds: z.number().int().min(1).max(48),
});

export const CoachActivityTarget = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("stopwatch") }),
  z.object({ mode: z.literal("countdown"), minutes: z.number().int().min(1).max(240) }),
  CoachIntervalTarget,
  z.object({ mode: z.literal("reps"), reps: z.number().int().min(1).max(500) }),
]);
export type CoachActivityTarget = z.infer<typeof CoachActivityTarget>;
