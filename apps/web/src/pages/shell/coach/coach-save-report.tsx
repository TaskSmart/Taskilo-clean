import { useLingui } from "@lingui/react/macro";
import type { CoachReportMetric } from "@rakazo/contracts";
import { Button, Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useOpenPage } from "../../../lib/pages/pages";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { useCoachUnits } from "./coach-units";

function dayBefore(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** Saves the shown range as a private page that reads the owner's records each time it opens. */
export function CoachSaveReport({
  botId,
  through,
  days,
}: {
  botId: string;
  through: string;
  days: number;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const id = useId();
  const queries = useSpaceQueries();
  const openPage = useOpenPage();
  const [metric, setMetric] = useState<CoachReportMetric>("kcal");
  const names: Record<CoachReportMetric, string> = {
    kcal: t`Calories`,
    protein: t`Protein`,
    workouts: t`Workouts`,
    cardioMinutes: t`Cardio minutes`,
    steps: t`Steps`,
    weightKg: t`Weight`,
    waistCm: t`Waist`,
    bodyFatPercent: t`Body fat`,
    waterMl: t`Water`,
    sleepHours: t`Sleep`,
  };
  const units: Record<CoachReportMetric, string> = {
    kcal: t`kcal`,
    protein: t`g`,
    workouts: "",
    cardioMinutes: t`min`,
    steps: "",
    weightKg: shown.weightUnit,
    waistCm: shown.lengthUnit,
    bodyFatPercent: "%",
    waterMl: t`ml`,
    sleepHours: t`h`,
  };
  const save = useSave({
    save: (chosen: CoachReportMetric, rpc) =>
      rpc.coach.saveReport({
        botId,
        title: names[chosen],
        metric: chosen,
        from: dayBefore(through, days - 1),
        through,
        units: shown.units,
        labels: {
          metric: names[chosen],
          unit: units[chosen],
          total: t`Total`,
          average: t`Average on logged days`,
          entries: t`Entries`,
          date: t`Date`,
          entry: t`Entry`,
          empty: t`Nothing recorded in this range.`,
          partial: t`Some meals have items without a value.`,
          estimated: t`Includes estimates.`,
        },
      }),
    stale: [queries.pages.list.key()],
    onSaved: ({ pageId }) => openPage(pageId),
  });
  return (
    <div className="grid gap-2">
      <div className="flex items-end gap-2">
        <Field className="flex-1">
          <FieldLabel htmlFor={id}>{t`Metric`}</FieldLabel>
          <OptionSelect
            id={id}
            value={metric}
            options={(Object.keys(names) as CoachReportMetric[]).map((value) => ({
              value,
              label: names[value],
            }))}
            onValueChange={setMetric}
          />
        </Field>
        <Button variant="secondary" disabled={save.pending} onClick={() => save.run(metric)}>
          {t`Save report`}
        </Button>
      </div>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
    </div>
  );
}
