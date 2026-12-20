import { coachCatalogs, searchCoachCatalog } from "@rakazo/adapters";
import { ClientError } from "@rakazo/core";
import { requireCoach } from "@rakazo/db";
import { reviewCoachMenu, saveCoachMenu } from "../coach/nutrition-menus.js";
import { addShopping, recipesShopping, saveTrip, stockTrip } from "../coach/nutrition-shopping.js";
import { saveCoachTemplate } from "../coach/nutrition-templates.js";
import { readCoachReceipt } from "../coach/receipt-import.js";
import { saveShoppingReminder, shoppingReminder } from "../coach/shopping-reminder.js";
import type { RouterContext } from "./context.js";

/** Nutrition and shopping procedures under `coach.nutrition`. `signalChange` tells the owner's clients to re-read. */
export function coachNutritionRoutes(
  { authed, deps }: RouterContext,
  signalChange: (userId: string) => Promise<void>,
) {
  const { prisma } = deps;
  const routes = authed.coach.nutrition;
  return {
    shoppingReminder: routes.shoppingReminder.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return shoppingReminder(prisma, context.actor, input.botId);
    }),
    saveShoppingReminder: routes.saveShoppingReminder.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const result = await saveShoppingReminder(deps, context.actor, input);
      await signalChange(context.actor.userId);
      return result;
    }),
    catalogs: routes.catalogs.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return coachCatalogs();
    }),
    lookup: routes.lookup.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return searchCoachCatalog(input.kind, input.query, context.signal);
    }),
    saveTemplate: routes.saveTemplate.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const template = await saveCoachTemplate(prisma, context.actor, input, deps.jobs);
      await signalChange(context.actor.userId);
      return template;
    }),
    recipesShopping: routes.recipesShopping.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      return recipesShopping(prisma, context.actor, input);
    }),
    addShopping: routes.addShopping.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const result = await addShopping(prisma, context.actor, input);
      if (result.added) await signalChange(context.actor.userId);
      return result;
    }),
    readReceipt: routes.readReceipt.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      if (!deps.coachModel)
        throw new ClientError(
          "BAD_REQUEST",
          "Receipt reading is unavailable. Enter the trip manually.",
        );
      return readCoachReceipt(prisma, deps.coachModel, context.actor, input, context.signal);
    }),
    saveTrip: routes.saveTrip.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const trip = await saveTrip(prisma, context.actor, input, deps.jobs);
      await signalChange(context.actor.userId);
      return trip;
    }),
    stockTrip: routes.stockTrip.handler(async ({ context, input }) => {
      await requireCoach(prisma, context.actor, input.botId);
      const trip = await stockTrip(prisma, context.actor, input);
      await signalChange(context.actor.userId);
      return trip;
    }),
    reviewMenu: routes.reviewMenu.handler(async ({ context, input }) =>
      reviewCoachMenu(prisma, context.actor, input),
    ),
    saveMenu: routes.saveMenu.handler(async ({ context, input }) => {
      const { planned, event } = await saveCoachMenu(prisma, context.actor, input);
      await signalChange(context.actor.userId);
      if (event) await deps.events.notify(event.threadId, event.seq);
      return { planned };
    }),
  };
}
