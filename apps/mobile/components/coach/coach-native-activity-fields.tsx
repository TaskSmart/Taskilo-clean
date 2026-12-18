import { useLingui } from "@lingui/react/macro";
import type { CoachActivityTarget } from "@rakazo/contracts";
import { newCoachActivityTarget } from "@rakazo/core";
import { SettingsGroup } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { CoachNumber } from "./coach-native-fields";

export function NativeCoachActivityFields({
  target,
  onChange,
}: {
  target: CoachActivityTarget;
  onChange: (target: CoachActivityTarget) => void;
}) {
  const { t } = useLingui();
  const labels = {
    stopwatch: t`Stopwatch`,
    countdown: t`Countdown`,
    intervals: t`Intervals`,
    reps: t`Repetitions`,
  };
  return (
    <>
      <SettingsGroup>
        <MenuPicker
          label={t`Tracking`}
          choices={Object.entries(labels).map(([key, label]) => ({ key, label }))}
          value={target.mode}
          onChange={(mode) => {
            if (
              mode === "stopwatch" ||
              mode === "countdown" ||
              mode === "intervals" ||
              mode === "reps"
            )
              onChange(newCoachActivityTarget(mode));
          }}
        />
      </SettingsGroup>
      {target.mode === "countdown" ? (
        <CoachNumber
          label={t`Duration (minutes)`}
          value={target.minutes}
          onChange={(minutes) => onChange({ ...target, minutes: minutes ?? 0 })}
        />
      ) : null}
      {target.mode === "reps" ? (
        <CoachNumber
          label={t`Target reps`}
          value={target.reps}
          onChange={(reps) => onChange({ ...target, reps: reps ?? 0 })}
        />
      ) : null}
      {target.mode === "intervals" ? (
        <>
          <CoachNumber
            label={t`Work (seconds)`}
            value={target.workSeconds}
            onChange={(workSeconds) => onChange({ ...target, workSeconds: workSeconds ?? 0 })}
          />
          <CoachNumber
            label={t`Recovery (seconds)`}
            value={target.restSeconds}
            onChange={(restSeconds) => onChange({ ...target, restSeconds: restSeconds ?? 0 })}
          />
          <CoachNumber
            label={t`Rounds`}
            value={target.rounds}
            onChange={(rounds) => onChange({ ...target, rounds: rounds ?? 0 })}
          />
        </>
      ) : null}
    </>
  );
}
