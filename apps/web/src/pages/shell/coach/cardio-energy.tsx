import { useLingui } from "@lingui/react/macro";
import type { CoachPayload } from "@rakazo/contracts";
import { coachWalkKcal } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { CoachNumberField } from "./coach-fields";
import { useCoachUnits } from "./coach-units";

type Energy = Extract<CoachPayload, { kind: "cardio" }>["energy"];

export function CoachCardioEnergy({
  minutes,
  kilometers,
  walking,
  value,
  onChange,
}: {
  minutes: number;
  kilometers: number | null;
  walking: boolean;
  value: Energy;
  onChange: (energy: Energy) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [estimating, setEstimating] = useState(false);
  const [weight, setWeight] = useState<number | null>(null);
  const kcal = coachWalkKcal(minutes, kilometers, shown.storeWeight(weight));
  const useLabel =
    kcal === null
      ? weight
        ? t`Check walking pace and weight`
        : t`Enter your weight`
      : t`Use estimate of ${kcal} kcal`;
  function apply() {
    if (kcal === null) return;
    onChange({ source: "walking_estimate", kcal });
    setEstimating(false);
    setWeight(null);
  }
  return (
    <>
      <CoachNumberField
        label={
          value?.source === "walking_estimate"
            ? t`Estimated active calories (kcal)`
            : t`Active calories (kcal)`
        }
        value={value?.kcal ?? null}
        onChange={(amount) =>
          onChange(amount === null ? undefined : { kcal: Math.round(amount), source: "manual" })
        }
      />
      {walking && kilometers !== null && kilometers > 0 && minutes > 0 ? (
        <>
          <Button
            type="button"
            variant="ghost"
            aria-expanded={estimating}
            onClick={() => setEstimating(!estimating)}
          >{t`Estimate walking calories`}</Button>
          {estimating ? (
            <>
              <CoachNumberField
                label={t`Weight for level walking (${shown.weightUnit})`}
                value={weight}
                onChange={setWeight}
              />
              <Button type="button" variant="secondary" disabled={kcal === null} onClick={apply}>
                {useLabel}
              </Button>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
