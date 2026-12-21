import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { coachMenuDate, coachMenuDays, coachServingKcal } from "@rakazo/core";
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

/** Reviews a drafted menu; confirming saves its new recipes and a planned meal per date. */
export function NativeMenuReview({
  botId,
  card,
}: {
  botId: string;
  card: { messageId: string; draftId: string };
}) {
  const { t, i18n } = useLingui();
  const [expanded, setExpanded] = useState<number>();
  const router = useRouter();
  const kcalText = (estimate: ReturnType<typeof coachServingKcal>) =>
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
  const detail = ({ recipe, recipeId, servings }: Meal) =>
    [
      servings === 1 ? t`1 serving` : t`${servings} servings`,
      kcalText(coachServingKcal(recipe.items, recipe.servings, servings)),
      recipeId ? t`Saved recipe` : undefined,
    ]
      .filter(Boolean)
      .join(", ");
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
          disabled: meals.some(({ servings }) => servings < 0.25 || servings > 100),
          onPress: () => save.run("save"),
        }
      : null,
  });
  const change = (index: number, meal: Meal | null) => {
    if (save.pending) return;
    if (!meal) setExpanded(undefined);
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
      {coachMenuDays(meals).map(({ date, rows }) => (
        <SettingsGroup key={date} label={coachMenuDate(date, i18n.locale)}>
          {rows.map(({ meal, index }) => (
            <Fragment key={index}>
              <SettingsRow
                title={meal.recipe.name}
                detail={detail(meal)}
                accessibilityState={{ expanded: expanded === index }}
                chevron={expanded === index ? "down" : "right"}
                onPress={() => setExpanded(expanded === index ? undefined : index)}
              />
              {expanded === index ? (
                <>
                  <SettingsRow
                    title={
                      meal.recipe.servings === 1
                        ? t`Ingredients for 1 serving`
                        : t`Ingredients for ${meal.recipe.servings} servings`
                    }
                    detail={meal.recipe.items
                      .map((item) => [item.name, item.portion].filter(Boolean).join(", "))
                      .join("\n")}
                  />
                  {meal.recipe.instructions ? (
                    <Text style={{ color: tokens.foreground, padding: 16 }}>
                      {meal.recipe.instructions}
                    </Text>
                  ) : null}

                  <CoachDateRow
                    label={t`Date`}
                    value={meal.date}
                    disabled={save.pending}
                    onChange={(date) => change(index, { ...meal, date })}
                  />
                  <CoachNumber
                    label={t`Servings`}
                    value={meal.servings || null}
                    onChange={(servings) => change(index, { ...meal, servings: servings ?? 0 })}
                  />
                  {meals.length > 1 ? (
                    <SettingsRow
                      title={t`Remove meal`}
                      destructive
                      disabled={save.pending}
                      onPress={() => change(index, null)}
                    />
                  ) : null}
                </>
              ) : null}
            </Fragment>
          ))}
        </SettingsGroup>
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
