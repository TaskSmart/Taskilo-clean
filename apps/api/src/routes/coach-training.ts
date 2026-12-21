import { requireCoach } from "@rakazo/db";
import { importCoachProgram } from "../coach/training-program-import.js";
import {
  completeCoachRunRecord,
  listCoachRoutes,
  listCoachRuns,
  moveCoachRun,
  planCoachRunRecord,
  readCoachRoute,
  renameCoachRoute,
  saveCoachRoute,
  skipCoachRunRecord,
} from "../coach/training-runs.js";
import { readCoachWorkoutTrends } from "../coach/training-workouts.js";
import type { RouterContext } from "./context.js";

/** Training and running procedures under `coach.training`. `signalChange` tells the owner's clients to re-read. */
export function coachTrainingRoutes(
  { authed, deps }: RouterContext,
  signalChange: (userId: string) => Promise<void>,
) {
  const { prisma, jobs } = deps;
  const training = authed.coach.training;
  return {
    runs: training.runs.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return listCoachRuns(prisma, context.actor, input.botId);
    }),
    planRun: training.planRun.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const run = await planCoachRunRecord(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return run;
    }),
    moveRun: training.moveRun.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const run = await moveCoachRun(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return run;
    }),
    skipRun: training.skipRun.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const run = await skipCoachRunRecord(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return run;
    }),
    completeRun: training.completeRun.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const run = await completeCoachRunRecord(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return run;
    }),
    routes: training.routes.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return listCoachRoutes(prisma, context.actor, input.botId);
    }),
    route: training.route.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return readCoachRoute(prisma, context.actor, input.id);
    }),
    saveRoute: training.saveRoute.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const route = await saveCoachRoute(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return route;
    }),
    importProgram: training.importProgram.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return importCoachProgram(input.text);
    }),
    workoutTrends: training.workoutTrends.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return readCoachWorkoutTrends(prisma, context.actor, input.botId);
    }),
    renameRoute: training.renameRoute.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const route = await renameCoachRoute(prisma, context.actor, jobs, input);
      await signalChange(context.actor.userId);
      return route;
    }),
  };
}
