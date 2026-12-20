import { useLingui } from "@lingui/react/macro";
import type { CoachRunRecord } from "@rakazo/contracts";
import { coachDate, coachRunSchedule } from "@rakazo/core";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView } from "react-native";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeSegmentedControl } from "../../native/native-segmented-control";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachNativeRunComplete } from "./coach-native-run-complete";
import { CoachNativeRunDetail } from "./coach-native-run-detail";
import { CoachNativeRunForm, useRunTargets } from "./coach-native-run-form";

type View =
  | { kind: "list" }
  | { kind: "plan" }
  | { kind: "run"; id: string; step?: "edit" | "complete" };

/**
 * Planned runs and what became of them. `date` is the day a new run is planned for;
 * `onStartRun` records a planned run on this phone.
 */
export function CoachNativeRunSchedule({
  botId,
  date,
  onStartRun,
  onNested,
}: {
  botId: string;
  date: string;
  onStartRun?: (run: CoachRunRecord) => void;
  /** Called with a way back to the list while an inner view shows, and with nothing at the list. */
  onNested?: (back: (() => void) | undefined) => void;
}) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [tab, setTab] = useState<"planned" | "history">("planned");
  const runs = useScreenQuery(rpcQuery("coach/training/runs", { botId }));
  const list = () => setView({ kind: "list" });
  const nested = useRef(onNested);
  nested.current = onNested;
  useEffect(() => {
    nested.current?.(view.kind === "list" ? undefined : () => setView({ kind: "list" }));
  }, [view]);
  const open = view.kind === "run" ? runs.data?.runs.find(({ id }) => id === view.id) : undefined;
  if (view.kind === "plan") return <CoachNativeRunForm botId={botId} date={date} onDone={list} />;
  if (open && view.kind === "run") {
    const back = () => setView({ kind: "run", id: open.id });
    if (view.step === "edit")
      return <CoachNativeRunForm botId={botId} run={open} date={open.date} onDone={back} />;
    if (view.step === "complete")
      return <CoachNativeRunComplete botId={botId} run={open} onDone={back} />;
    return (
      <CoachNativeRunDetail
        botId={botId}
        run={open}
        onEdit={() => setView({ ...view, step: "edit" })}
        onComplete={() => setView({ ...view, step: "complete" })}
        onStartRun={onStartRun && (() => onStartRun(open))}
        onClose={list}
      />
    );
  }
  return (
    <RunList
      runs={runs.data?.runs}
      error={runs.error?.message}
      retry={() => void runs.refetch()}
      tab={tab}
      onTab={setTab}
      onPlan={() => setView({ kind: "plan" })}
      onOpen={(id) => setView({ kind: "run", id })}
    />
  );
}

function RunList({
  runs,
  error,
  retry,
  tab,
  onTab,
  onPlan,
  onOpen,
}: {
  runs: CoachRunRecord[] | undefined;
  error: string | undefined;
  retry: () => void;
  tab: "planned" | "history";
  onTab: (tab: "planned" | "history") => void;
  onPlan: () => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useLingui();
  const targets = useRunTargets();
  const schedule = coachRunSchedule(runs ?? [], coachDate());
  useScreenHeader({
    title: t`Runs`,
    action: { label: t`Plan run`, icon: { ios: "plus", android: "add" }, onPress: onPlan },
  });
  const row = (run: CoachRunRecord) => (
    <SettingsRow
      key={run.id}
      title={run.entry.name}
      detail={
        run.entry.status === "completed"
          ? t`Completed`
          : run.entry.status === "skipped"
            ? t`Skipped`
            : targets(run.entry) || undefined
      }
      value={run.date}
      chevron="right"
      onPress={() => onOpen(run.id)}
    />
  );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <NativeSegmentedControl
        accessibilityLabel={t`Runs to show`}
        value={tab}
        onChange={onTab}
        options={[
          { value: "planned", label: t`Planned` },
          { value: "history", label: t`History` },
        ]}
      />
      {!runs && !error ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      {error ? (
        <SettingsGroup footer={error}>
          <SettingsRow title={t`Retry loading runs`} onPress={retry} />
        </SettingsGroup>
      ) : null}
      {runs && (!error || runs.length > 0) && tab === "planned" ? (
        <>
          <SettingsGroup>
            {schedule.upcoming.length ? (
              schedule.upcoming.map(row)
            ) : (
              <SettingsRow title={t`Plan run`} prominent onPress={onPlan} />
            )}
          </SettingsGroup>
          {schedule.missed.length ? (
            <SettingsGroup label={t`Missed`}>{schedule.missed.map(row)}</SettingsGroup>
          ) : null}
        </>
      ) : null}
      {runs && tab === "history" ? (
        <SettingsGroup>
          {schedule.history.length ? (
            schedule.history.map(row)
          ) : (
            <SettingsRow title={t`No completed or skipped runs`} />
          )}
        </SettingsGroup>
      ) : null}
    </ScrollView>
  );
}
