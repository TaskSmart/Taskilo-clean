import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachDayMeals, coachServingKcal } from "@rakazo/core";
import { Fragment, useState } from "react";
import { errorText } from "../../../lib/api/user-error";

import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { Checkmark } from "../../ui/row-accessories";
import { useMealSourceLabel } from "./coach-native-meal-source";

/** The meals behind a day's food total, by time eaten, each opening its entry. */
export function NativeDayMeals({
  plannedOnly = false,
  botId,
  date,
  onOpen,
  onLog,
}: {
  plannedOnly?: boolean;
  botId: string;
  date: string;
  onLog: (record: CoachEntry) => void;
  onOpen: (record: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState<string>();
  const sourceLabel = useMealSourceLabel();
  const list = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "meal", from: date, through: date }),
  );
  const menu = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "planned_meal", from: date, through: date }),
  );
  const { planned, logged } = coachDayMeals(list.data?.entries ?? [], menu.data?.entries ?? []);
  const energy = (meal: (typeof logged)[number]["meal"]) => {
    const estimate = coachServingKcal(meal.items);
    if (!estimate) return t`Calories unknown`;
    const { kcal, missing } = estimate;
    return missing
      ? t`${kcal} kcal, some unknown`
      : meal.source === "text_estimate" || meal.source === "photo_estimate"
        ? t`≈ ${kcal} kcal`
        : t`${kcal} kcal`;
  };
  const problem = list.error ?? menu.error;
  const loading = list.isPending || menu.isPending;
  const empty = !loading && !problem && !planned.length && (plannedOnly || !logged.length);
  const label = plannedOnly ? t`Planned meals` : t`Meals`;
  return (
    <SettingsGroup label={label}>
      {loading ? <SettingsRow title={t`Loading…`} /> : null}
      {problem ? <SettingsRow title={errorText(problem)} /> : null}
      {empty ? (
        <SettingsRow
          title={plannedOnly ? t`No meals left to log` : t`No meals planned or logged`}
          dimmed
        />
      ) : null}
      {planned.map(({ record, plan, meal }) => (
        <Fragment key={record.id}>
          <SettingsRow
            title={meal.name}
            detail={[plan.prepared ? t`Cooked` : t`Planned`, energy(meal)].join(", ")}
            chevron={expanded === record.id ? "down" : "right"}
            accessibilityState={{ expanded: expanded === record.id }}
            onPress={() => setExpanded(expanded === record.id ? undefined : record.id)}
          />
          {expanded === record.id ? (
            <>
              <SettingsRow title={t`Review and log meal`} tinted onPress={() => onLog(record)} />
              <SettingsRow title={t`Meal details`} chevron="right" onPress={() => onOpen(record)} />
            </>
          ) : null}
        </Fragment>
      ))}
      {!plannedOnly &&
        logged.map(({ record, meal }) => (
          <SettingsRow
            key={record.id}
            title={meal.name}
            leading={<Checkmark />}
            detail={[meal.time, sourceLabel(meal)].filter(Boolean).join(", ")}
            value={energy(meal)}
            chevron="right"
            onPress={() => onOpen(record)}
          />
        ))}
    </SettingsGroup>
  );
}
