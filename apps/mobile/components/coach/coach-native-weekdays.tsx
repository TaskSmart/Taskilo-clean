import { useLingui } from "@lingui/react/macro";
import { COACH_WEEK, coachWeekdayName } from "@rakazo/core";
import { useState } from "react";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { Checkmark } from "../ui/row-accessories";

/**
 * The weekdays a plan day is scheduled on, as the system Alarm's Repeat list shows them: a row with
 * the chosen days that opens a checkmark list. None leaves the day unscheduled.
 */
export function NativeWeekdayPicker({
  sessionName,
  emptyLabel,
  value,
  onChange,
}: {
  sessionName: string;
  emptyLabel?: string;
  value: readonly number[];
  onChange: (weekdays: number[]) => void;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const name = (weekday: number, style: "short" | "long") =>
    coachWeekdayName(weekday, i18n.locale, style);
  const chosen = COACH_WEEK.filter((weekday) => value.includes(weekday));
  return (
    <SettingsGroup>
      <SettingsRow
        title={t`Days`}
        accessibilityLabel={t`Days for ${sessionName || t`this session`}`}
        value={
          chosen.length
            ? chosen.map((weekday) => name(weekday, "short")).join(", ")
            : (emptyLabel ?? t`Any day`)
        }
        chevron={open ? "down" : "right"}
        onPress={() => setOpen(!open)}
      />
      {open
        ? COACH_WEEK.map((weekday) => {
            const selected = value.includes(weekday);
            return (
              <SettingsRow
                key={weekday}
                title={name(weekday, "long")}
                accessibilityState={{ selected }}
                trailing={selected ? <Checkmark /> : null}
                onPress={() =>
                  onChange(
                    selected
                      ? value.filter((day) => day !== weekday)
                      : [...value, weekday].sort((a, b) => a - b),
                  )
                }
              />
            );
          })
        : null}
    </SettingsGroup>
  );
}
