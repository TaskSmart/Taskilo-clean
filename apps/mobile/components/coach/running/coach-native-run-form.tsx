import { useLingui } from "@lingui/react/macro";
import type { CoachRunPlan, CoachRunRecord } from "@rakazo/contracts";
import { coachIntervalSets, coachMatchingIntervalSet, newClientId } from "@rakazo/core";
import { useState } from "react";
import { ScrollView } from "react-native";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { useCoachUnits } from "../../../lib/coach/units";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { CoachDateRow, CoachField, CoachNumber } from "../coach-native-fields";

const NO_ROUTE = "none";
const CUSTOM_INTERVALS = "custom";

/** A run's targets in one line: time, distance and intervals, each only when set. */
export function useRunTargets() {
  const { t } = useLingui();
  const shown = useCoachUnits();
  return (run: CoachRunPlan) =>
    [
      run.minutes ? t`${run.minutes} min` : null,
      run.kilometers ? shown.distance(run.kilometers) : null,
      run.intervals
        ? t`${run.intervals.rounds} × ${run.intervals.workSeconds}s, ${run.intervals.restSeconds}s recovery`
        : null,
    ]
      .filter(Boolean)
      .join("\n");
}

/** Plans a run, or changes a planned one. Nothing is saved until the header Save is pressed. */
export function CoachNativeRunForm({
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
  onDone: () => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [id] = useState(() => run?.id ?? newClientId());
  const [date, setDate] = useState(run?.date ?? initialDate);
  const [plan, setPlan] = useState<CoachRunPlan>(() => {
    if (!run)
      return { name: "", minutes: null, kilometers: null, intervals: null, routeId, notes: "" };
    const { kind: _kind, status: _status, cardioId: _cardio, ...saved } = run.entry;
    return saved;
  });
  const routes = useScreenQuery(rpcQuery("coach/training/routes", { botId }));
  const exercises = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "exercise" }));
  const intervalSets = coachIntervalSets(exercises.data?.entries ?? []);
  const matchingSet = plan.intervals && coachMatchingIntervalSet(intervalSets, plan.intervals);
  const keepIntervals = useSave({
    save: (kept: NonNullable<CoachRunPlan["intervals"]>, send) =>
      send("coach/save", {
        botId,
        id: newClientId(),
        date,
        expectedRevision: 0,
        entry: {
          kind: "exercise",
          name:
            plan.name.trim() ||
            t`${kept.rounds} × ${kept.workSeconds}s, ${kept.restSeconds}s recovery`,
          category: "cardio",
          equipment: "",
          instructions: "",
          cardioTarget: kept,
        },
      }),
    onSaved: refreshCoachReads,
  });
  const save = useSave({
    save: (input: CoachRunPlan, send) =>
      send("coach/training/planRun", {
        botId,
        id,
        date,
        expectedRevision: run?.revision ?? 0,
        run: input,
      }),
    onSaved: () => {
      refreshCoachReads();
      onDone();
    },
    closesScreen: true,
  });
  const change = (patch: Partial<CoachRunPlan>) => setPlan((now) => ({ ...now, ...patch }));
  const intervals = plan.intervals;
  const options = routes.data?.routes ?? [];
  useScreenHeader({
    title: run ? t`Edit run` : t`Plan run`,
    action: {
      label: t`Save`,
      busy: save.pending,
      disabled: !plan.name.trim(),
      onPress: () => save.run({ ...plan, name: plan.name.trim() }),
    },
  });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <CoachField
        label={t`Name`}
        value={plan.name}
        maxLength={120}
        editable={!save.pending}
        onChangeText={(name) => change({ name })}
      />
      <SettingsGroup footer={save.error?.message}>
        <CoachDateRow label={t`Date`} value={date} disabled={save.pending} onChange={setDate} />
        {options.length || plan.routeId ? (
          <MenuPicker
            label={t`Route`}
            value={plan.routeId ?? NO_ROUTE}
            disabled={save.pending}
            choices={[
              { key: NO_ROUTE, label: t`No route` },
              ...options.map((route) => ({ key: route.id, label: route.name })),
            ]}
            onChange={(key) => change({ routeId: key === NO_ROUTE ? undefined : key })}
          />
        ) : null}
      </SettingsGroup>
      <CoachNumber
        label={t`Time (minutes)`}
        value={plan.minutes}
        onChange={(minutes) => change({ minutes: minutes ? Math.round(minutes) : null })}
      />
      <CoachNumber
        label={t`Distance (${shown.distanceUnit})`}
        value={plan.kilometers === null ? null : shown.distanceField(plan.kilometers)}
        onChange={(distance) => change({ kilometers: shown.storeDistance(distance || null) })}
      />
      <SettingsGroup footer={keepIntervals.error?.message}>
        <SettingsSwitch
          label={t`Intervals`}
          value={intervals !== null}
          disabled={save.pending}
          onChange={(on) =>
            change({
              intervals: on
                ? { mode: "intervals", workSeconds: 60, restSeconds: 60, rounds: 6 }
                : null,
            })
          }
        />
        {intervals && intervalSets.length ? (
          <MenuPicker
            label={t`Interval set`}
            value={matchingSet?.id ?? CUSTOM_INTERVALS}
            disabled={save.pending}
            choices={[
              { key: CUSTOM_INTERVALS, label: t`Custom` },
              ...intervalSets.map((set) => ({ key: set.id, label: set.name })),
            ]}
            onChange={(key) => {
              const chosen = intervalSets.find((set) => set.id === key);
              if (chosen) change({ intervals: { ...chosen.intervals } });
            }}
          />
        ) : null}
        {intervals && exercises.data && !matchingSet ? (
          <SettingsRow
            title={t`Save as interval set`}
            disabled={keepIntervals.pending}
            onPress={() => keepIntervals.run(intervals)}
          />
        ) : null}
      </SettingsGroup>
      {intervals ? (
        <>
          <CoachNumber
            label={t`Work (seconds)`}
            value={intervals.workSeconds}
            onChange={(workSeconds) =>
              change({ intervals: { ...intervals, workSeconds: Math.round(workSeconds ?? 0) } })
            }
          />
          <CoachNumber
            label={t`Recovery (seconds)`}
            value={intervals.restSeconds}
            onChange={(restSeconds) =>
              change({ intervals: { ...intervals, restSeconds: Math.round(restSeconds ?? 0) } })
            }
          />
          <CoachNumber
            label={t`Rounds`}
            value={intervals.rounds}
            onChange={(rounds) =>
              change({ intervals: { ...intervals, rounds: Math.round(rounds ?? 0) } })
            }
          />
        </>
      ) : null}
      <CoachField
        label={t`Notes`}
        value={plan.notes}
        multiline
        maxLength={2000}
        editable={!save.pending}
        onChangeText={(notes) => change({ notes })}
      />
    </ScrollView>
  );
}
