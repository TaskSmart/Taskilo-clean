import { useLingui } from "@lingui/react/macro";
import type { CoachTrainingPlan as Plan } from "@rakazo/contracts";
import { coachDate, coachPlanDaysOn, coachWeekdayName } from "@rakazo/core";
import type { z } from "zod";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

type CoachTrainingPlan = z.infer<typeof Plan>;
type Day = CoachTrainingPlan["days"][number];

/** The active plan's days, each with its weekdays, or "Today" when it is scheduled today. */
export function NativeActivePlan({
  plan,
  date,
  disabled,
  onOpen,
  onStart,
}: {
  plan: CoachTrainingPlan;
  date: string;
  disabled: boolean;
  onOpen: () => void;
  onStart: (day: Day, index: number) => void;
}) {
  const { t, i18n } = useLingui();
  const today = date === coachDate() ? coachPlanDaysOn(plan, date) : [];
  return (
    <SettingsGroup label={t`Active plan`}>
      <SettingsRow title={plan.name} onPress={onOpen} chevron="right" />
      {plan.days.map((day, index) => (
        <SettingsRow
          key={index}
          title={day.name}
          detail={
            !day.weekdays?.length
              ? undefined
              : today.includes(index)
                ? t`Today`
                : day.weekdays
                    .map((weekday) => coachWeekdayName(weekday, i18n.locale, "short"))
                    .join(", ")
          }
          value={t`Start workout`}
          disabled={disabled}
          onPress={() => onStart(day, index)}
        />
      ))}
    </SettingsGroup>
  );
}
