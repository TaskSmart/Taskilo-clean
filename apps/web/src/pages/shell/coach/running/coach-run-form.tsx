import { useLingui } from "@lingui/react/macro";
import type { CoachRunPlan, CoachRunRecord, CoachRunSessionEntry } from "@rakazo/contracts";
import { coachIntervalSets, coachMatchingIntervalSet } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, OptionSelect, Switch } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { newClientId } from "../../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachNumberField, CoachTextField } from "../coach-fields";
import { useCoachUnits } from "../coach-units";

const NO_ROUTE = "none";
const CUSTOM_INTERVALS = "custom";

type Intervals = NonNullable<CoachRunPlan["intervals"]>;

/** A run's targets in one line: time, distance and intervals, each only when set. */
export function CoachRunTargets({ run }: { run: CoachRunPlan }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const parts = [
    run.minutes ? t`${run.minutes} min` : null,
    run.kilometers ? shown.distance(run.kilometers) : null,
    run.intervals
      ? t`${run.intervals.rounds} × ${run.intervals.workSeconds}s, ${run.intervals.restSeconds}s recovery`
      : null,
  ].filter(Boolean);
  return parts.length ? (
    <span className="flex flex-wrap gap-x-3 tabular-nums">
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </span>
  ) : null;
}

function emptyPlan(routeId?: string): CoachRunPlan {
  return { name: "", minutes: null, kilometers: null, intervals: null, routeId, notes: "" };
}

function planOf({
  kind: _kind,
  status: _status,
  cardioId: _cardio,
  ...plan
}: CoachRunSessionEntry) {
  return plan;
}

