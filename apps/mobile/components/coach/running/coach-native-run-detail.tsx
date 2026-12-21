import { useLingui } from "@lingui/react/macro";
import type { CoachRunRecord } from "@rakazo/contracts";
import { useState } from "react";
import { Alert, ScrollView } from "react-native";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { supportsCoachRun } from "../../../lib/coach/run-availability";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachDateRow } from "../coach-native-fields";
import { CoachRoutePreview } from "../coach-route-preview";
import { CoachNativeRouteSave } from "./coach-native-route-save";
import { CoachNativeRunEffort } from "./coach-native-run-effort";
import { useRunTargets } from "./coach-native-run-form";

/** A run read first: its plan, then what can be done with it. */
export function CoachNativeRunDetail({
  botId,
  run,
  onEdit,
  onComplete,
  onStartRun,
  onClose,
}: {
  botId: string;
  run: CoachRunRecord;
  onEdit: () => void;
  onComplete: () => void;
  /** Records the planned run on this phone. Left out where recording is unavailable. */
  onStartRun?: () => void;
  /** After the run is deleted. */
  onClose: () => void;
}) {
  const { t } = useLingui();
  const targets = useRunTargets();
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState(run.date);
  const { entry } = run;
  const planned = entry.status === "planned";
  const route = useScreenQuery(
    rpcQuery("coach/training/route", { botId, id: entry.routeId ?? "" }),
    { enabled: Boolean(entry.routeId) },
  );
  const cardio = useScreenQuery(rpcQuery("coach/entry", { botId, id: entry.cardioId ?? "" }), {
    enabled: Boolean(entry.cardioId),
  });
  const change = useSave<"move" | "skip" | "delete", unknown>({
    save: async (action, send) => {
      const target = { botId, id: run.id, expectedRevision: run.revision };
      if (action === "move") return send("coach/training/moveRun", { ...target, date });
      if (action === "skip") return send("coach/training/skipRun", target);
      return send("coach/remove", target);
    },
    onSaved: (_saved, action) => {
      refreshCoachReads();
      if (action === "delete") onClose();
      else setMoving(false);
    },
  });
  useScreenHeader({
    title: entry.name,
    action: planned ? { label: t`Edit`, prominence: "secondary", onPress: onEdit } : null,
  });
  const plan = targets(entry);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <SettingsGroup footer={entry.notes || undefined}>
        <SettingsRow
          title={
            entry.status === "completed"
              ? t`Completed`
              : entry.status === "skipped"
                ? t`Skipped`
                : t`Date`
          }
          value={run.date}
        />
        {plan ? <SettingsRow title={t`Plan`} value={plan} /> : null}
        {route.data ? <SettingsRow title={t`Route`} value={route.data.entry.name} /> : null}
      </SettingsGroup>
      {route.data ? <CoachRoutePreview points={route.data.entry.route.points} /> : null}
      {planned ? (
        <SettingsGroup footer={change.error?.message}>
          {onStartRun && supportsCoachRun() ? (
            <SettingsRow
              title={t`Start run`}
              prominent
              disabled={change.pending}
              onPress={onStartRun}
            />
          ) : null}
          <SettingsRow
            title={t`Complete run`}
            chevron="right"
            disabled={change.pending}
            onPress={onComplete}
          />
          <SettingsRow
            title={t`Change date`}
            accessibilityState={{ expanded: moving }}
            chevron={moving ? "down" : "right"}
            disabled={change.pending}
            onPress={() => setMoving(!moving)}
          />
          {moving ? (
            <>
              <CoachDateRow
                label={t`New date`}
                value={date}
                disabled={change.pending}
                onChange={setDate}
              />
              <SettingsRow
                title={t`Move run`}
                prominent
                disabled={change.pending || date === run.date}
                onPress={() => change.run("move")}
              />
            </>
          ) : null}
          <SettingsRow
            title={t`Skip run`}
            disabled={change.pending}
            onPress={() =>
              Alert.alert(t`Skip this run?`, undefined, [
                { text: t`Cancel`, style: "cancel" },
                { text: t`Skip run`, onPress: () => change.run("skip") },
              ])
            }
          />
        </SettingsGroup>
      ) : null}
      {entry.status === "completed" && cardio.data?.entry.kind === "cardio" ? (
        <CoachNativeRunEffort botId={botId} cardio={{ ...cardio.data, entry: cardio.data.entry }} />
      ) : null}
      {cardio.data?.entry.kind === "cardio" && cardio.data.entry.route && !entry.routeId ? (
        <CoachNativeRouteSave botId={botId} cardio={cardio.data} />
      ) : null}
      <SettingsGroup footer={planned ? undefined : change.error?.message}>
        <SettingsRow
          title={t`Delete run`}
          destructive
          disabled={change.pending}
          onPress={() =>
            Alert.alert(t`Delete this run?`, undefined, [
              { text: t`Cancel`, style: "cancel" },
              { text: t`Delete run`, style: "destructive", onPress: () => change.run("delete") },
            ])
          }
        />
      </SettingsGroup>
    </ScrollView>
  );
}
