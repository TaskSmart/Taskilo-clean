import { coachFollowUpJobKey } from "@rakazo/adapter-kit";
import {
  deliverCoachFollowUp,
  getCoachReminders,
  lookupCoachMap,
  saveCoachReminders,
  skipCoachCheckIn,
} from "@rakazo/adapters";
import type { CoachMapLookup } from "@rakazo/contracts";
import { CoachDiagram, CoachGeneratedRecipe, CoachIngredientScan } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { accountPreferencesChangesScope, canOpenCoach, requireCoach } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { cancelCoachDraft } from "../coach/drafts.js";
import { readGuide, saveGuide } from "../coach/exercise-guide.js";
import { exerciseGuideInstructions } from "../coach/exercise-guide.prompt.js";
import { generateCoachPlan, starterCoachPlan } from "../coach/generate-plan.js";
import { mealPhoto } from "../coach/meal-estimate.js";
import { generateRecipeInstructions, scanIngredientsInstructions } from "../coach/recipe.prompt.js";
import {
  getCoachProgress,
  getCoachToday,
  listCoachEntries,
  readActiveCoachPlan,
  readCoachExerciseRecords,
  readCoachPreferences,
  readOwnCoachEntry,
  removeCoachEntry,
  saveCoachEntry,
  saveCoachPreferences,
  searchCoachFoods,
} from "../coach/records.js";
import { saveCoachReport } from "../coach/reports.js";
import { reviewCoachLog, reviewCoachPlan } from "../coach/review-plan.js";
import { addRecipeShopping, pantryRecipes, recipeShopping } from "../coach/shopping.js";
import { windowCounter } from "../http/window-counter.js";
import { coachHealthRoutes } from "./coach-health.js";
import { coachNutritionRoutes } from "./coach-nutrition.js";
import { coachTrainingRoutes } from "./coach-training.js";
import type { RouterContext } from "./context.js";

