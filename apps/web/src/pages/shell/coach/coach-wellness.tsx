import { useLingui } from "@lingui/react/macro";
import type { CoachDrink, CoachPayload } from "@rakazo/contracts";
import { Disclosure, Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useId } from "react";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachHealthImported } from "./coach-health-values";
import { useCoachUnits } from "./coach-units";

type Of<Kind extends CoachPayload["kind"]> = Extract<CoachPayload, { kind: Kind }>;

export function useCoachDrinks(): { label: string; value: CoachDrink }[] {
  const { t } = useLingui();
  return [
    { label: t`Water`, value: "water" },
    { label: t`Tea`, value: "tea" },
    { label: t`Coffee`, value: "coffee" },
    { label: t`Milk`, value: "milk" },
    { label: t`Juice`, value: "juice" },
    { label: t`Sports drink`, value: "sports" },
    { label: t`Other drink`, value: "other" },
  ];
}

export function CoachWaterFields({
  water,
  change,
}: {
  water: Of<"water">;
  change: (water: Of<"water">) => void;
}) {
  const { t } = useLingui();
  const drinkId = useId();
  const drinks = useCoachDrinks();
  if (water.source)
    return (
      <CoachHealthImported
        source={water.source}
        values={[{ metric: "hydration", value: water.ml }]}
      />
    );
  return (
    <>
      <Field>
        <FieldLabel htmlFor={drinkId}>{t`Drink`}</FieldLabel>
        <OptionSelect
          id={drinkId}
          value={water.drink ?? "water"}
          options={drinks}
          onValueChange={(drink) => {
            const { drink: _previous, ...rest } = water;
            change(drink === "water" ? rest : { ...rest, drink: drink as CoachDrink });
          }}
        />
      </Field>
      <CoachNumberField
        label={t`Amount (ml)`}
        step={1}
        value={water.ml || null}
        onChange={(ml) => change({ ...water, ml: Math.round(ml ?? 0) })}
      />
    </>
  );
}

function CoachRating({
  label,
  low,
  high,
  value,
  onChange,
}: {
  label: string;
  low: string;
  high: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <OptionSelect
        id={id}
        value={value === null ? "none" : String(value)}
        options={[
          { label: t`Not rated`, value: "none" },
          { label: t`1 ${low}`, value: "1" },
          { label: "2", value: "2" },
          { label: "3", value: "3" },
          { label: "4", value: "4" },
          { label: t`5 ${high}`, value: "5" },
        ]}
        onValueChange={(next) => onChange(next === "none" ? null : Number(next))}
      />
    </Field>
  );
}

export function CoachRecoveryFields({
  recovery,
  change,
}: {
  recovery: Of<"recovery">;
  change: (recovery: Of<"recovery">) => void;
}) {
  const { t } = useLingui();
  if (recovery.source)
    return (
      <CoachHealthImported
        source={recovery.source}
        values={[{ metric: "resting_heart_rate", value: recovery.restingHeartRate }]}
      />
    );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <CoachRating
          label={t`Energy`}
          low={t`Drained`}
          high={t`Energized`}
          value={recovery.energy}
          onChange={(energy) => change({ ...recovery, energy })}
        />
        <CoachRating
          label={t`Soreness`}
          low={t`None`}
          high={t`Very sore`}
          value={recovery.soreness}
          onChange={(soreness) => change({ ...recovery, soreness })}
        />
        <CoachRating
          label={t`Stress`}
          low={t`Calm`}
          high={t`Very stressed`}
          value={recovery.stress}
          onChange={(stress) => change({ ...recovery, stress })}
        />
      </div>
      <CoachNumberField
        label={t`Resting heart rate (bpm)`}
        step={1}
        value={recovery.restingHeartRate}
        onChange={(bpm) =>
          change({ ...recovery, restingHeartRate: bpm === null ? null : Math.round(bpm) })
        }
      />
      <CoachTextField
        label={t`Notes`}
        value={recovery.notes}
        multiline
        maxLength={2000}
        onChange={(notes) => change({ ...recovery, notes })}
      />
    </>
  );
}

export function CoachSleepFields({
  sleep,
  change,
}: {
  sleep: Of<"sleep">;
  change: (sleep: Of<"sleep">) => void;
}) {
  const { t } = useLingui();
  const qualityId = useId();
  if (sleep.source)
    return (
      <CoachHealthImported
        source={sleep.source}
        values={[{ metric: "sleep", value: sleep.minutes }]}
      />
    );
  return (
    <>
      <CoachNumberField
        label={t`Hours slept`}
        step={0.25}
        value={sleep.minutes / 60}
        onChange={(hours) => change({ ...sleep, minutes: Math.round((hours ?? 0) * 60) })}
      />
      <Field>
        <FieldLabel htmlFor={qualityId}>{t`Sleep quality`}</FieldLabel>
        <OptionSelect
          id={qualityId}
          value={sleep.quality === null ? "none" : String(sleep.quality)}
          options={[
            { label: t`Not rated`, value: "none" },
            { label: t`1 Poor`, value: "1" },
            { label: t`2 Fair`, value: "2" },
            { label: t`3 Good`, value: "3" },
            { label: t`4 Very good`, value: "4" },
            { label: t`5 Excellent`, value: "5" },
          ]}
          onValueChange={(quality) =>
            change({ ...sleep, quality: quality === "none" ? null : Number(quality) })
          }
        />
      </Field>
      <CoachTextField
        label={t`Notes`}
        value={sleep.notes}
        multiline
        maxLength={2000}
        onChange={(notes) => change({ ...sleep, notes })}
      />
    </>
  );
}

export function CoachMeasurementFields({
  check,
  change,
}: {
  check: Of<"check_in">;
  change: (check: Of<"check_in">) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  if (check.source)
    return (
      <CoachHealthImported
        source={check.source}
        values={[
          { metric: "weight", value: check.weightKg },
          { metric: "waist", value: check.waistCm },
          { metric: "body_fat", value: check.bodyFatPercent },
        ]}
      />
    );
  const more = [
    { key: "hipCm", label: t`Hips (${shown.lengthUnit})` },
    { key: "chestCm", label: t`Chest (${shown.lengthUnit})` },
    { key: "armCm", label: t`Upper arm (${shown.lengthUnit})` },
    { key: "thighCm", label: t`Thigh (${shown.lengthUnit})` },
    { key: "neckCm", label: t`Neck (${shown.lengthUnit})` },
  ] as const;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <CoachNumberField
          label={t`Weight (${shown.weightUnit})`}
          value={check.weightKg === null ? null : shown.weightField(check.weightKg)}
          onChange={(weight) => change({ ...check, weightKg: shown.storeWeight(weight) })}
        />
        <CoachNumberField
          label={t`Waist (${shown.lengthUnit})`}
          value={check.waistCm == null ? null : shown.lengthField(check.waistCm)}
          onChange={(waist) => change({ ...check, waistCm: shown.storeLength(waist) })}
        />
        <CoachNumberField
          label={t`Body fat (%)`}
          value={check.bodyFatPercent ?? null}
          onChange={(bodyFatPercent) => change({ ...check, bodyFatPercent })}
        />
      </div>
      <Disclosure
        summary={t`More measurements`}
        defaultOpen={more.some(({ key }) => (check[key] ?? null) !== null)}
        contentClassName="pt-3"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {more.map(({ key, label }) => (
            <CoachNumberField
              key={key}
              label={label}
              value={check[key] == null ? null : shown.lengthField(check[key])}
              onChange={(value) => change({ ...check, [key]: shown.storeLength(value) })}
            />
          ))}
        </div>
      </Disclosure>
    </>
  );
}
