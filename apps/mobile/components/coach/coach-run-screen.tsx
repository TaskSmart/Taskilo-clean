import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { CoachPayload, CoachRunRecord } from "@rakazo/contracts";
import {
  COACH_RUN_EXERCISE_ID,
  coachActivityProgress,
  coachCompletedIntervals,
  coachRouteKilometers,
  shownDistance,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useFocusEffect } from "expo-router";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, ScrollView } from "react-native";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import { currentSessionGeneration, subscribeSessionGeneration } from "../../lib/api/session";
import type { RunIntervals } from "../../lib/coach/run-draft";
import {
  changeCoachRun,
  coachRunActiveMs,
  currentCoachRun,
  openCoachRun,
  subscribeCoachRun,
} from "../../lib/coach/run-draft";
import { currentRunKph, runDuration as duration } from "../../lib/coach/run-metrics";
import { showRunScreen } from "../../lib/coach/run-visibility";
import { useCoachUnits } from "../../lib/coach/units";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { NativeActionButton } from "../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { NativeCardioEnergy } from "./cardio-energy";
import { CoachField } from "./coach-native-fields";
import { CoachRoutePreview } from "./coach-route-preview";
import { useRunTargets } from "./running/coach-native-run-form";

export default function CoachRunScreen({
  botId,
  planned,
  existingOnly,
  onDone,
}: {
  botId: string;
  /** The planned run to record; saving the recording completes it. */
  planned?: CoachRunRecord;
  existingOnly?: boolean;
  onDone: () => void;
}) {
  const { t } = useLingui();
  useFocusEffect(showRunScreen);
  const shown = useCoachUnits();
  const targets = useRunTargets();
  const [scope, setScope] = useState<{ owner: string; generation: number }>();
  const [issue, setIssue] = useState<string>();
  const [showPlans, setShowPlans] = useState(false);
  const [walk, setWalk] = useState(false);
  const [reviewEnergy, setReviewEnergy] = useState<{
    id: string;
    value: Extract<CoachPayload, { kind: "cardio" }>["energy"];
  }>();
  const [plan, setPlan] = useState<RunIntervals | undefined>(() =>
    planned?.entry.intervals
      ? { id: COACH_RUN_EXERCISE_ID, name: planned.entry.name, target: planned.entry.intervals }
      : undefined,
  );
  const [cursor, setCursor] = useState<string>();
  const [rename, setRename] = useState<{ id: string; name: string }>();
  const foreground = useAppForeground();
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const local = useSyncExternalStore(subscribeCoachRun, currentCoachRun);
  const loaded = scope?.generation === generation;
  const draft = loaded && local?.owner === scope?.owner && local?.botId === botId ? local : null;
  const setups = useScreenQuery(rpcQuery("coach/entries", { botId, cursor, kind: "exercise" }), {
    enabled: loaded && !draft && !planned && !existingOnly,
  });
  const plannedRunId = draft ? draft.plannedRunId : planned?.id;
  const runs = useScreenQuery(rpcQuery("coach/training/runs", { botId }), {
    enabled: Boolean(plannedRunId),
  });
  const plannedRun =
    runs.data?.runs.find(({ id }) => id === plannedRunId) ??
    (planned?.id === plannedRunId ? planned : undefined);
  const guide = useScreenQuery(
    rpcQuery("coach/training/route", { botId, id: plannedRun?.entry.routeId ?? "" }),
    { enabled: Boolean(plannedRun?.entry.routeId) && !draft },
  );
  const intervalPlans =
    setups.data?.entries.flatMap(({ id, entry }) =>
      entry.kind === "exercise" &&
      entry.category === "cardio" &&
      entry.cardioTarget?.mode === "intervals"
        ? [{ id, name: entry.name, target: entry.cardioTarget }]
        : [],
    ) ?? [];
  const walking = draft ? !!draft.walking : !planned && walk;
  const energy = reviewEnergy && reviewEnergy.id === draft?.id ? reviewEnergy.value : undefined;
  const hasPlans =
    !walking && !planned && Boolean(plan || cursor || setups.data?.cursor || intervalPlans.length);
  const now = useNow(draft?.activeSince ? 1000 : null);
  const elapsed = draft ? coachRunActiveMs(draft, now) : 0;
  const minutes = Math.max(0.01, Math.round(elapsed / 600) / 100);
  const points = draft?.points;
  const km = useMemo(() => (points ? coachRouteKilometers(points) : 0), [points]);
  const kph = points ? currentRunKph(points, draft?.activeSince ?? null, now) : 0;
  const speedValue = shownDistance(kph, shown.units).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
  const speed = points?.length
    ? shown.units === "imperial"
      ? t`${speedValue} mph`
      : t`${speedValue} km/h`
    : "—";
  const seconds = Math.floor(elapsed / 1000);
  const pace =
    km > 0
      ? t`${duration(Math.round(seconds / shownDistance(km, shown.units)))} /${shown.distanceUnit}`
      : "—";
  const progress = draft?.intervals && coachActivityProgress(draft.intervals.target, seconds);
  const runName =
    rename && rename.id === draft?.id
      ? rename.name
      : (draft?.intervals?.name ?? plannedRun?.entry.name ?? (walking ? t`Walk` : t`Run`));

  useScreenHeader({
    title: walking
      ? draft?.finished
        ? t`Review walk`
        : t`Record a walk`
      : draft?.finished
        ? t`Review run`
        : t`Record a run`,
    action: { label: t`Cardio`, onPress: onDone },
  });

  useEffect(() => {
    if (!foreground) return;
    let current = true;
    void openCoachRun().then(
      (owner) => {
        if (current) setScope({ owner, generation });
      },
      () => {
        if (current) setIssue(t`Could not open the recording on this device.`);
      },
    );
    return () => {
      current = false;
    };
  }, [foreground, generation, t]);

  const save = useSave({
    save: async (operation: Parameters<typeof changeCoachRun>[1] | "save", send) => {
      if (operation !== "save") {
        await changeCoachRun(botId, operation, walking ? undefined : plan, planned?.id, walking);
        return undefined;
      }
      if (!draft?.finished || !draft.activeMs)
        throw new Error(t`Record an activity before saving.`);
      const hasRoute = draft.points.length > 0;
      const cardio = await send("coach/save", {
        botId,
        id: draft.id,
        date: draft.date,
        expectedRevision: 0,
        entry: {
          kind: "cardio",
          name: runName.trim(),
          exerciseId: walking ? "walk" : (draft.intervals?.id ?? COACH_RUN_EXERCISE_ID),
          minutes,
          energy,
          kilometers: hasRoute ? km : null,
          ...(hasRoute ? { route: { points: draft.points } } : {}),
          intervals: coachCompletedIntervals(draft.intervals?.target, seconds),
          notes: "",
        },
      });
      if (plannedRun?.entry.status === "planned")
        await send("coach/training/completeRun", {
          botId,
          id: plannedRun.id,
          expectedRevision: plannedRun.revision,
          done: { cardioId: draft.id },
        });
      return cardio;
    },
    onSaved: (record) => {
      if (!record) return;
      void bestEffort("clear saved Coach run from device", changeCoachRun(botId, "discard"));
      refreshCoachReads();
      onDone();
    },
  });

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {!loaded && !issue ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      {!loaded && issue ? (
        <SettingsGroup footer={issue}>
          <SettingsRow title={t`Back to cardio`} onPress={onDone} />
        </SettingsGroup>
      ) : null}
      {loaded && !draft && existingOnly ? (
        <SettingsGroup>
          <SettingsRow title={t`Back to cardio`} onPress={onDone} />
        </SettingsGroup>
      ) : null}
      {loaded && !draft && !existingOnly ? (
        <>
          {plannedRun ? (
            <SettingsGroup>
              <SettingsRow
                title={plannedRun.entry.name}
                detail={targets(plannedRun.entry) || undefined}
              />
              {guide.data ? <SettingsRow title={t`Route`} value={guide.data.entry.name} /> : null}
            </SettingsGroup>
          ) : null}
          {guide.data ? <CoachRoutePreview points={guide.data.entry.route.points} /> : null}
          <SettingsGroup
            footer={
              save.error?.message ?? issue ?? t`Your route stays on this phone until you save it.`
            }
          >
            {!planned && !save.pending ? (
              <MenuPicker
                label={t`Activity`}
                choices={[
                  { key: "run", label: t`Run` },
                  { key: "walk", label: t`Walk` },
                ]}
                value={walking ? "walk" : "run"}
                onChange={(choice) => {
                  setWalk(choice === "walk");
                  setShowPlans(false);
                }}
              />
            ) : null}
            {hasPlans ? (
              <SettingsRow
                title={t`Run intervals`}
                value={plan?.name ?? t`None`}
                accessibilityState={{ expanded: showPlans }}
                chevron={showPlans ? "down" : "right"}
                disabled={save.pending}
                onPress={() => setShowPlans(!showPlans)}
              />
            ) : null}
          </SettingsGroup>
          {setups.error && !planned ? (
            <SettingsGroup>
              <SettingsRow
                title={t`Retry loading intervals`}
                onPress={() => void setups.refetch()}
              />
            </SettingsGroup>
          ) : null}
          {guide.error && plannedRun?.entry.routeId ? (
            <SettingsGroup>
              <SettingsRow title={t`Retry loading route`} onPress={() => void guide.refetch()} />
            </SettingsGroup>
          ) : null}
          {showPlans && hasPlans ? (
            <SettingsGroup>
              <SettingsRow
                title={t`No intervals`}
                disabled={save.pending}
                onPress={() => {
                  setPlan(undefined);
                  setShowPlans(false);
                }}
              />
              {intervalPlans.map((setup) => (
                <SettingsRow
                  key={setup.id}
                  title={setup.name}
                  disabled={save.pending}
                  onPress={() => {
                    setPlan(setup);
                    setShowPlans(false);
                  }}
                />
              ))}
              {cursor ? (
                <SettingsRow title={t`Latest setups`} onPress={() => setCursor(undefined)} />
              ) : null}
              {setups.data?.cursor ? (
                <SettingsRow
                  title={t`Older setups`}
                  onPress={() => setCursor(setups.data?.cursor ?? undefined)}
                />
              ) : null}
            </SettingsGroup>
          ) : null}
          <NativeActionButton
            label={t`Start recording`}
            tone="brand"
            busy={save.pending}
            onPress={() => save.run("start")}
          />
        </>
      ) : null}
      {draft ? (
        <>
          <SettingsGroup
            label={draft.finished ? undefined : draft.activeSince ? t`Recording` : t`Paused`}
            footer={
              draft.points.length
                ? undefined
                : draft.activeSince
                  ? t`Waiting for GPS signal…`
                  : draft.finished
                    ? t`No GPS route was recorded.`
                    : undefined
            }
          >
            <SettingsRow title={t`Time`} value={duration(seconds)} />
            <SettingsRow
              title={t`Distance`}
              value={draft.points.length ? shown.distance(km) : t`Unavailable`}
            />
            {!draft.finished && draft.activeSince ? (
              <SettingsRow title={t`Speed`} value={speed} />
            ) : null}
            {km > 0 ? <SettingsRow title={t`Average pace`} value={pace} /> : null}
          </SettingsGroup>
          {draft.intervals && progress && "round" in progress ? (
            <SettingsGroup label={draft.intervals.name}>
              <SettingsRow
                title={
                  progress.finished
                    ? t`Intervals complete`
                    : draft.finished
                      ? t`Round ${progress.round} of ${draft.intervals.target.rounds}`
                      : progress.recovering
                        ? t`Recover`
                        : t`Run`
                }
                value={
                  progress.finished || draft.finished ? undefined : duration(progress.remaining)
                }
                detail={
                  draft.finished || progress.finished
                    ? undefined
                    : t`Round ${progress.round} of ${draft.intervals.target.rounds}`
                }
              />
            </SettingsGroup>
          ) : null}
          <CoachRoutePreview
            key={draft.finished ? "review" : "live"}
            points={draft.points}
            live={
              draft.finished
                ? undefined
                : {
                    time: duration(seconds),
                    distance: points?.length ? shown.distance(km) : "—",
                    speed,
                    pace,
                    active: !!draft.activeSince,
                    pending: save.pending,
                    error: save.error?.message,
                    change: () => save.run(draft.activeSince ? "pause" : "resume"),
                    finish: () => save.run("finish"),
                  }
            }
          />
          {draft.finished ? (
            <CoachField
              label={walking ? t`Walk name` : t`Run name`}
              value={runName}
              maxLength={120}
              editable={!save.pending}
              onChangeText={(name) => setRename({ id: draft.id, name })}
            />
          ) : null}
          {draft.finished && !save.pending ? (
            <NativeCardioEnergy
              key={draft.id}
              walking={walking}
              minutes={minutes}
              kilometers={draft.points.length ? km : null}
              value={energy}
              onChange={(value) => setReviewEnergy({ id: draft.id, value })}
            />
          ) : null}
          {draft.finished && plannedRunId && !plannedRun && runs.error ? (
            <SettingsGroup>
              <SettingsRow
                title={t`Retry loading scheduled run`}
                onPress={() => void runs.refetch()}
              />
            </SettingsGroup>
          ) : null}
          {draft.finished ? (
            <NativeActionButton
              label={walking ? t`Save walk` : t`Save run`}
              tone="brand"
              busy={save.pending && save.input === "save"}
              disabled={
                save.pending ||
                !draft.activeMs ||
                !runName.trim() ||
                Boolean(plannedRunId && !plannedRun && !runs.isSuccess)
              }
              onPress={() => save.run("save")}
            />
          ) : null}
          <SettingsGroup footer={save.error?.message ?? issue}>
            {!draft.finished ? (
              <>
                <SettingsRow
                  title={draft.activeSince ? t`Pause` : t`Resume`}
                  disabled={save.pending}
                  onPress={() => save.run(draft.activeSince ? "pause" : "resume")}
                />
                <SettingsRow
                  title={t`Finish`}
                  disabled={save.pending}
                  onPress={() => save.run("finish")}
                />
              </>
            ) : null}
            {!draft.activeSince ? (
              <SettingsRow
                title={t`Discard recording`}
                destructive
                disabled={save.pending}
                onPress={() =>
                  Alert.alert(walking ? t`Discard this walk?` : t`Discard this run?`, undefined, [
                    { text: walking ? t`Keep walk` : t`Keep run`, style: "cancel" },
                    {
                      text: t`Discard`,
                      style: "destructive",
                      onPress: () => save.run("discard"),
                    },
                  ])
                }
              />
            ) : null}
          </SettingsGroup>
        </>
      ) : null}
    </ScrollView>
  );
}
