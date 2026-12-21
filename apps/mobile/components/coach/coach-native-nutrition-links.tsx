import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachKind, CoachPayload } from "@rakazo/contracts";
import { newCoachEntry } from "@rakazo/core";
import type { ComponentProps } from "react";
import { useCoachKindNames } from "../../lib/coach/kind-names";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSegmentedControl } from "../native/native-segmented-control";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachDateRow } from "./coach-native-fields";
import { NativeNutritionTotals } from "./coach-native-nutrition-totals";
import { NativeDayMeals } from "./meals/coach-native-day-meals";
import { NativeShoppingChecklist } from "./meals/coach-native-shopping-checklist";
import { ShoppingReminder } from "./meals/coach-native-shopping-reminder";
import { NativeCoachWeek } from "./meals/coach-native-week";

type Glyph = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

export function NativeNutritionLinks({
  tab,
  onTab,
  stats,
  onDate,
  hasTarget,
  day,
  add,
  choose,
}: {
  tab: string;
  onTab: (tab: string) => void;
  stats: ComponentProps<typeof NativeNutritionTotals>["stats"];
  onDate: (date: string) => void;
  hasTarget: boolean;
  day: {
    botId: string;
    date: string;
    onOpen: (record: CoachEntry) => void;
    onLog: (record: CoachEntry) => void;
  };
  add: (entry: CoachPayload, estimate?: boolean) => void;
  choose: (kind: CoachKind) => void;
}) {
  const { t } = useLingui();
  const names = useCoachKindNames();
  const tokens = useMobileTokens();
  const links: (Glyph & { kind: CoachKind; open?: () => void })[] = [
    { kind: "meal", ios: "list.bullet", android: "list-outline" },
    { kind: "food", ios: "bookmark", android: "bookmark-outline" },
    { kind: "meal_template", ios: "square.on.square", android: "copy-outline" },
    {
      kind: "nutrition_target",
      ios: "target",
      android: "locate-outline",
      open: hasTarget ? undefined : () => add(newCoachEntry("nutrition_target")),
    },
    { kind: "recipe", ios: "book", android: "book-outline" },
    { kind: "planned_meal", ios: "calendar", android: "calendar-outline" },
    { kind: "shopping_item", ios: "cart", android: "cart-outline" },
    { kind: "pantry_item", ios: "archivebox", android: "archive-outline" },
    { kind: "shopping_trip", ios: "bag", android: "bag-outline" },
  ];
  function group(title: string, kinds: CoachKind[]) {
    return (
      <SettingsGroup label={title}>
        {kinds.map((kind) => {
          const link = links.find((item) => item.kind === kind);
          return link ? (
            <SettingsRow
              key={kind}
              title={names[kind]}
              chevron="right"
              leading={
                <NativeSymbol
                  ios={link.ios}
                  android={link.android}
                  color={tokens.mutedForeground}
                />
              }
              onPress={link.open ?? (() => choose(kind))}
            />
          ) : null;
        })}
      </SettingsGroup>
    );
  }
  return (
    <>
      <NativeSegmentedControl
        accessibilityLabel={t`Nutrition`}
        value={tab}
        onChange={onTab}
        options={[
          { value: "diary", label: t`Diary` },
          { value: "plan", label: t`Plan & cook` },
          { value: "groceries", label: t`Groceries` },
        ]}
      />
      {tab === "diary" || tab === "plan" ? <NativeCoachWeek {...day} onDate={onDate} /> : null}
      {tab === "diary" ? (
        <>
          <NativeNutritionTotals
            date={day.date}
            onDate={onDate}
            stats={stats}
            onWater={() => add(newCoachEntry("water"))}
          />
          <SettingsGroup label={t`Log a meal`}>
            <SettingsRow
              title={t`Estimate from text or photo`}
              chevron="right"
              onPress={() => add(newCoachEntry("meal"), true)}
            />
            <SettingsRow
              title={t`Enter manually`}
              chevron="right"
              onPress={() => add(newCoachEntry("meal"))}
            />
          </SettingsGroup>
          <NativeDayMeals {...day} />
          {group(t`Food diary`, ["meal", "food", "nutrition_target"])}
        </>
      ) : tab === "plan" ? (
        <>
          <SettingsGroup>
            <CoachDateRow label={t`Day`} value={day.date} disabled={false} onChange={onDate} />
          </SettingsGroup>
          {group(t`Planning`, ["planned_meal", "recipe", "meal_template"])}
          <NativeDayMeals {...day} plannedOnly />
        </>
      ) : (
        <>
          <NativeShoppingChecklist
            botId={day.botId}
            onAdd={() => add(newCoachEntry("shopping_item"))}
          />
          <ShoppingReminder botId={day.botId} />
          {group(t`Shopping`, ["shopping_item", "pantry_item", "shopping_trip"])}
        </>
      )}
    </>
  );
}
