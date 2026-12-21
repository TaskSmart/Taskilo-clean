import { useLingui } from "@lingui/react/macro";
import type {
  CoachDeviceSource,
  CoachDrink,
  CoachHealthMetric,
  CoachPayload,
} from "@rakazo/contracts";
import { useState } from "react";
import {
  coachHealthMetricLabel,
  coachHealthSourceLabel,
  coachHealthValueText,
} from "../../lib/coach/health-labels";
import { useCoachUnits } from "../../lib/coach/units";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { CoachField, CoachNumber } from "./coach-native-fields";

type Of<Kind extends CoachPayload["kind"]> = Extract<CoachPayload, { kind: Kind }>;

/**
 * An imported entry, shown instead of its fields: the phone's value is what the phone recorded, so
 * it is deleted here or corrected with a manual entry, never edited.
 */
export function NativeHealthImported({
  source,
  values,
}: {
  source: CoachDeviceSource;
  values: { metric: CoachHealthMetric; value: number | null | undefined }[];
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  return (
    <SettingsGroup label={t`From ${coachHealthSourceLabel(source)}`}>
      {values.flatMap(({ metric, value }) =>
        value == null
          ? []
          : [
              <SettingsRow
                key={metric}
                title={coachHealthMetricLabel(metric)}
                value={coachHealthValueText(metric, value, shown)}
              />,
            ],
      )}
    </SettingsGroup>
  );
}

/** The line under a water, sleep or recovery entry in a history list. */
export function useWellnessDetail(): (entry: CoachPayload) => string | undefined {
  const { t } = useLingui();
  const drinks = useNativeDrinks();
  return (entry) => {
    if (entry.kind === "water") {
      const drink =
        entry.drink && entry.drink !== "water"
          ? drinks.find(({ key }) => key === entry.drink)
          : undefined;
      return drink ? t`${entry.ml} ml ${drink.label}` : t`${entry.ml} ml`;
    }
    if (entry.kind === "sleep")
      return t`${Math.floor(entry.minutes / 60)} h ${entry.minutes % 60} min`;
    if (entry.kind !== "recovery") return undefined;
    const ratings = [
      entry.energy === null ? null : t`Energy ${entry.energy}`,
      entry.soreness === null ? null : t`soreness ${entry.soreness}`,
      entry.stress === null ? null : t`stress ${entry.stress}`,
      entry.restingHeartRate === null ? null : t`${entry.restingHeartRate} bpm resting`,
    ].filter((part) => part !== null);
    return ratings.length ? ratings.join(", ") : undefined;
  };
}

export function useNativeDrinks(): { key: CoachDrink; label: string }[] {
  const { t } = useLingui();
  return [
    { key: "water", label: t`Water` },
    { key: "tea", label: t`Tea` },
    { key: "coffee", label: t`Coffee` },
    { key: "milk", label: t`Milk` },
    { key: "juice", label: t`Juice` },
    { key: "sports", label: t`Sports drink` },
    { key: "other", label: t`Other drink` },
  ];
}

export function NativeWaterFields({
  water,
  change,
}: {
  water: Of<"water">;
  change: (water: Of<"water">) => void;
}) {
  const { t } = useLingui();
  const drinks = useNativeDrinks();
  if (water.source)
    return (
      <NativeHealthImported
        source={water.source}
        values={[{ metric: "hydration", value: water.ml }]}
      />
    );
  return (
    <>
      <SettingsGroup>
        <MenuPicker
          label={t`Drink`}
          choices={drinks}
          value={water.drink ?? "water"}
          onChange={(drink) => {
            const { drink: _previous, ...rest } = water;
            change(drink === "water" ? rest : { ...rest, drink: drink as CoachDrink });
          }}
        />
      </SettingsGroup>
      <CoachNumber
        label={t`Amount (ml)`}
        value={water.ml || null}
        onChange={(ml) => change({ ...water, ml: Math.round(ml ?? 0) })}
      />
    </>
  );
}

function NativeRating({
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
  return (
    <MenuPicker
      label={label}
      choices={[
        { key: "none", label: t`Not rated` },
        { key: "1", label: t`1 ${low}` },
        { key: "2", label: "2" },
        { key: "3", label: "3" },
        { key: "4", label: "4" },
        { key: "5", label: t`5 ${high}` },
      ]}
      value={value === null ? "none" : String(value)}
      onChange={(next) => onChange(next === "none" ? null : Number(next))}
    />
  );
}

export function NativeRecoveryFields({
  recovery,
  change,
}: {
  recovery: Of<"recovery">;
  change: (recovery: Of<"recovery">) => void;
}) {
  const { t } = useLingui();
  if (recovery.source)
    return (
      <NativeHealthImported
        source={recovery.source}
        values={[{ metric: "resting_heart_rate", value: recovery.restingHeartRate }]}
      />
    );
  return (
    <>
      <SettingsGroup>
        <NativeRating
          label={t`Energy`}
          low={t`Drained`}
          high={t`Energized`}
          value={recovery.energy}
          onChange={(energy) => change({ ...recovery, energy })}
        />
        <NativeRating
          label={t`Soreness`}
          low={t`None`}
          high={t`Very sore`}
          value={recovery.soreness}
          onChange={(soreness) => change({ ...recovery, soreness })}
        />
        <NativeRating
          label={t`Stress`}
          low={t`Calm`}
          high={t`Very stressed`}
          value={recovery.stress}
          onChange={(stress) => change({ ...recovery, stress })}
        />
      </SettingsGroup>
      <CoachNumber
        label={t`Resting heart rate (bpm)`}
        value={recovery.restingHeartRate}
        onChange={(bpm) =>
          change({ ...recovery, restingHeartRate: bpm === null ? null : Math.round(bpm) })
        }
      />
      <CoachField
        label={t`Notes`}
        multiline
        value={recovery.notes}
        maxLength={2000}
        onChangeText={(notes) => change({ ...recovery, notes })}
      />
    </>
  );
}

export function NativeSleepFields({
  sleep,
  change,
  disabled,
}: {
  sleep: Of<"sleep">;
  change: (sleep: Of<"sleep">) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  if (sleep.source)
    return (
      <NativeHealthImported
        source={sleep.source}
        values={[{ metric: "sleep", value: sleep.minutes }]}
      />
    );
  return (
    <>
      <CoachNumber
        label={t`Hours slept`}
        value={sleep.minutes / 60}
        onChange={(hours) => change({ ...sleep, minutes: Math.round((hours ?? 0) * 60) })}
      />
      <SettingsGroup>
        <MenuPicker
          label={t`Sleep quality`}
          choices={[
            { key: "none", label: t`Not rated` },
            { key: "1", label: t`1 Poor` },
            { key: "2", label: t`2 Fair` },
            { key: "3", label: t`3 Good` },
            { key: "4", label: t`4 Very good` },
            { key: "5", label: t`5 Excellent` },
          ]}
          value={sleep.quality === null ? "none" : String(sleep.quality)}
          disabled={disabled}
          onChange={(quality) =>
            change({ ...sleep, quality: quality === "none" ? null : Number(quality) })
          }
        />
      </SettingsGroup>
      <CoachField
        label={t`Notes`}
        multiline
        value={sleep.notes}
        maxLength={2000}
        onChangeText={(notes) => change({ ...sleep, notes })}
      />
    </>
  );
}

export function NativeMeasurementFields({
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
      <NativeHealthImported
        source={check.source}
        values={[
          { metric: "weight", value: check.weightKg },
          { metric: "waist", value: check.waistCm },
          { metric: "body_fat", value: check.bodyFatPercent },
        ]}
      />
    );
  return (
    <>
      <CoachNumber
        label={t`Weight (${shown.weightUnit})`}
        value={check.weightKg === null ? null : shown.weightField(check.weightKg)}
        onChange={(weight) => change({ ...check, weightKg: shown.storeWeight(weight) })}
      />
      <CoachNumber
        label={t`Waist (${shown.lengthUnit})`}
        value={check.waistCm == null ? null : shown.lengthField(check.waistCm)}
        onChange={(waist) => change({ ...check, waistCm: shown.storeLength(waist) })}
      />
      <CoachNumber
        label={t`Body fat (%)`}
        value={check.bodyFatPercent ?? null}
        onChange={(bodyFatPercent) => change({ ...check, bodyFatPercent })}
      />
      <MoreMeasurements check={check} change={change} />
    </>
  );
}

function MoreMeasurements({
  check,
  change,
}: {
  check: Of<"check_in">;
  change: (check: Of<"check_in">) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const more = [
    { key: "hipCm", label: t`Hips (${shown.lengthUnit})` },
    { key: "chestCm", label: t`Chest (${shown.lengthUnit})` },
    { key: "armCm", label: t`Upper arm (${shown.lengthUnit})` },
    { key: "thighCm", label: t`Thigh (${shown.lengthUnit})` },
    { key: "neckCm", label: t`Neck (${shown.lengthUnit})` },
  ] as const;
  const [open, setOpen] = useState(() => more.some(({ key }) => (check[key] ?? null) !== null));
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          title={t`More measurements`}
          chevron={open ? "down" : "right"}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
        />
      </SettingsGroup>
      {open
        ? more.map(({ key, label }) => (
            <CoachNumber
              key={key}
              label={label}
              value={check[key] == null ? null : shown.lengthField(check[key])}
              onChange={(value) => change({ ...check, [key]: shown.storeLength(value) })}
            />
          ))
        : null}
    </>
  );
}
