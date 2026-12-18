import { useLingui } from "@lingui/react/macro";
import { COACH_WEEK, coachWeekdayName } from "@rakazo/core";
import { Field, FieldLabel, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { useId } from "react";

/** Chooses the weekdays a plan day is scheduled on; none leaves it unscheduled. */
export function CoachWeekdayPicker({
  label,
  groupLabel,
  value,
  onChange,
}: {
  label: string;
  /** What a screen reader hears for the group, naming the session it schedules. */
  groupLabel: string;
  value: readonly number[];
  onChange: (weekdays: number[]) => void;
}) {
  const { i18n } = useLingui();
  const labelId = useId();
  const name = (weekday: number, style: "short" | "long") =>
    coachWeekdayName(weekday, i18n.locale, style);
  return (
    <Field>
      <FieldLabel id={labelId} aria-hidden>
        {label}
      </FieldLabel>
      <ToggleGroup
        aria-label={groupLabel}
        multiple
        variant="segmented"
        size="sm"
        spacing={1}
        className="grid grid-cols-7"
        value={value.map(String)}
        onValueChange={(next) => onChange(next.map(Number).sort((a, b) => a - b))}
      >
        {COACH_WEEK.map((weekday) => (
          <ToggleGroupItem key={weekday} value={String(weekday)} aria-label={name(weekday, "long")}>
            {name(weekday, "short")}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}
