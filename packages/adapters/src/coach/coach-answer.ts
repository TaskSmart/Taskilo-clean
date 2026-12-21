import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { CoachKind, CoachSummaryView } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { coachMealPreview, coachTrainingTotals } from "@rakazo/core";
import { coachDatesThrough, readCoachDays } from "@rakazo/db";
import { aiRecipient } from "../models/ai-consent.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { canShowCoachCard } from "./coach-chat.js";
import { coachSummaryArgs, SHOW_COACH_SUMMARY } from "./coach-summary.tool-definition.js";

type View = Exclude<CoachSummaryView, "map">;
const kinds: Record<View, CoachKind[]> = {
  nutrition: ["meal"],
  hydration: ["water"],
  training: ["workout", "cardio"],
  workouts: ["workout", "cardio"],
  steps: ["steps"],
  distance: ["distance"],
  active_energy: ["active_energy"],
  sleep: ["sleep"],
  weight: ["check_in"],
  body_fat: ["check_in"],
  waist: ["check_in"],
  resting_heart_rate: ["recovery"],
  health: [
    "steps",
    "distance",
    "active_energy",
    "sleep",
    "recovery",
    "check_in",
    "water",
    "workout",
    "cardio",
  ],
};

/** Read after the card was accepted. Only the model receives this projection, never the effect. */
export async function privateCoachAnswer(
  ctx: RunContext,
  args: unknown,
  model: Pick<AgentRunRequest["model"], "provider" | "baseUrl">,
) {
  const parsed = coachSummaryArgs.safeParse(args);
  if (!parsed.success || parsed.data.view === "map" || parsed.data.map) return;
  if (!(await canShowCoachCard(ctx, SHOW_COACH_SUMMARY))) return;
  const { prisma } = ctx.deps;
  const { spaceId, userId } = ctx.run;
  const recipient = aiRecipient({ provider: model.provider, baseUrl: model.baseUrl, use: "model" });
  if (
    recipient &&
    !(await prisma.aiDataConsent.findFirst({
      where: { userId, spaceId, recipientKey: recipient.key, version: AI_DISCLOSURE_VERSION },
      select: { version: true },
    }))
  )
    return;

  const { view, date } = parsed.data;
  const dates = view === "training" ? coachDatesThrough(date, 7) : [date];
  const { summaries, entries, incomplete } = await readCoachDays(
    prisma,
    { spaceId, userId },
    dates,
    kinds[view],
  );
  const day = summaries.get(date)!;
  const base = { view, date, incomplete };
  switch (view) {
    case "nutrition": {
      const meals = coachMealPreview(entries, date).map(({ title, time, detail }) => ({
        title,
        time,
        foods: detail.slice(0, 600),
        truncated: detail.length > 600,
      }));
      return {
        ...base,
        meals,
        totalMeals: day.meals,
        kcal: day.knownItems ? day.kcal : null,
        unknownCalories: day.unknownItems,
        includesEstimates: day.includesEstimates,
        macrosGrams: day.macros,
      };
    }
    case "training": {
      const days = dates.map((date) => ({ date, ...summaries.get(date)! }));
      return {
        ...base,
        from: dates.at(-1),
        through: date,
        ...coachTrainingTotals({ days }),
        days: days.map(({ date, completedWorkouts, cardioMinutes }) => ({
          date,
          completedWorkouts,
          cardioMinutes,
        })),
      };
    }
    case "workouts": {
      const sessions = entries
        .map(({ entry }) => {
          if (entry.kind === "cardio")
            return { kind: entry.kind, name: entry.name, minutes: entry.minutes };
          if (entry.kind !== "workout" || entry.status !== "complete") return null;
          const done = entry.sets.filter((set) => set.done);
          return {
            kind: entry.kind,
            name: entry.name,
            minutes: entry.minutes,
            completedSets: done.length,
            exercises: [...new Set(done.map((set) => set.exerciseName))].slice(0, 12),
          };
        })
        .filter((session) => session !== null);
      return {
        ...base,
        completedWorkouts: day.completedWorkouts,
        cardioMinutes: day.cardioMinutes,
        sessions: sessions.slice(0, 10),
        totalSessions: sessions.length,
      };
    }
    case "health":
      return {
        ...base,
        steps: day.steps,
        distanceMeters: day.distanceMeters,
        activeKcal: day.activeKcal,
        waterMl: day.waterMl || null,
        sleepMinutes: day.sleepMinutes,
        restingHeartRate: day.restingHeartRate,
        weightKg: day.weightKg,
        bodyFatPercent: day.bodyFatPercent,
        waistCm: day.waistCm,
        completedWorkouts: day.completedWorkouts,
        cardioMinutes: day.cardioMinutes,
      };
    case "steps":
      return { ...base, steps: day.steps };
    case "distance":
      return { ...base, distanceMeters: day.distanceMeters };
    case "active_energy":
      return { ...base, activeKcal: day.activeKcal };
    case "hydration":
      return { ...base, waterMl: day.waterMl || null };
    case "sleep":
      return { ...base, sleepMinutes: day.sleepMinutes };
    case "weight":
      return { ...base, weightKg: day.weightKg };
    case "body_fat":
      return { ...base, bodyFatPercent: day.bodyFatPercent };
    case "waist":
      return { ...base, waistCm: day.waistCm };
    case "resting_heart_rate":
      return { ...base, restingHeartRate: day.restingHeartRate };
  }
}