export function coachRoutes(routerContext: RouterContext) {
  const mapRequests = windowCounter(60_000);
  const { authed, deps } = routerContext;
  const { prisma } = deps;
  async function location(
    actor: Parameters<typeof requireCoach>[1],
    { botId, ...input }: CoachMapLookup & { botId: string },
    platform?: "ios",
  ) {
    await requireCoach(prisma, actor, botId);
    if (mapRequests(actor.userId) > 12)
      throw new ClientError("TOO_MANY_REQUESTS", "Try another map in a minute.");
    return lookupCoachMap(input, platform);
  }
  const signalChange = async (userId: string) => {
    await bestEffort(
      "coach change signal",
      deps.events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "coach") ??
        Promise.resolve(),
    );
  };
  return {
    coach: {
      training: coachTrainingRoutes(routerContext, signalChange),
      nutrition: coachNutritionRoutes(routerContext, signalChange),
      health: coachHealthRoutes(routerContext, signalChange),
      reminders: authed.coach.reminders.handler(async ({ context, input }) =>
        getCoachReminders(prisma, context.actor, input.botId),
      ),
      saveReminders: authed.coach.saveReminders.handler(async ({ context, input }) => {
        const settings = await saveCoachReminders(
          prisma,
          context.actor,
          input.botId,
          input.settings,
        );
        await signalChange(context.actor.userId);
        return settings;
      }),
      skipCheckIn: authed.coach.skipCheckIn.handler(async ({ context, input }) => {
        const skipped = await skipCoachCheckIn(deps, context.actor, input.botId, input.messageId);
        await signalChange(context.actor.userId);
        return skipped;
      }),
      status: authed.coach.status.handler(async ({ context, input }) => ({
        available: await canOpenCoach(prisma, context.actor, input.botId),
      })),
      previewImport: authed.coach.previewImport.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const { previewCoachImport } = await import("../coach/import-history.js");
        return previewCoachImport(prisma, context.actor, input);
      }),
      importHistory: authed.coach.importHistory.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const { importCoachHistory } = await import("../coach/import-history.js");
        const result = await importCoachHistory(prisma, context.actor, input);
        if (result.imported) await signalChange(context.actor.userId);
        return result;
      }),
      entries: authed.coach.entries.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return listCoachEntries(prisma, context.actor, input);
      }),
      entry: authed.coach.entry.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return readOwnCoachEntry(prisma, context.actor, input.id);
      }),
      exerciseRecords: authed.coach.exerciseRecords.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return readCoachExerciseRecords(prisma, context.actor);
      }),
      pantryRecipes: authed.coach.pantryRecipes.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return pantryRecipes(prisma, context.actor, input.date);
      }),
      recipeShopping: authed.coach.recipeShopping.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return recipeShopping(prisma, context.actor, input.recipeId);
      }),
      addRecipeShopping: authed.coach.addRecipeShopping.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const result = await addRecipeShopping(prisma, context.actor, input);
        if (result.added) await signalChange(context.actor.userId);
        return result;
      }),
      foods: authed.coach.foods.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return searchCoachFoods(prisma, context.actor, input.query);
      }),
      activePlan: authed.coach.activePlan.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return readActiveCoachPlan(prisma, context.actor);
      }),
      preferences: authed.coach.preferences.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return readCoachPreferences(prisma, context.actor);
      }),
      savePreferences: authed.coach.savePreferences.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const settings = await saveCoachPreferences(prisma, context.actor, input);
        await signalChange(context.actor.userId);
        return settings;
      }),
      reviewLog: authed.coach.reviewLog.handler(async ({ context, input }) =>
        reviewCoachLog(prisma, context.actor, input),
      ),
      reviewPlan: authed.coach.reviewPlan.handler(async ({ context, input }) =>
        reviewCoachPlan(prisma, context.actor, input),
      ),
      cancelDraft: authed.coach.cancelDraft.handler(async ({ context, input }) => {
        const { status, event } = await cancelCoachDraft(prisma, context.actor, input);
        if (event) {
          await signalChange(context.actor.userId);
          await deps.events.notify(event.threadId, event.seq);
        }
        return { status };
      }),
      location: authed.coach.location.handler(({ context, input }) =>
        location(context.actor, input),
      ),
      locationIos: authed.coach.locationIos.handler(({ context, input }) =>
        location(context.actor, input, "ios"),
      ),
      today: authed.coach.today.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return getCoachToday(prisma, context.actor, input.date);
      }),
      progress: authed.coach.progress.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return getCoachProgress(prisma, context.actor, input);
      }),
      saveReport: authed.coach.saveReport.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return saveCoachReport(deps, context.actor, input);
      }),
      catalog: authed.coach.catalog.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const { findExercises } = await import("../coach/catalog.js");
        return findExercises(input.query, input.offset, input.equipment);
      }),
      save: authed.coach.save.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const { entry, followUp, event } = await saveCoachEntry(
          prisma,
          context.actor,
          input,
          deps.jobs,
        );
        await signalChange(context.actor.userId);
        if (event) await deps.events.notify(event.threadId, event.seq);
        if (followUp) {
          await bestEffort(
            "Coach log follow-up",
            (async () => {
              await deliverCoachFollowUp(deps, context.actor, followUp);
              await deps.jobs.cancel(coachFollowUpJobKey(followUp.recordId));
            })(),
          );
        }
        return entry;
      }),
      remove: authed.coach.remove.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const result = await removeCoachEntry(prisma, context.actor, input);
        await signalChange(context.actor.userId);
        return result;
      }),
      scanIngredients: authed.coach.scanIngredients.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        if (!deps.coachModel)
          throw new ClientError(
            "BAD_REQUEST",
            "Photo scanning is unavailable. Type your ingredients instead.",
          );
        return deps.coachModel(context.actor, input.botId, {
          operation: "ingredients",
          instructions: scanIngredientsInstructions,
          input: {},
          image: mealPhoto(input.photo),
          schema: CoachIngredientScan,
          failure: "Coach couldn’t read the photo. Try a clearer photo or type your ingredients.",
          signal: context.signal,
        });
      }),
      generateRecipe: authed.coach.generateRecipe.handler(async ({ context, input }) => {
        const { botId, ...preferences } = input;
        await requireCoach(prisma, context.actor, botId);
        if (!deps.coachModel)
          throw new ClientError(
            "BAD_REQUEST",
            "Recipe generation is unavailable. Browse recipes or add your own.",
          );
        return deps.coachModel(context.actor, botId, {
          operation: "recipe",
          instructions: generateRecipeInstructions,
          input: preferences,
          schema: CoachGeneratedRecipe.refine((recipe) => recipe.servings === preferences.servings),
          failure:
            "Coach couldn’t create this recipe. Check your ingredients and preferences or browse recipes.",
          signal: context.signal,
        });
      }),
      mealEstimate: authed.coach.mealEstimate.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        if (!deps.coachMealEstimate)
          throw new ClientError(
            "BAD_REQUEST",
            "Meal estimation is unavailable. Enter the meal manually.",
          );
        return deps.coachMealEstimate(context.actor, input, context.signal);
      }),
      guide: authed.coach.guide.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return readGuide(prisma, context.actor, input.exerciseId);
      }),
      saveGuide: authed.coach.saveGuide.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        const result = await saveGuide(prisma, context.actor, input);
        await signalChange(context.actor.userId);
        return result;
      }),
      drawExercise: authed.coach.drawExercise.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        if (!deps.coachModel)
          throw new ClientError("BAD_REQUEST", "Coach AI is unavailable. Choose a photo instead.");
        return deps.coachModel(context.actor, input.botId, {
          operation: "diagram",
          instructions: exerciseGuideInstructions,
          input: { name: input.name },
          schema: CoachDiagram,
          failure: "Couldn’t draw this exercise. Choose a photo or try again.",
          signal: context.signal,
        });
      }),
      generatePlan: authed.coach.generatePlan.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        if (!deps.coachModel)
          throw new ClientError(
            "BAD_REQUEST",
            "Plan generation is unavailable. Build a plan manually.",
          );
        return generateCoachPlan(deps.coachModel, context.actor, input, context.signal);
      }),
      starterPlan: authed.coach.starterPlan.handler(async ({ context, input }) => {
        await requireCoach(prisma, context.actor, input.botId);
        return starterCoachPlan();
      }),
    },
  };
}