/** Plans a run, or changes a planned one. Nothing is saved until the person presses save. */
export function CoachRunForm({
  botId,
  run,
  date: initialDate,
  routeId,
  onDone,
}: {
  botId: string;
  /** The planned run to change; a new run is planned without one. */
  run?: CoachRunRecord;
  date: string;
  /** The saved route a new run starts on. */
  routeId?: string;
  onDone: (run: CoachRunRecord) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const routeField = useId();
  const intervalField = useId();
  const intervalSetField = useId();
  const [id] = useState(() => run?.id ?? newClientId());
  const [date, setDate] = useState(run?.date ?? initialDate);
  const [plan, setPlan] = useState<CoachRunPlan>(() =>
    run ? planOf(run.entry) : emptyPlan(routeId),
  );
  const routes = useQuery(queries.coach.training.routes.queryOptions({ input: { botId } }));
  const exercises = useQuery(
    queries.coach.entries.queryOptions({ input: { botId, kind: "exercise" } }),
  );
  const intervalSets = coachIntervalSets(exercises.data?.entries ?? []);
  const matchingSet = plan.intervals && coachMatchingIntervalSet(intervalSets, plan.intervals);
  const keepIntervals = useSave({
    save: (intervals: Intervals, rpc) =>
      rpc.coach.save({
        botId,
        id: newClientId(),
        date,
        expectedRevision: 0,
        entry: {
          kind: "exercise",
          name:
            plan.name.trim() ||
            t`${intervals.rounds} × ${intervals.workSeconds}s, ${intervals.restSeconds}s recovery`,
          category: "cardio",
          equipment: "",
          instructions: "",
          cardioTarget: intervals,
        },
      }),
    stale: [queries.coach.entries.key()],
  });
  const save = useSave({
    save: (input: CoachRunPlan, rpc) =>
      rpc.coach.training.planRun({
        botId,
        id,
        date,
        expectedRevision: run?.revision ?? 0,
        run: input,
      }),
    stale: [queries.coach.training.runs.key({ input: { botId } })],
    onSaved: onDone,
    closesScreen: true,
  });
  const change = (patch: Partial<CoachRunPlan>) => setPlan((now) => ({ ...now, ...patch }));
  const options = routes.data?.routes ?? [];
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.run({ ...plan, name: plan.name.trim() });
      }}
    >
      <FieldGroup>
        <CoachTextField
          label={t`Name`}
          value={plan.name}
          maxLength={120}
          onChange={(name) => change({ name })}
        />
        <CoachTextField label={t`Date`} type="date" value={date} onChange={setDate} />
        <div className="grid gap-3 sm:grid-cols-2">
          <CoachNumberField
            label={t`Time (minutes)`}
            value={plan.minutes}
            step={1}
            onChange={(minutes) => change({ minutes: minutes && Math.round(minutes) })}
          />
          <CoachNumberField
            label={t`Distance (${shown.distanceUnit})`}
            value={plan.kilometers === null ? null : shown.distanceField(plan.kilometers)}
            onChange={(distance) => change({ kilometers: shown.storeDistance(distance || null) })}
          />
        </div>
        <Field orientation="horizontal">
          <FieldLabel htmlFor={intervalField}>{t`Intervals`}</FieldLabel>
          <Switch
            id={intervalField}
            checked={plan.intervals !== null}
            onCheckedChange={(on) =>
              change({
                intervals: on
                  ? { mode: "intervals", workSeconds: 60, restSeconds: 60, rounds: 6 }
                  : null,
              })
            }
          />
        </Field>
        {plan.intervals && intervalSets.length ? (
          <Field>
            <FieldLabel htmlFor={intervalSetField}>{t`Interval set`}</FieldLabel>
            <OptionSelect
              id={intervalSetField}
              value={matchingSet?.id ?? CUSTOM_INTERVALS}
              options={[
                { label: t`Custom`, value: CUSTOM_INTERVALS },
                ...intervalSets.map((set) => ({ label: set.name, value: set.id })),
              ]}
              onValueChange={(value) => {
                const chosen = intervalSets.find((set) => set.id === value);
                if (chosen) change({ intervals: { ...chosen.intervals } });
              }}
            />
          </Field>
        ) : null}
        {plan.intervals ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <CoachNumberField
              label={t`Work (seconds)`}
              value={plan.intervals.workSeconds}
              step={1}
              onChange={(workSeconds) =>
                plan.intervals &&
                change({ intervals: { ...plan.intervals, workSeconds: workSeconds ?? 0 } })
              }
            />
            <CoachNumberField
              label={t`Recovery (seconds)`}
              value={plan.intervals.restSeconds}
              step={1}
              onChange={(restSeconds) =>
                plan.intervals &&
                change({ intervals: { ...plan.intervals, restSeconds: restSeconds ?? 0 } })
              }
            />
            <CoachNumberField
              label={t`Rounds`}
              value={plan.intervals.rounds}
              step={1}
              onChange={(rounds) =>
                plan.intervals && change({ intervals: { ...plan.intervals, rounds: rounds ?? 0 } })
              }
            />
          </div>
        ) : null}
        {plan.intervals && exercises.data && !matchingSet ? (
          <div className="grid gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="justify-self-start"
              disabled={keepIntervals.pending}
              onClick={() => plan.intervals && keepIntervals.run(plan.intervals)}
            >{t`Save as interval set`}</Button>
            {keepIntervals.error ? (
              <Notice tone="error">{keepIntervals.error.message}</Notice>
            ) : null}
          </div>
        ) : null}
        {options.length || plan.routeId ? (
          <Field>
            <FieldLabel htmlFor={routeField}>{t`Route`}</FieldLabel>
            <OptionSelect
              id={routeField}
              value={plan.routeId ?? NO_ROUTE}
              options={[
                { label: t`No route`, value: NO_ROUTE },
                ...options.map((route) => ({ label: route.name, value: route.id })),
              ]}
              onValueChange={(value) => change({ routeId: value === NO_ROUTE ? undefined : value })}
            />
          </Field>
        ) : null}
        <CoachTextField
          label={t`Notes`}
          value={plan.notes}
          multiline
          maxLength={2000}
          onChange={(notes) => change({ notes })}
        />
      </FieldGroup>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
      <div>
        <Button type="submit" disabled={save.pending || !plan.name.trim() || !date}>
          {run ? t`Save run` : t`Plan run`}
        </Button>
      </div>
    </form>
  );
}
