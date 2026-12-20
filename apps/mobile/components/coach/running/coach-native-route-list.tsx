import { useLingui } from "@lingui/react/macro";
import type { CoachRouteSummary } from "@rakazo/contracts";
import { coachRouteHistory } from "@rakazo/core";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, View } from "react-native";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { useCoachUnits } from "../../../lib/coach/units";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsInputRow, SettingsRow } from "../../settings/settings-group";
import { CoachRoutePreview } from "../coach-route-preview";
import { CoachNativeRouteSave } from "./coach-native-route-save";
import { CoachNativeRunForm } from "./coach-native-run-form";

type Screen = { kind: "list" } | { kind: "save" } | { kind: "route"; id: string; plan?: boolean };

/** Saved routes: kept from recorded runs, renamed, deleted, and planned runs started on them. */
export function CoachNativeRoutes({
  botId,
  date,
  onNested,
}: {
  botId: string;
  date: string;
  /** Called with a way back to the list while an inner view shows, and with nothing at the list. */
  onNested?: (back: (() => void) | undefined) => void;
}) {
  const [view, setView] = useState<Screen>({ kind: "list" });
  const routes = useScreenQuery(rpcQuery("coach/training/routes", { botId }));
  const list = () => setView({ kind: "list" });
  const nested = useRef(onNested);
  nested.current = onNested;
  useEffect(() => {
    nested.current?.(view.kind === "list" ? undefined : () => setView({ kind: "list" }));
  }, [view]);
  if (view.kind === "save")
    return <RecordedRoutes botId={botId} onSaved={(id) => setView({ kind: "route", id })} />;
  const open =
    view.kind === "route" ? routes.data?.routes.find(({ id }) => id === view.id) : undefined;
  if (open && view.kind === "route")
    return view.plan ? (
      <CoachNativeRunForm botId={botId} date={date} routeId={open.id} onDone={list} />
    ) : (
      <RouteDetail
        botId={botId}
        route={open}
        onPlan={() => setView({ ...view, plan: true })}
        onDeleted={list}
      />
    );
  return (
    <RouteList
      routes={routes.data?.routes}
      error={routes.error?.message}
      retry={() => void routes.refetch()}
      onSave={() => setView({ kind: "save" })}
      onOpen={(id) => setView({ kind: "route", id })}
    />
  );
}

function RouteList({
  routes,
  error,
  retry,
  onSave,
  onOpen,
}: {
  routes: CoachRouteSummary[] | undefined;
  error: string | undefined;
  retry: () => void;
  onSave: () => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  useScreenHeader({
    title: t`Saved routes`,
    action: { label: t`Save a route`, icon: { ios: "plus", android: "add" }, onPress: onSave },
  });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {!routes && !error ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      <SettingsGroup footer={error}>
        {error ? <SettingsRow title={t`Retry loading routes`} onPress={retry} /> : null}
        {!error && routes?.length === 0 ? (
          <SettingsRow title={t`Save a route`} prominent onPress={onSave} />
        ) : null}
        {routes?.map((route) => (
          <SettingsRow
            key={route.id}
            title={route.name}
            value={shown.distance(route.kilometers)}
            chevron="right"
            onPress={() => onOpen(route.id)}
          />
        ))}
      </SettingsGroup>
    </ScrollView>
  );
}

function RouteDetail({
  botId,
  route,
  onPlan,
  onDeleted,
}: {
  botId: string;
  route: CoachRouteSummary;
  onPlan: () => void;
  onDeleted: () => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [name, setName] = useState(route.name);
  const full = useScreenQuery(rpcQuery("coach/training/route", { botId, id: route.id }));
  const runs = useScreenQuery(rpcQuery("coach/training/runs", { botId }));
  const history = coachRouteHistory(runs.data?.runs ?? [], route.id);
  const change = useSave<"rename" | "delete", unknown>({
    save: async (action, send) => {
      const target = { botId, id: route.id, expectedRevision: route.revision };
      return action === "rename"
        ? send("coach/training/renameRoute", { ...target, name: name.trim() })
        : send("coach/remove", target);
    },
    onSaved: (_saved, action) => {
      refreshCoachReads();
      if (action === "delete") onDeleted();
    },
  });
  const renamed = name.trim() && name.trim() !== route.name;
  useScreenHeader({
    title: route.name,
    action: renamed
      ? { label: t`Save`, busy: change.pending, onPress: () => change.run("rename") }
      : null,
  });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <SettingsGroup label={t`Route name`} footer={change.error?.message}>
        <SettingsInputRow
          accessibilityLabel={t`Route name`}
          value={name}
          maxLength={120}
          editable={!change.pending}
          onChangeText={setName}
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow title={t`Distance`} value={shown.distance(route.kilometers)} />
      </SettingsGroup>
      {full.error ? (
        <SettingsGroup>
          <SettingsRow title={t`Retry loading route`} onPress={() => void full.refetch()} />
        </SettingsGroup>
      ) : null}
      {full.data ? <CoachRoutePreview points={full.data.entry.route.points} /> : null}
      <SettingsGroup>
        <SettingsRow title={t`Plan a run here`} prominent onPress={onPlan} />
      </SettingsGroup>
      {history.length ? (
        <SettingsGroup label={t`Runs on this route`}>
          {history.map((run) => (
            <SettingsRow
              key={run.id}
              title={run.entry.name}
              detail={run.entry.status === "skipped" ? t`Skipped` : undefined}
              value={run.date}
            />
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup>
        <SettingsRow
          title={t`Delete route`}
          destructive
          disabled={change.pending}
          onPress={() =>
            Alert.alert(
              t`Delete this route?`,
              t`Runs planned on it keep their plan without the route.`,
              [
                { text: t`Cancel`, style: "cancel" },
                {
                  text: t`Delete route`,
                  style: "destructive",
                  onPress: () => change.run("delete"),
                },
              ],
            )
          }
        />
      </SettingsGroup>
    </ScrollView>
  );
}

/** Recent cardio with a recorded route, each ready to save. */
function RecordedRoutes({ botId, onSaved }: { botId: string; onSaved: (id: string) => void }) {
  const { t } = useLingui();
  const [cursor, setCursor] = useState<string>();
  const cardio = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "cardio", cursor }));
  const recorded = (cardio.data?.entries ?? []).filter(
    ({ entry }) => entry.kind === "cardio" && entry.route,
  );
  useScreenHeader({ title: t`Recorded runs`, action: null });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {cardio.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      {recorded.map((record) => (
        <View key={record.id} style={{ gap: 8 }}>
          <SettingsGroup>
            <SettingsRow
              title={record.entry.kind === "cardio" ? record.entry.name : ""}
              value={record.date}
            />
          </SettingsGroup>
          <CoachNativeRouteSave botId={botId} cardio={record} onSaved={onSaved} />
        </View>
      ))}
      <SettingsGroup footer={cardio.error?.message}>
        {cardio.error ? (
          <SettingsRow title={t`Retry loading cardio`} onPress={() => void cardio.refetch()} />
        ) : null}
        {cardio.isSuccess && !recorded.length ? (
          <SettingsRow title={t`No recorded routes on this page`} />
        ) : null}
        {cursor ? (
          <SettingsRow title={t`Latest cardio`} onPress={() => setCursor(undefined)} />
        ) : null}
        {cardio.data?.cursor ? (
          <SettingsRow
            title={t`Older cardio`}
            onPress={() => setCursor(cardio.data?.cursor ?? undefined)}
          />
        ) : null}
      </SettingsGroup>
    </ScrollView>
  );
}
