import { useLingui } from "@lingui/react/macro";
import type { CoachReportMetric } from "@rakazo/contracts";
import { router } from "expo-router";
import { useState } from "react";
import { useCoachUnits } from "../../lib/coach/units";
import { useSave } from "../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";

function dayBefore(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** Saves the shown range as a private page that reads the owner's records each time it opens. */
export function CoachNativeSaveReport({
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
  const [open, setOpen] = useState(false);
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
    save: (chosen: CoachReportMetric, send) =>
      send("coach/saveReport", {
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
    onSaved: ({ pageId }) => router.push({ pathname: "/page", params: { pageId } }),
  });
  return (
    <SettingsGroup footer={save.error?.message}>
      <SettingsRow
        title={t`Create report`}
        chevron={open ? "down" : "right"}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <>
          <MenuPicker
            label={t`Metric`}
            choices={(Object.keys(names) as CoachReportMetric[]).map((key) => ({
              key,
              label: names[key],
            }))}
            value={metric}
            onChange={(key) => {
              if (key in names) setMetric(key as CoachReportMetric);
            }}
          />
          <SettingsRow
            title={t`Save report`}
            chevron="right"
            disabled={save.pending}
            onPress={() => save.run(metric)}
          />
        </>
      ) : null}
    </SettingsGroup>
  );
}
