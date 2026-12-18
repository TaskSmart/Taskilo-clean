import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachDeviceSource, CoachHealthMetric } from "@rakazo/contracts";
import type { CoachUnitText } from "@rakazo/i18n/coach-units";
import { SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../../components/Notice";
import { useSpaceQueries } from "../../../lib/query/query";
import { useCoachUnits } from "./coach-units";

export function coachHealthMetricLabel(metric: CoachHealthMetric) {
  switch (metric) {
    case "steps":
      return t`Steps`;
    case "distance":
      return t`Distance`;
    case "active_energy":
      return t`Active energy`;
    case "workouts":
      return t`Workouts`;
    case "sleep":
      return t`Sleep`;
    case "weight":
      return t`Weight`;
    case "body_fat":
      return t`Body fat`;
    case "waist":
      return t`Waist`;
  }
}

/** The phone an imported value came from. */
export function coachHealthSourceLabel(source: CoachDeviceSource) {
  return source === "ios" ? t`iPhone` : t`Android phone`;
}

function valueText(metric: CoachHealthMetric, value: number, shown: CoachUnitText) {
  const number = (digits: number, of = value) =>
    new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(of);
  switch (metric) {
    case "steps":
      return number(0);
    case "distance":
      return shown.distance(value / 1000);
    case "active_energy":
      return t`${number(0)} kcal`;
    case "workouts":
      return t`${number(0)} min`;
    case "sleep":
      return t`${Math.floor(value / 60)} h ${Math.round(value % 60)} min`;
    case "weight":
      return shown.weight(value);
    case "body_fat":
      return t`${number(1)}%`;
    case "waist":
      return shown.length(value);
  }
}

/** Marks an entry imported from a phone; an imported entry is changed on the phone, not here. */
export function CoachHealthSource({ source }: { source: CoachDeviceSource }) {
  const { t } = useLingui();
  return (
    <span className="block text-body-sm text-muted-foreground">
      {t`From ${coachHealthSourceLabel(source)}`}
    </span>
  );
}

/**
 * An imported entry, shown instead of its form: the phone's value is what the phone recorded, so it
 * is deleted here or corrected with a manual entry, never edited.
 */
export function CoachHealthImported({
  source,
  values,
}: {
  source: CoachDeviceSource;
  values: { metric: CoachHealthMetric; value: number | null | undefined }[];
}) {
  const shown = useCoachUnits();
  return (
    <div className="grid gap-2">
      <CoachHealthSource source={source} />
      <dl className="grid gap-2">
        {values.flatMap(({ metric, value }) =>
          value == null
            ? []
            : [
                <div key={metric} className="flex items-baseline justify-between gap-3">
                  <dt className="font-medium">{coachHealthMetricLabel(metric)}</dt>
                  <dd className="tabular-nums">{valueText(metric, value, shown)}</dd>
                </div>,
              ],
        )}
      </dl>
    </div>
  );
}

/** What phones imported on a day, each value labelled with the phone it came from. */
export function CoachHealthValues({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const day = useQuery(queries.coach.health.day.queryOptions({ input: { botId, date } }));
  if (day.isPending) return <Spinner aria-label={t`Loading…`} />;
  if (day.error) return <Notice tone="error">{day.error.message}</Notice>;
  if (!day.data.values.length)
    return (
      <p className="text-body-sm text-muted-foreground">{t`Import health data from Coach on your phone.`}</p>
    );
  return (
    <section className="grid gap-2 rounded-xl border border-border p-4">
      <SectionHeading>{t`Imported`}</SectionHeading>
      <dl className="grid gap-2">
        {day.data.values.map(({ metric, source, value }) => (
          <div key={`${metric}:${source}`} className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0">
              <span className="block font-medium">{coachHealthMetricLabel(metric)}</span>
              <CoachHealthSource source={source} />
            </dt>
            <dd className="shrink-0 tabular-nums">{valueText(metric, value, shown)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
