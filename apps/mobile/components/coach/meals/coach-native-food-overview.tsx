import { useLingui } from "@lingui/react/macro";
import { coachFoodSummary, coachMealForReview, coachMenuDate } from "@rakazo/core";
import { useState } from "react";
import { ScrollView } from "react-native";
import { useMobileTokens } from "../../../lib/native/native";
import { NativeSymbol } from "../../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { NativeRecipeShopping } from "../coach-native-recipe-shopping";
import { NativeTemplateSave } from "./coach-native-template-save";
export function NativeFoodOverview({
  botId,
  id,
  date,
  entry,
  onLogMeal,
  onSchedule,
}: {
  botId: string;
  id: string;
  date: string;
  entry: Parameters<typeof coachFoodSummary>[0];
  onLogMeal?: (entry: ReturnType<typeof coachMealForReview>) => void;
  onSchedule?: () => void;
}) {
  const { t, i18n } = useLingui();
  const { kcal, protein, carbs, fat } = coachFoodSummary(entry);
  const recipe = entry.kind === "recipe" ? entry : undefined;
  const info =
    entry.kind === "meal"
      ? [coachMenuDate(date, i18n.locale), entry.time].filter(Boolean).join(", ")
      : entry.kind === "food"
        ? entry.portion
        : recipe
          ? recipe.servings === 1
            ? t`1 serving`
            : t`${recipe.servings} servings`
          : undefined;
  const estimated =
    entry.kind === "meal" &&
    (entry.source === "photo_estimate" || entry.source === "text_estimate");
  const energy = !kcal
    ? t`Calories unknown`
    : kcal.missing
      ? t`${kcal.kcal} kcal, some unknown`
      : estimated
        ? t`≈ ${kcal.kcal} kcal`
        : t`${kcal.kcal} kcal`;
  const logLabel =
    entry.kind === "meal"
      ? t`Log again`
      : entry.kind === "recipe"
        ? t`Log one serving`
        : t`Log this food`;
  const nutrition = recipe ? t`Per serving` : t`Nutrition`;
  const macros = [
    protein === null ? null : t`Protein ${protein} g`,
    carbs === null ? null : t`Carbs ${carbs} g`,
    fat === null ? null : t`Fat ${fat} g`,
  ]
    .filter(Boolean)
    .join(", ");
  const [ready, setReady] = useState<string[]>([]);
  const tokens = useMobileTokens();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}
      style={{ backgroundColor: tokens.background }}
    >
      <SettingsGroup>
        <SettingsRow prominent title={entry.name} detail={info} />
        <SettingsRow title={nutrition} detail={macros || undefined} value={energy} />
        {onLogMeal ? (
          <SettingsRow
            title={logLabel}
            tinted
            chevron="right"
            onPress={() => onLogMeal(coachMealForReview(id, entry))}
          />
        ) : null}
        {recipe && onSchedule ? (
          <SettingsRow title={t`Plan a meal`} tinted onPress={onSchedule} chevron="right" />
        ) : null}
      </SettingsGroup>
      {entry.kind !== "food" ? (
        <SettingsGroup
          label={
            recipe
              ? recipe.servings === 1
                ? t`Ingredients for 1 serving`
                : t`Ingredients for ${recipe.servings} servings`
              : t`Foods`
          }
        >
          {entry.items.map((item, index) => {
            const key = JSON.stringify([index, item.name, item.portion]);
            const checked = ready.includes(key);
            return (
              <SettingsRow
                key={index}
                title={item.name}
                detail={item.portion || undefined}
                accessibilityRole={recipe ? "checkbox" : undefined}
                accessibilityState={recipe ? { checked } : undefined}
                onPress={
                  recipe
                    ? () =>
                        setReady((current) =>
                          current.includes(key)
                            ? current.filter((k) => k !== key)
                            : [...current, key],
                        )
                    : undefined
                }
                leading={
                  recipe ? (
                    <NativeSymbol
                      ios={checked ? "checkmark.circle.fill" : "circle"}
                      android={checked ? "checkmark-circle" : "ellipse-outline"}
                      color={checked ? tokens.foreground : tokens.mutedForeground}
                      size={21}
                    />
                  ) : undefined
                }
                value={recipe || item.kcal === null ? undefined : t`${Math.round(item.kcal)} kcal`}
              />
            );
          })}
        </SettingsGroup>
      ) : null}
      {recipe?.instructions ? (
        <SettingsGroup label={t`Instructions`}>
          <SettingsRow title={recipe.instructions} />
        </SettingsGroup>
      ) : null}
      {recipe ? <NativeRecipeShopping botId={botId} recipeId={id} /> : null}
      {recipe || entry.kind === "meal" ? <NativeTemplateSave botId={botId} sourceId={id} /> : null}
    </ScrollView>
  );
}
