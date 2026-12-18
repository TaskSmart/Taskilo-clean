import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachMeasurement } from "@rakazo/contracts";
import { coachTrendChange, shownLength, shownWeight } from "@rakazo/core";
import type { CoachUnitText } from "@rakazo/i18n/coach-units";
import { SectionHeading, Spinner, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSpaceQueries } from "../../../lib/query/query";
import { coachHealthSourceLabel } from "./coach-health-values";
import { useCoachUnits } from "./coach-units";

function measurementLabel(measurement: CoachMeasurement) {
  switch (measurement) {
    case "weight":
      return t`Weight`;
    case "body_fat":
      return t`Body fat`;
    case "waist":
      return t`Waist`;
    case "hip":
      return t`Hips`;
    case "chest":
      return t`Chest`;
    case "arm":
      return t`Upper arm`;
    case "thigh":
      return t`Thigh`;
    case "neck":
      return t`Neck`;
  }
}

function amount(
  measurement: CoachMeasurement,
  value: number,
  shown: CoachUnitText,
  signed = false,
) {
  const format = (of: number) =>
    new Intl.NumberFormat(undefined, {
      maximumFractionDigits: 1,
      signDisplay: signed ? "exceptZero" : "auto",
    }).format(of);
  return measurement === "weight"
    ? t`${format(shownWeight(value, shown.units))} ${shown.weightUnit}`
    : measurement === "body_fat"
      ? t`${format(value)}%`
      : t`${format(shownLength(value, shown.units))} ${shown.lengthUnit}`;
}

/**
 * Each body measurement's latest value and its change over the range, from typed and imported
 * check-ins. A value that came from a phone says which one.
 */
export function CoachMeasurementTrends({ botId, through }: { botId: string; through: string }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const [days, setDays] = useState<30 | 90 | 365>(90);
  const trends = useQuery(
    queries.coach.health.trends.queryOptions({ input: { botId, through, days } }),
  );
  return (
    <section className="grid gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>{t`Measurement trends`}</SectionHeading>
        <ToggleGroup
          aria-label={t`Trend range`}
          variant="segmented"
          size="sm"
          spacing={1}
          className="grid w-64 grid-cols-3"
          value={[String(days)]}
          onValueChange={([next]) => {
            if (next) setDays(Number(next) as 30 | 90 | 365);
          }}
        >
          <ToggleGroupItem value="30">{t`30 days`}</ToggleGroupItem>
          <ToggleGroupItem value="90">{t`90 days`}</ToggleGroupItem>
          <ToggleGroupItem value="365">{t`1 year`}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {trends.isPending ? (
        <Spinner aria-label={t`Loading…`} />
      ) : trends.error ? (
        <Notice tone="error">{trends.error.message}</Notice>
      ) : !trends.data.measurements.length ? (
        <p className="text-body-sm text-muted-foreground">{t`No measurements in this range.`}</p>
      ) : (
        <dl className="grid gap-2">
          {trends.data.measurements.map(({ measurement, points }) => {
            const trend = coachTrendChange(points);
            if (!trend) return null;
            const { latest, change } = trend;
            return (
              <div key={measurement} className="flex items-baseline justify-between gap-3">
                <dt className="min-w-0">
                  <span className="block font-medium">{measurementLabel(measurement)}</span>
                  <span className="block text-body-sm text-muted-foreground">
                    {latest.source
                      ? t`${latest.date}, from ${coachHealthSourceLabel(latest.source)}`
                      : latest.date}
                  </span>
                </dt>
                <dd className="shrink-0 text-end tabular-nums">
                  <span className="block">{amount(measurement, latest.value, shown)}</span>
                  {change === null ? null : (
                    <span className="block text-body-sm text-muted-foreground">
                      {t`${amount(measurement, change, shown, true)} since ${points[0]!.date}`}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
