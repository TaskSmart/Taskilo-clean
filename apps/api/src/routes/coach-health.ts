import { requireCoach } from "@rakazo/db";
import {
  coachHealthDayValues,
  forgetCoachHealth,
  importCoachHealth,
} from "../coach/health-import.js";
import { coachMeasurementTrendValues } from "../coach/health-trends.js";
import type { RouterContext } from "./context.js";

/** Device health procedures under `coach.health`. `signalChange` tells the owner's clients to re-read. */
export function coachHealthRoutes(
  { authed, deps: { prisma } }: RouterContext,
  signalChange: (userId: string) => Promise<void>,
) {
  return {
    import: authed.coach.health.import.handler(async ({ context, input }) => {
      const result = await importCoachHealth(prisma, context.actor, input);
      if (result.saved) await signalChange(context.actor.userId);
      return result;
    }),
    forget: authed.coach.health.forget.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const result = await forgetCoachHealth(prisma, context.actor, input);
      if (result.removed) await signalChange(context.actor.userId);
      return result;
    }),
    trends: authed.coach.health.trends.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return coachMeasurementTrendValues(prisma, context.actor, input);
    }),
    day: authed.coach.health.day.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return coachHealthDayValues(prisma, context.actor, input.date);
    }),
  };
}
