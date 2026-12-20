import { oc } from "@orpc/contract";
import * as z from "zod";
import {
  CoachBarcode,
  CoachClockTime,
  CoachDraftStatus,
  CoachMealEstimate,
  CoachRecipeDraft,
  CoachServingCount,
} from "./coach-log.js";

const title = z.string().trim().min(1).max(120);
const quantity = z.number().min(0).max(100_000);

/** A meal kept to log again: a confirmed meal as eaten, or one serving of a recipe. */
export const CoachMealTemplateEntry = CoachMealEstimate.extend({
  kind: z.literal("meal_template"),
});

const tripItem = z.object({
  name: title,
  quantity: quantity.positive(),
  unit: z.string().trim().max(48),
  price: quantity.nullable(),
  /** Added to the pantry, so adding the trip's stock again skips it. */
  stocked: z.boolean().optional(),
});

/** A photo's SHA-256, so the same receipt is not imported twice. */
const receiptFingerprint = z.string().regex(/^[0-9a-f]{64}$/);

/** One shopping trip: what was bought and where. Buying never adds stock or intake by itself. */
export const CoachShoppingTripEntry = z.object({
  kind: z.literal("shopping_trip"),
  store: z.string().trim().max(120),
  items: z.array(tripItem).min(1).max(200),
  source: z.enum(["manual", "receipt"]),
  receipt: receiptFingerprint.optional(),
});

/** A receipt read by the model, for the user to correct before anything is saved. */
export const CoachReceiptDraft = z.object({
  store: z.string().trim().max(120),
  items: z
    .array(tripItem.omit({ stocked: true }))
    .min(1)
    .max(200),
});

export const COACH_RECEIPT_MAX_BASE64 = 950_000;

const tripRecord = z.object({
  id: z.string(),
  date: z.iso.date(),
  revision: z.number().int().positive(),
  entry: CoachShoppingTripEntry,
});

const menuCard = z.object({
  botId: z.string().min(1).max(120),
  messageId: z.string().min(1).max(120),
  draftId: z.uuid(),
});
const menuMeal = z.object({
  date: z.iso.date(),
  recipe: CoachRecipeDraft,
  servings: CoachServingCount,
  /** The saved recipe it uses; null saves the drafted recipe as a new one. */
  recipeId: z.uuid().nullable(),
});

/** Nutrition and shopping record kinds; each joins the shared Coach record union. */
export const COACH_NUTRITION_PAYLOADS = [CoachMealTemplateEntry, CoachShoppingTripEntry] as const;

/** Nutrition and shopping procedures, served under `coach.nutrition`. */
const catalogContext = z.object({ botId: title });
const source = z.object({ label: title, site: z.url() });
export const CoachCatalogItem = z.object({
  url: z.url(),
  entry: z.discriminatedUnion("kind", [
    CoachMealEstimate.shape.items.element.extend({
      kind: z.literal("food"),
      barcode: CoachBarcode.optional(),
    }),
    CoachRecipeDraft.extend({ kind: z.literal("recipe") }),
  ]),
});
export type CoachCatalogItem = z.infer<typeof CoachCatalogItem>;
const shoppingSchedule = z.object({
  active: z.boolean(),
  weekday: z.number().int().min(0).max(6),
  time: CoachClockTime,
});
export const coachNutritionRpc = {
  catalogs: oc
    .input(catalogContext)
    .output(z.object({ food: source.nullable(), recipe: source.nullable() })),
  lookup: oc
    .input(catalogContext.extend({ kind: z.enum(["food", "recipe"]), query: title.min(2) }))
    .output(z.array(CoachCatalogItem).max(10)),
  shoppingReminder: oc
    .input(catalogContext)
    .output(shoppingSchedule.extend({ timezone: title, custom: z.boolean() })),
  saveShoppingReminder: oc
    .input(catalogContext.extend(shoppingSchedule.shape))
    .output(z.object({ active: z.boolean() })),

  /** Keeps one of the owner's saved meals or recipes as a template under the new `id`. */
  saveTemplate: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        id: z.uuid(),
        date: z.iso.date(),
        sourceId: z.string().min(1).max(120),
      }),
    )
    .output(
      z.object({
        id: z.string(),
        date: z.iso.date(),
        revision: z.number().int().positive(),
        entry: CoachMealTemplateEntry,
      }),
    ),
  /** What the chosen recipes need, less pantry stock and what the open list already holds. */
  recipesShopping: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        date: z.iso.date(),
        recipes: z
          .array(
            z.object({
              id: z.string().min(1).max(120),
              servings: z.number().min(0.25).max(100).optional(),
            }),
          )
          .min(1)
          .max(20),
      }),
    )
    .output(
      z.object({
        items: z.array(
          z.object({
            name: title,
            quantity: quantity.positive(),
            unit: z.string().max(48),
            have: z.enum(["pantry", "list"]).nullable(),
          }),
        ),
      }),
    ),
  /** Adds the chosen items to the open shopping list, skipping names already on it. */
  addShopping: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        date: z.iso.date(),
        items: z
          .array(
            z.object({
              name: title,
              quantity: quantity.positive(),
              unit: z.string().trim().max(48),
            }),
          )
          .min(1)
          .max(200),
      }),
    )
    .output(z.object({ added: z.number().int().nonnegative() })),
  /** Reads a receipt photo into a draft trip. Nothing is saved. `duplicate`: a saved trip it repeats. */
  readReceipt: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        photo: z.string().min(1).max(COACH_RECEIPT_MAX_BASE64),
      }),
    )
    .output(
      z.object({
        draft: CoachReceiptDraft,
        receipt: receiptFingerprint,
        duplicate: z.object({ id: z.string(), date: z.iso.date() }).nullable(),
      }),
    ),
  /** Saves a trip; a receipt already saved as another trip is refused. */
  saveTrip: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        id: z.uuid(),
        date: z.iso.date(),
        expectedRevision: z.number().int().min(0),
        entry: CoachShoppingTripEntry,
      }),
    )
    .output(tripRecord),
  /** Adds the named, not yet stocked items of a saved trip to the pantry. */
  stockTrip: oc
    .input(
      z.object({
        botId: z.string().min(1).max(120),
        id: z.uuid(),
        expectedRevision: z.number().int().positive(),
        names: z.array(title).min(1).max(200),
      }),
    )
    .output(tripRecord),
  /** A menu draft from chat, each meal matched to a saved recipe of the same name or none. */
  reviewMenu: oc.input(menuCard).output(
    z.object({
      status: CoachDraftStatus,
      name: title,
      meals: z.array(menuMeal),
    }),
  ),
  /**
   * Confirms a menu draft as the user edited it: new recipes are saved once and each meal becomes
   * a planned meal on its date. Confirming it again saves nothing more.
   */
  saveMenu: oc
    .input(menuCard.extend({ meals: z.array(menuMeal).min(1).max(21) }))
    .output(z.object({ planned: z.number().int().nonnegative() })),
};
