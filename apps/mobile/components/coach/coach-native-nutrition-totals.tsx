import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { useState } from "react";
import { View } from "react-native";
import { coachMacroNote, coachUnknownItemsNote } from "../../lib/coach/nutrition-labels";
import { useMobileTokens } from "../../lib/native/native";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachDateRow } from "./coach-native-fields";

/** A day's food calories and macros against its targets, saying what the totals leave out. */
export function NativeNutritionTotals({
  date,
  onDate,
  onWater,
  stats,
}: {
  date: string;
  onWater: () => void;
  onDate: (date: string) => void;
  stats: RpcOutput<"coach/today"> | undefined;
}) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const tokens = useMobileTokens();
  const macros = stats?.macros;
  const target = stats?.target;
  const macroTotals = [
    { label: t`Protein`, grams: macros?.protein ?? null, goal: target?.protein ?? null },
    { label: t`Carbs`, grams: macros?.carbs ?? null, goal: target?.carbs ?? null },
    { label: t`Fat`, grams: macros?.fat ?? null, goal: target?.fat ?? null },
  ];
  return (
    <>
      <SettingsGroup
        footer={stats?.unknownItems ? coachUnknownItemsNote(stats.unknownItems) : undefined}
      >
        <CoachDateRow label={t`Day`} value={date} disabled={false} onChange={onDate} />
        <SettingsRow
          prominent
          title={t`Food calories`}
          detail={target?.kcal != null ? t`Target ${target.kcal} kcal` : undefined}
          value={
            stats?.knownItems
              ? t`${stats.includesEstimates ? "≈ " : ""}${Math.round(stats.kcal)} kcal`
              : "—"
          }
        />
        {target?.kcal && stats?.knownItems ? (
          <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
            <View
              style={{
                height: 5,
                borderRadius: 4,
                overflow: "hidden",
                backgroundColor: tokens.border,
              }}
            >
              <View
                style={{
                  height: 5,
                  width: `${Math.min(100, (100 * stats.kcal) / target.kcal)}%`,
                  backgroundColor: tokens.foreground,
                  borderRadius: 4,
                }}
              />
            </View>
          </View>
        ) : null}
        <SettingsRow
          title={t`Log water`}
          value={stats?.waterMl != null ? t`${stats.waterMl} ml` : "—"}
          detail={target?.waterMl != null ? t`Target ${target.waterMl} ml` : undefined}
          onPress={onWater}
          chevron="right"
        />
      </SettingsGroup>
      {macroTotals.some(({ grams, goal }) => grams !== null || goal !== null) ? (
        <SettingsGroup footer={expanded ? coachMacroNote(macros) : undefined}>
          <SettingsRow
            title={t`Macros`}
            detail={
              expanded
                ? undefined
                : macroTotals
                    .filter((row) => row.grams !== null)
                    .map(({ label, grams }) => `${label} ${Math.round((grams ?? 0) * 10) / 10} g`)
                    .join(", ") || undefined
            }
            chevron={expanded ? "down" : "right"}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
          />
          {expanded &&
            macroTotals.map(({ label, grams, goal }) => (
              <SettingsRow
                key={label}
                title={label}
                detail={goal === null ? undefined : t`Target ${goal} g`}
                value={grams === null ? "—" : t`${Math.round(grams * 10) / 10} g`}
              />
            ))}
        </SettingsGroup>
      ) : null}
    </>
  );
}
