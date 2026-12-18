import { plural, t } from "@lingui/core/macro";

/** What a day's macro totals leave out, or nothing when every value is known and confirmed. */
export function coachMacroNote(
  macros: { partial: boolean; includesEstimates: boolean } | undefined,
) {
  if (macros?.partial && macros.includesEstimates)
    return t`Macro totals include estimates and have missing values.`;
  if (macros?.partial) return t`Some macro values are missing.`;
  if (macros?.includesEstimates) return t`Macro totals include estimates.`;
  return undefined;
}

/** How many food items a day's calorie total leaves out. */
export function coachUnknownItemsNote(count: number) {
  return t`${plural(count, { one: "Calories are missing for # food item.", other: "Calories are missing for # food items." })}`;
}
