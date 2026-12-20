import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, RpcOutput } from "@rakazo/contracts";
import type { CoachCustomExercise } from "@rakazo/core";
import { coachCardioPeriod, coachRunSchedule } from "@rakazo/core";
import { coachDurationText } from "@rakazo/i18n/coach-units";
import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { useCoachUnits } from "../../../lib/coach/units";
import { NativeActionButton } from "../../native/native-action-button";
import { NativeSegmentedControl } from "../../native/native-segmented-control";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { NativeCoachProgressChart } from "../coach-native-progress-chart";

export function NativeCardio({
  record,
  log,
  schedule,
  routes,
  create,
  range,
  setRange,
  progress,
  runs,
  date,
  failed,
  retrying,
  retry,
  loading,
}: {
  record?: () => void;
  log: () => void;
  schedule: () => void;
  routes: () => void;
  create: (mode: "stopwatch" | "intervals") => void;
  range: 7 | 28;
  setRange: (days: 7 | 28) => void;
  progress?: RpcOutput<"coach/progress">;
  runs?: RpcOutput<"coach/training/runs">;
  date: string;
  failed: boolean;
  retrying: boolean;
  retry: () => void;
  loading: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const period = progress && coachCardioPeriod(progress.days);
  const next = coachRunSchedule(runs?.runs ?? [], date).upcoming[0];
  const showStats = period && (period.minutes > 0 || period.sessions || period.incomplete);
  return (
    <>
      <NativeActionButton
        label={record ? t`Record a run or walk` : t`Log cardio`}
        tone="brand"
        onPress={record ?? log}
      />
      {failed ? (
        <SettingsGroup>
          <SettingsRow
            title={retrying ? t`Refreshing cardio…` : t`Retry loading cardio`}
            detail={t`Some updates are unavailable.`}
            disabled={retrying}
            onPress={retry}
          />
        </SettingsGroup>
      ) : null}
      <SettingsGroup>
        {record ? <SettingsRow title={t`Log cardio`} chevron="right" onPress={log} /> : null}
        <SettingsRow
          title={t`Scheduled runs`}
          detail={next?.entry.name}
          value={next?.date}
          chevron="right"
          onPress={schedule}
        />
        <SettingsRow title={t`Saved routes`} chevron="right" onPress={routes} />
      </SettingsGroup>
      <SettingsGroup label={t`Training tools`}>
        <SettingsRow
          title={t`Create activity`}
          chevron="right"
          onPress={() => create("stopwatch")}
        />
        <SettingsRow
          title={t`Build run intervals`}
          chevron="right"
          onPress={() => create("intervals")}
        />
      </SettingsGroup>
      <NativeSegmentedControl
        accessibilityLabel={t`Cardio summary`}
        value={String(range)}
        options={[
          { value: "7", label: t`7 days` },
          { value: "28", label: t`28 days` },
        ]}
        onChange={(value) => setRange(value === "7" ? 7 : 28)}
      />
      {loading && !failed ? <ActivityIndicator accessibilityLabel={t`Loading cardio…`} /> : null}
      {showStats && period ? (
        <>
          <SettingsGroup
            footer={period.incomplete ? t`Some activities could not be read.` : undefined}
          >
            <SettingsRow title={t`Active time`} value={coachDurationText(period.minutes)} />
            {period.sessions !== null ? (
              <SettingsRow title={t`Sessions`} value={String(period.sessions)} />
            ) : null}
            {period.kilometers !== null ? (
              <SettingsRow title={t`Recorded distance`} value={shown.distance(period.kilometers)} />
            ) : null}
            {period.longestKm !== null && (period.sessions ?? 0) > 1 ? (
              <SettingsRow
                title={t`Longest session by distance`}
                value={shown.distance(period.longestKm)}
              />
            ) : null}
          </SettingsGroup>
          {period.minutes > 0 ? (
            <NativeCoachProgressChart
              points={period.points}
              metric={range === 7 ? "cardio" : "cardioWeek"}
            />
          ) : null}
        </>
      ) : period && period.sessions === 0 && !failed && !loading ? (
        <SettingsGroup>
          <SettingsRow title={t`No cardio in the last ${range} days`} />
        </SettingsGroup>
      ) : null}
    </>
  );
}

export function NativeCardioSetups({
  data,
  setupCursor,
  setSetupCursor,
  setActivity,
  setEdit,
}: {
  data?: RpcOutput<"coach/entries">;
  setupCursor?: string;
  setSetupCursor: (cursor?: string) => void;
  setActivity: (setup: { id: string; entry: CoachCustomExercise }) => void;
  setEdit: (record: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const items =
    data?.entries.flatMap((record) =>
      record.entry.kind === "exercise" && record.entry.category === "cardio"
        ? [{ record, entry: record.entry }]
        : [],
    ) ?? [];
  if (!setupCursor && !data?.cursor && !items.length) return null;
  return (
    <SettingsGroup label={t`Saved setups`}>
      {items.map(({ record, entry }) => (
        <SettingsRow
          key={record.id}
          title={entry.name}
          value={editing ? t`Edit` : t`Start`}
          onPress={() => (editing ? setEdit(record) : setActivity({ id: record.id, entry }))}
        />
      ))}
      {items.length ? (
        <SettingsRow
          title={editing ? t`Done editing` : t`Edit activities`}
          onPress={() => setEditing(!editing)}
        />
      ) : null}
      {setupCursor ? (
        <SettingsRow title={t`Latest setups`} onPress={() => setSetupCursor(undefined)} />
      ) : null}
      {data?.cursor ? (
        <SettingsRow
          title={t`Older setups`}
          onPress={() => setSetupCursor(data.cursor ?? undefined)}
        />
      ) : null}
    </SettingsGroup>
  );
}
