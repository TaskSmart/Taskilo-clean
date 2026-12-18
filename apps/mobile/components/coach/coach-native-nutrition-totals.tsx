import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { coachMacroNote, coachUnknownItemsNote } from "../../lib/coach/nutrition-labels";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

/** A day's food calories and macros against its targets, saying what the totals leave out. */
export function NativeNutritionTotals({
  date,
  stats,
}: {
  date: string;
  stats: RpcOutput<"coach/today"> | undefined;
}) {
  const { t } = useLingui();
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
        label={date}
        footer={stats?.unknownItems ? coachUnknownItemsNote(stats.unknownItems) : undefined}
      >
        <SettingsRow
          title={t`Food calories`}
          detail={target?.kcal != null ? t`Target ${target.kcal} kcal` : undefined}
          value={
            stats?.knownItems
              ? t`${stats.includesEstimates ? "≈ " : ""}${Math.round(stats.kcal)} kcal`
              : "—"
          }
        />
      </SettingsGroup>
      {macroTotals.some(({ grams, goal }) => grams !== null || goal !== null) ? (
        <SettingsGroup footer={coachMacroNote(macros)}>
          {macroTotals.map(({ label, grams, goal }) => (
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
