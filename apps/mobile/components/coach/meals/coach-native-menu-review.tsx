import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { coachItemTotals } from "@rakazo/core";
import { useRouter } from "expo-router";
import { Fragment, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, Text } from "react-native";
import { refreshCoachReads, useLiveStream } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { useMobileTokens } from "../../../lib/native/native";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachDateRow, CoachNumber } from "../coach-native-fields";

type Meal = RpcOutput<"coach/nutrition/reviewMenu">["meals"][number];

/** About what a meal of the drafted recipe holds at its servings, or null when unknown. */
function mealKcal({ recipe, servings }: Meal) {
  const { value, missing } = coachItemTotals(recipe.items).kcal;
  return value === null
    ? null
    : { kcal: Math.round((value * servings) / recipe.servings), missing };
}

/** Reviews a drafted menu; confirming saves its new recipes and a planned meal per date. */
export function NativeMenuReview({
  botId,
  card,
}: {
  botId: string;
  card: { messageId: string; draftId: string };
}) {
  const { t } = useLingui();
  const router = useRouter();
  const kcalText = (estimate: ReturnType<typeof mealKcal>) =>
    estimate === null
      ? t`Calories unknown`
      : estimate.missing
        ? t`About ${estimate.kcal} kcal, some unknown`
        : t`About ${estimate.kcal} kcal`;
  const tokens = useMobileTokens();
  const ref = { botId, ...card };
  const review = useScreenQuery(rpcQuery("coach/nutrition/reviewMenu", ref), {
    onForeground: false,
  });
  const [edited, setEdited] = useState<Meal[]>();
  const meals = edited ?? review.data?.meals ?? [];
  const open = review.data?.status === "open";
  const close = () => {
    refreshCoachReads();
    router.back();
  };
  const save = useSave({
    save: async (operation: "save" | "discard", send) => {
      if (operation === "save") await send("coach/nutrition/saveMenu", { ...ref, meals });
      else await send("coach/cancelDraft", ref);
    },
    onSaved: close,
  });
  useLiveStream(review.isSuccess);
  useScreenHeader({
    title: review.data?.name ?? t`Review menu`,
    action: open
      ? {
          label: t`Save`,
          busy: save.pending,
          disabled: meals.some(({ servings }) => !servings),
          onPress: () => save.run("save"),
        }
      : null,
  });
  const change = (index: number, meal: Meal | null) => {
    if (save.pending) return;
    setEdited(meals.flatMap((current, at) => (at !== index ? [current] : meal ? [meal] : [])));
  };
  if (review.error || (review.data && !open))
    return (
      <SettingsGroup>
        <SettingsRow title={t`This draft is unavailable.`} />
      </SettingsGroup>
    );
  if (!review.data) return <ActivityIndicator accessibilityLabel={t`Loading…`} />;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
      style={{ backgroundColor: tokens.background }}
    >
      {save.error ? (
        <Text style={{ color: tokens.destructive }} accessibilityRole="alert">
          {errorText(save.error)}
        </Text>
      ) : null}
      {meals.map((meal, index) => (
        <Fragment key={index}>
          <SettingsGroup label={meal.recipe.name}>
            <SettingsRow
              title={meal.recipeId ? t`Uses your saved recipe` : t`New recipe`}
              value={meal.recipeId ? undefined : kcalText(mealKcal(meal))}
              dimmed
            />
            <CoachDateRow
              label={t`Date`}
              value={meal.date}
              disabled={save.pending}
              onChange={(date) => change(index, { ...meal, date })}
            />
            {meals.length > 1 ? (
              <SettingsRow
                title={t`Remove meal`}
                destructive
                disabled={save.pending}
                onPress={() => change(index, null)}
              />
            ) : null}
          </SettingsGroup>
          <CoachNumber
            label={t`Servings`}
            value={meal.servings || null}
            onChange={(servings) => change(index, { ...meal, servings: servings ?? 0 })}
          />
        </Fragment>
      ))}
      <SettingsGroup>
        <SettingsRow title={t`Cancel`} disabled={save.pending} onPress={() => router.back()} />
        <SettingsRow
          title={t`Discard draft`}
          destructive
          disabled={save.pending}
          onPress={() =>
            Alert.alert(t`Discard this draft?`, "", [
              { text: t`Cancel`, style: "cancel" },
              { text: t`Discard`, style: "destructive", onPress: () => save.run("discard") },
            ])
          }
        />
      </SettingsGroup>
    </ScrollView>
  );
}
