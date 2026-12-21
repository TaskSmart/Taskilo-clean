import { useLingui } from "@lingui/react/macro";
import type { CoachDeviceSource, CoachHealthMetric } from "@rakazo/contracts";
import { coachChatReadings } from "@rakazo/core";
import {
  coachHealthMetricLabel,
  coachHealthSourceLabel,
  coachHealthValueText,
} from "@rakazo/i18n/coach-units";
import { Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../../components/Notice";
import { useSpaceQueries } from "../../../lib/query/query";
import { useCoachUnits } from "./coach-units";

export { coachHealthMetricLabel, coachHealthSourceLabel };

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
                  <dd className="shrink-0 tabular-nums">
                    {coachHealthValueText(metric, value, shown)}
                  </dd>
                </div>,
              ],
        )}
      </dl>
    </div>
  );
}

export function CoachChatHealth({
  botId,
  date,
  metric,
}: {
  botId: string;
  date: string;
  metric?: CoachHealthMetric;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const shown = useCoachUnits();
  const day = useQuery(queries.coach.today.queryOptions({ input: { botId, date } }));
  const imported = useQuery(queries.coach.health.day.queryOptions({ input: { botId, date } }));
  if (day.error || imported.error) return <p>{t`Summary unavailable`}</p>;
  if (day.isPending || imported.isPending) return <Spinner aria-label={t`Loading…`} />;
  const rows = coachChatReadings(day.data, imported.data.values, [], metric);
  const activity = !metric || metric === "workouts";
  if (!rows.length && !activity)
    return <p className="text-body-sm text-muted-foreground">{t`No reading for this day.`}</p>;
  return (
    <div className="grid gap-2 text-body-sm">
      {activity && <p>{t`Completed workouts: ${day.data.completedWorkouts}`}</p>}
      {activity && day.data.cardioMinutes > 0 && <p>{t`Cardio: ${day.data.cardioMinutes} min`}</p>}
      {!metric && day.data.knownItems > 0 && (
        <p>{t`Food calories: ${day.data.includesEstimates ? "≈ " : ""}${Math.round(day.data.kcal)} kcal`}</p>
      )}
      {rows.map((item) => (
        <div key={item.metric} className="flex items-baseline justify-between gap-2">
          <div>
            {item.metric === "workouts" ? t`Workout time` : coachHealthMetricLabel(item.metric)}
            {item.source && <CoachHealthSource source={item.source} />}
          </div>
          <span className="tabular-nums">
            {coachHealthValueText(item.metric, item.value, shown)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** What phones imported on a day, each value labelled with the phone it came from. */
export function CoachHealthValues({
  botId,
  date,
  metric,
}: {
  botId: string;
  date: string;
  metric?: CoachHealthMetric;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const day = useQuery(queries.coach.health.day.queryOptions({ input: { botId, date } }));
  if (day.isPending) return <Spinner aria-label={t`Loading…`} />;
  if (day.error) return <Notice tone="error">{day.error.message}</Notice>;
  const values = day.data.values.filter((item) => !metric || item.metric === metric);
  if (!values.length)
    return (
      <p className="text-body-sm text-muted-foreground">{t`Import health data from Coach on your phone.`}</p>
    );
  const sources = new Set(values.map(({ source }) => source));
  return (
    <>
      {[...sources].map((source) => (
        <section key={source} className="rounded-xl border border-border p-4">
          <CoachHealthImported
            source={source}
            values={values.filter((item) => item.source === source)}
          />
        </section>
      ))}
    </>
  );
}
