import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachItemTotals } from "@rakazo/core";
import { errorText } from "../../../lib/api/user-error";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { useMealSourceLabel } from "./coach-native-meal-source";

/** The meals behind a day's food total, by time eaten, each opening its entry. */
export function NativeDayMeals({
  botId,
  date,
  onOpen,
}: {
  botId: string;
  date: string;
  onOpen: (record: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const sourceLabel = useMealSourceLabel();
  const list = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "meal", from: date, through: date }),
  );
  const meals = (list.data?.entries ?? [])
    .flatMap((record) => (record.entry.kind === "meal" ? [{ record, meal: record.entry }] : []))
    .sort(
      (a, b) =>
        (a.meal.time ?? "99:99").localeCompare(b.meal.time ?? "99:99") ||
        a.meal.name.localeCompare(b.meal.name),
    );
  if (!list.error && !meals.length) return null;
  return (
    <SettingsGroup label={t`Meals`} footer={list.error ? errorText(list.error) : undefined}>
      {meals.map(({ record, meal }) => {
        const { value, missing } = coachItemTotals(meal.items).kcal;
        const estimated = meal.source === "text_estimate" || meal.source === "photo_estimate";
        const kcal = value === null ? null : Math.round(value);
        return (
          <SettingsRow
            key={record.id}
            title={meal.time ? `${meal.time}  ${meal.name}` : meal.name}
            detail={sourceLabel(meal)}
            value={
              kcal === null
                ? t`Calories unknown`
                : missing
                  ? t`${kcal} kcal, some unknown`
                  : estimated
                    ? t`≈ ${kcal} kcal`
                    : t`${kcal} kcal`
            }
            chevron="right"
            onPress={() => onOpen(record)}
          />
        );
      })}
    </SettingsGroup>
  );
}
