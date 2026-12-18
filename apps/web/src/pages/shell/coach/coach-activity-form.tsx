import { useLingui } from "@lingui/react/macro";
import type { CoachActivityTarget } from "@rakazo/contracts";
import { newCoachActivityTarget } from "@rakazo/core";
import { Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useId } from "react";
import { CoachNumberField } from "./coach-fields";

export function CoachActivityFields({
  target,
  onChange,
}: {
  target: CoachActivityTarget;
  onChange: (target: CoachActivityTarget) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>{t`Tracking`}</FieldLabel>
        <OptionSelect
          id={id}
          value={target.mode}
          options={[
            { label: t`Stopwatch`, value: "stopwatch" },
            { label: t`Countdown`, value: "countdown" },
            { label: t`Intervals`, value: "intervals" },
            { label: t`Repetitions`, value: "reps" },
          ]}
          onValueChange={(mode) => onChange(newCoachActivityTarget(mode))}
        />
      </Field>
      {target.mode === "countdown" ? (
        <CoachNumberField
          label={t`Duration (minutes)`}
          value={target.minutes}
          onChange={(minutes) => onChange({ ...target, minutes: minutes ?? 0 })}
        />
      ) : null}
      {target.mode === "reps" ? (
        <CoachNumberField
          label={t`Target reps`}
          value={target.reps}
          onChange={(reps) => onChange({ ...target, reps: reps ?? 0 })}
        />
      ) : null}
      {target.mode === "intervals" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <CoachNumberField
            label={t`Work (seconds)`}
            value={target.workSeconds}
            onChange={(workSeconds) => onChange({ ...target, workSeconds: workSeconds ?? 0 })}
          />
          <CoachNumberField
            label={t`Recovery (seconds)`}
            value={target.restSeconds}
            onChange={(restSeconds) => onChange({ ...target, restSeconds: restSeconds ?? 0 })}
          />
          <CoachNumberField
            label={t`Rounds`}
            value={target.rounds}
            onChange={(rounds) => onChange({ ...target, rounds: rounds ?? 0 })}
          />
        </div>
      ) : null}
    </>
  );
}
