import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachKind, CoachPayload } from "@rakazo/contracts";
import { newCoachEntry } from "@rakazo/core";
import type { ComponentProps } from "react";
import { useCoachKindNames } from "../../lib/coach/kind-names";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { NativeDayMeals } from "./meals/coach-native-day-meals";

type Glyph = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

/** The Nutrition page's meals for the day, its two log actions, then one row per nutrition list. */
export function NativeNutritionLinks({
  hasTarget,
  day,
  add,
  choose,
}: {
  hasTarget: boolean;
  day: { botId: string; date: string; onOpen: (record: CoachEntry) => void };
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
  return (
    <>
      <NativeDayMeals {...day} />
      <SettingsGroup>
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
      <SettingsGroup>
        {links.map(({ kind, ios, android, open }) => (
          <SettingsRow
            key={kind}
            title={names[kind]}
            chevron="right"
            leading={<NativeSymbol ios={ios} android={android} color={tokens.mutedForeground} />}
            onPress={open ?? (() => choose(kind))}
          />
        ))}
      </SettingsGroup>
    </>
  );
}
