import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, RpcOutput } from "@rakazo/contracts";
import type { CoachCustomExercise } from "@rakazo/core";
import { coachCardioPeriod, coachRunSchedule } from "@rakazo/core";
import { coachDurationText } from "@rakazo/i18n/coach-units";
import { Button, SectionHeading, Spinner, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { CoachProgressChart } from "../coach-progress-chart";
import { useCoachUnits } from "../coach-units";

export function CoachCardio({
  log,
  create,
  open,
  date,
  progress,
  range,
  setRange,
  runs,
  failed,
  retrying,
  retry,
  loading,
}: {
  log: () => void;
  create: (mode: "stopwatch" | "intervals") => void;
  open: (kind: "run_session" | "route") => void;
  date: string;
  progress?: RpcOutput<"coach/progress">;
  range: 7 | 28;
  setRange: (range: 7 | 28) => void;
  runs?: RpcOutput<"coach/training/runs">;
  failed: boolean;
  retrying: boolean;
  retry: () => void;
  loading: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const period = progress && coachCardioPeriod(progress.days);
  const next = coachRunSchedule(runs?.runs ?? [], date).upcoming[0];
  const measures = period
    ? [
        { name: t`Active time`, value: coachDurationText(period.minutes) },
        { name: t`Sessions`, value: period.sessions === null ? null : String(period.sessions) },
        {
          name: t`Recorded distance`,
          value: period.kilometers === null ? null : shown.distance(period.kilometers),
        },
        {
          name: t`Longest session by distance`,
          value:
            period.longestKm === null || (period.sessions ?? 0) < 2
              ? null
              : shown.distance(period.longestKm),
        },
      ]
    : [];
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="brand" onClick={log}>{t`Log cardio`}</Button>
        <Button variant="secondary" onClick={() => open("run_session")}>{t`Scheduled runs`}</Button>
        <Button variant="secondary" onClick={() => open("route")}>{t`Saved routes`}</Button>
      </div>
      {next ? (
        <Button
          className="min-w-0 max-w-full justify-self-start"
          variant="ghost"
          onClick={() => open("run_session")}
        >
          <span>{t`Next run`}</span>
          <time className="text-muted-foreground" dateTime={next.date}>
            {next.date}
          </time>
          <span className="truncate">{next.entry.name}</span>
        </Button>
      ) : null}
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          {t`Some updates are unavailable.`}
          <Button
            size="sm"
            variant="secondary"
            disabled={retrying}
            onClick={retry}
          >{t`Retry loading cardio`}</Button>
        </div>
      ) : null}
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4">
        <ToggleGroup
          aria-label={t`Cardio summary`}
          spacing={1}
          className="grid w-56 grid-cols-2"
          value={[String(range)]}
          onValueChange={([value]) => {
            if (value) setRange(value === "7" ? 7 : 28);
          }}
        >
          <ToggleGroupItem value="7">{t`7 days`}</ToggleGroupItem>
          <ToggleGroupItem value="28">{t`28 days`}</ToggleGroupItem>
        </ToggleGroup>
        {loading && !failed ? <Spinner aria-label={t`Loading cardio…`} /> : null}
        {period && (period.minutes > 0 || period.sessions || period.incomplete) ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {measures.map(({ name, value }) =>
                value === null ? null : (
                  <div key={name}>
                    <dt className="text-body-sm text-muted-foreground">{name}</dt>
                    <dd className="text-heading2 tabular-nums">{value}</dd>
                  </div>
                ),
              )}
            </dl>
            {period.minutes > 0 ? (
              <CoachProgressChart
                metric={range === 7 ? "cardio" : "cardioWeek"}
                points={period.points}
              />
            ) : null}
            {period.incomplete ? <p>{t`Some activities could not be read.`}</p> : null}
          </>
        ) : period && period.sessions === 0 && !failed && !loading ? (
          <p className="text-muted-foreground">{t`No cardio in the last ${range} days`}</p>
        ) : null}
      </section>
      <section className="grid gap-2">
        <SectionHeading>{t`Training tools`}</SectionHeading>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => create("stopwatch")}
          >{t`Create activity`}</Button>
          <Button
            variant="secondary"
            onClick={() => create("intervals")}
          >{t`Build run intervals`}</Button>
        </div>
        <p className="text-body-sm text-muted-foreground">{t`Record GPS runs in the Taskilo mobile app.`}</p>
      </section>
    </>
  );
}
export function CoachCardioSetups({
  data,
  setupCursor,
  setSetupCursor,
  setActivity,
  editRecord,
}: {
  data?: RpcOutput<"coach/entries">;
  setupCursor?: string;
  setSetupCursor: (cursor?: string) => void;
  setActivity: (activity: { id: string; entry: CoachCustomExercise }) => void;
  editRecord: (record: CoachEntry) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {setupCursor ||
      data?.cursor ||
      data?.entries.some(
        ({ entry }) => entry.kind === "exercise" && entry.category === "cardio",
      ) ? (
        <section className="grid gap-2">
          <SectionHeading>{t`Saved setups`}</SectionHeading>
          {data?.entries.map((record) => {
            const { entry } = record;
            if (entry.kind !== "exercise" || entry.category !== "cardio") return null;
            return (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                key={record.id}
              >
                <span className="text-label font-medium">{entry.name}</span>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActivity({ id: record.id, entry })}
                  >{t`Start activity`}</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => editRecord(record)}
                  >{t`Edit`}</Button>
                </div>
              </div>
            );
          })}
          {setupCursor || data?.cursor ? (
            <div className="flex gap-2">
              {setupCursor ? (
                <Button variant="ghost" size="sm" onClick={() => setSetupCursor(undefined)}>
                  {t`Latest setups`}
                </Button>
              ) : null}
              {data?.cursor ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSetupCursor(data?.cursor ?? undefined)}
                >
                  {t`Older setups`}
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
