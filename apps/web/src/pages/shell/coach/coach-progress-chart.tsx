import { useLingui } from "@lingui/react/macro";
import { shownWeight } from "@rakazo/core";
import { coachDurationText } from "@rakazo/i18n/coach-units";
import { useCoachUnits } from "./coach-units";

export function CoachProgressChart({
  points,
  metric,
}: {
  /** `id` tells apart points on the same date, such as two workouts in a day. */
  points: readonly { date: string; value: number | null; id?: string }[];
  metric: "workouts" | "steps" | "kg" | "volume" | "cardio" | "cardioWeek";
}) {
  const { t, i18n } = useLingui();
  const shown = useCoachUnits();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  });
  const max = Math.max(1, ...points.map(({ value }) => value ?? 0));
  return (
    <ul
      className="flex gap-2"
      aria-label={
        metric === "cardio"
          ? t`Cardio by day`
          : metric === "cardioWeek"
            ? t`Cardio by week`
            : metric === "steps"
              ? t`Steps by date`
              : metric === "kg"
                ? t`Heaviest load by date`
                : metric === "volume"
                  ? t`Volume by date`
                  : t`Workouts by date`
      }
    >
      {points.map(({ date, value, id }) => {
        const label = format.format(new Date(`${date}T00:00:00Z`));
        const description =
          value === null
            ? t`${label}, no steps recorded`
            : metric === "cardio"
              ? t`${label}, ${coachDurationText(value)}`
              : metric === "cardioWeek"
                ? t`Week of ${label}, ${coachDurationText(value)}`
                : metric === "steps"
                  ? t`${label}, ${value} steps`
                  : metric === "kg"
                    ? t`${label}, ${shown.weight(value)}`
                    : metric === "volume"
                      ? t`${label}, ${Math.round(shownWeight(value, shown.units))} ${shown.weightUnit} volume`
                      : t`${label}, ${value} workouts`;
        return (
          <li
            className="grid min-w-0 flex-1 gap-1 text-center text-caption text-muted-foreground"
            key={id ?? date}
            aria-label={description}
            title={description}
          >
            <div aria-hidden="true" className="flex h-16 items-end justify-center">
              <div
                className={
                  value
                    ? "w-full max-w-8 rounded-t bg-foreground"
                    : "w-full max-w-8 rounded-t bg-muted"
                }
                style={{ height: value ? `${(value / max) * 100}%` : 2 }}
              />
            </div>
            <span aria-hidden="true">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}
