import { useLingui } from "@lingui/react/macro";
import type {
  CoachEntry,
  CoachKind,
  CoachPayload,
  CoachRunRecord,
  RpcInput,
} from "@rakazo/contracts";
import { CoachSummaryBlock } from "@rakazo/contracts";
import type { CoachCustomExercise } from "@rakazo/core";
import {
  coachActivityEntry,
  coachDate,
  coachDaysWithEntries,
  coachEntryTitle,
  coachMealFromPlan,
  coachPlanRecipe,
  coachStepsTotal,
  coachTrainingTotals,
  coachWorkoutBuckets,
  coachWorkoutVolume,
  isCoachEditorKind,
  newClientId,
  newCoachActivityTarget,
  newCoachEntry,
  newCoachPlan,
  resumableCoachWorkout,
  shownWeight,
  startCoachExercise,
  startCoachWorkout,
} from "@rakazo/core";
import { useLocalSearchParams, usePreventRemove } from "expo-router";
import { lazy, Suspense, useState } from "react";
import { ActivityIndicator, ScrollView, Text } from "react-native";
import { NativeCoachActivitySession } from "../../components/coach/coach-native-activity-session";
import { NativeCoachDraftReview } from "../../components/coach/coach-native-draft-review";
import type { NativeCoachDraft } from "../../components/coach/coach-native-editor";
import { NativeCoachEditor } from "../../components/coach/coach-native-editor";
import { NativeExerciseRecords } from "../../components/coach/coach-native-exercise-records";
import { NativeCoachHealth } from "../../components/coach/coach-native-health-settings";
import { NativeCoachMeasurementTrends } from "../../components/coach/coach-native-health-trends";
import { NativeCoachImport } from "../../components/coach/coach-native-import";
import { NativeNutritionLinks } from "../../components/coach/coach-native-nutrition-links";
import { NativeNutritionTotals } from "../../components/coach/coach-native-nutrition-totals";
import { NativePantryRecipes } from "../../components/coach/coach-native-pantry-recipes";
import { NativeCoachPlanBuilder } from "../../components/coach/coach-native-plan-builder";
import { NativeCoachProgressChart } from "../../components/coach/coach-native-progress-chart";
import { NativeCoachRecord } from "../../components/coach/coach-native-record";
import { CoachNativeSaveReport } from "../../components/coach/coach-native-save-report";
import { ExerciseSearch } from "../../components/coach/coach-native-training";
import { useWellnessDetail } from "../../components/coach/coach-native-wellness";
import { NativeCoachReminders } from "../../components/coach/coach-reminders";
import { NativeMenuReview } from "../../components/coach/meals/coach-native-menu-review";
import { NativeTemplates } from "../../components/coach/meals/coach-native-template-list";
import { NativeTrips } from "../../components/coach/meals/coach-native-trip-list";
import { NativeTripRecipes } from "../../components/coach/meals/coach-native-trip-recipes";
import { CoachNativeRoutes } from "../../components/coach/running/coach-native-route-list";
import { CoachNativeRunSchedule } from "../../components/coach/running/coach-native-run-schedule";
import { NativeActivePlan } from "../../components/coach/workouts/coach-native-active-plan";
import { CoachNativeWorkoutTrends } from "../../components/coach/workouts/coach-native-workout-trends";
import { NativeSegmentedControl } from "../../components/native/native-segmented-control";
import { NativeSymbol } from "../../components/native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { refreshCoachReads, useLiveStream } from "../../lib/api/roster-signals";
import { coachCheckInDetail } from "../../lib/coach/health-labels";
import {
  COACH_OWN_LIST_KINDS,
  useCoachAddLabels,
  useCoachKindNames,
} from "../../lib/coach/kind-names";
import { supportsCoachRun } from "../../lib/coach/run-availability";
import { CoachUnitsProvider, useCoachUnits } from "../../lib/coach/units";
import { keptCoachWorkoutQuery } from "../../lib/coach/workout-draft";
import { useMobileTokens } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

const CoachRunScreen = lazy(() => import("../../components/coach/coach-run-screen"));

function CoachOverviewHeader(options: Parameters<typeof useScreenHeader>[0]) {
  useScreenHeader(options);
  return null;
}

export default function CoachRoute() {
  const { botId, date, view, log, planMessageId, draftMessageId, draftId, draftKind, entryId } =
    useLocalSearchParams<{
      botId: string;
      date: string;
      view: string;
      log: string;
      planMessageId: string;
      draftMessageId: string;
      draftId: string;
      draftKind: string;
      entryId: string;
    }>();
  const messageId = draftMessageId ?? planMessageId;
  const kind =
    draftKind === "meal" || draftKind === "workout" || draftKind === "recipe" ? draftKind : "plan";
  if (typeof botId === "string" && typeof draftMessageId === "string" && draftKind === "menu")
    return (
      <NativeMenuReview
        botId={botId}
        card={{ messageId: draftMessageId, draftId: String(draftId) }}
      />
    );
  if (typeof botId === "string" && typeof messageId === "string")
    return (
      <NativeCoachDraftReview
        key={`${botId}:${messageId}:${draftId}:${kind}`}
        botId={botId}
        card={{ messageId, ...(typeof draftId === "string" ? { draftId } : {}) }}
        kind={kind}
      />
    );
  if (typeof botId === "string" && typeof entryId === "string")
    return <NativeCoachRecord key={`${botId}:${entryId}`} botId={botId} id={entryId} />;
  const parsed = CoachSummaryBlock.safeParse({ kind: "coach_summary", date, view });
  const screen = (
    <CoachScreen
      key={`${botId}:${date}:${view}:${log}`}
      botId={typeof botId === "string" ? botId : ""}
      summary={parsed.data}
      logMeal={log === "meal"}
    />
  );
  return typeof botId === "string" && botId ? (
    <CoachUnitsProvider botId={botId}>{screen}</CoachUnitsProvider>
  ) : (
    screen
  );
}

function CoachScreen({
  botId,
  summary,
  logMeal = false,
}: {
  botId: string;
  summary?: CoachSummaryBlock;
  /** Opens straight into a new meal on the summary's date. */
  logMeal?: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const tokens = useMobileTokens();
  const [date, setDate] = useState(() => summary?.date ?? coachDate());
  const [kind, setKind] = useState<CoachKind | undefined>(
    summary?.view === "nutrition" ? "meal" : undefined,
  );
  const [progress, setProgress] = useState(summary?.view === "training");
  const [range, setRange] = useState<7 | 28>(7);
  const [weeklySteps, setWeeklySteps] = useState(false);
  const [reminders, setReminders] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const [importing, setImporting] = useState(false);
  const [run, setRun] = useState(false);
  const [plannedRun, setPlannedRun] = useState<CoachRunRecord>();
  // A page with an inner view gives the way back to its own list.
  const [nestedBack, setNestedBack] = useState<() => void>();
  const onNested = (next: (() => void) | undefined) => setNestedBack(() => next);
  const [cursor, setCursor] = useState<string>();
  const [setupCursor, setSetupCursor] = useState<string>();
  const [workoutCursor, setWorkoutCursor] = useState<string>();
  const [edit, setEdit] = useState<NativeCoachDraft | undefined>(() =>
    logMeal
      ? {
          id: newClientId(),
          date: summary?.date ?? coachDate(),
          revision: 0,
          entry: newCoachEntry("meal"),
        }
      : undefined,
  );
  const [estimateMeal, setEstimateMeal] = useState(false);
  const [nutrition, setNutrition] = useState(false);
  // A list opened from Nutrition steps back to it.
  const [fromNutrition, setFromNutrition] = useState(false);
  const [buildingPlan, setBuildingPlan] = useState(false);
  const [activity, setActivity] = useState<{ id: string; entry: CoachCustomExercise }>();
  const names = useCoachKindNames();
  const addLabel = useCoachAddLabels()[kind ?? "plan"];
  const wellnessDetail = useWellnessDetail();
  const available = useScreenQuery(rpcQuery("coach/status", { botId }), {
    enabled: Boolean(botId),
  });
  const allowed = available.data?.available === true;
  // A running page sets its own header, so the back button steps back inside Coach.
  const ownHeader = allowed && !run && (kind === "run_session" || kind === "route");
  const inside = [
    edit,
    activity,
    reminders,
    importing,
    nutrition,
    kind,
    progress,
    preferences,
    buildingPlan,
  ].some(Boolean);
  // Opened from a chat card, back returns to the chat until Today has been shown.
  const [linked, setLinked] = useState(logMeal || Boolean(summary?.view));
  if (linked && !inside) setLinked(false);
  usePreventRemove(allowed && !run && inside && !linked, stepBack);
  const today = useScreenQuery(rpcQuery("coach/today", { botId, date }), { enabled: allowed });
  const active = useScreenQuery(rpcQuery("coach/activePlan", { botId }), { enabled: allowed });
  const week = useScreenQuery(
    rpcQuery("coach/progress", { botId, through: date, days: progress ? range : 7 }),
    { enabled: allowed && (progress || (kind === "steps" && weeklySteps)) },
  );
  const exerciseRecords = useScreenQuery(rpcQuery("coach/exerciseRecords", { botId }), {
    enabled: allowed && kind === "plan",
  });
  const workoutFrom = week.data?.days.at(-1)?.date;
  const workoutHistory = useScreenQuery(
    rpcQuery("coach/entries", {
      botId,
      kind: "workout",
      from: workoutFrom,
      through: date,
      cursor: workoutCursor,
    }),
    { enabled: allowed && progress && Boolean(workoutFrom) },
  );
  const history = useScreenQuery(
    rpcQuery("coach/entries", {
      botId,
      kind: kind ?? "meal",
      cursor,
      ...(kind === "meal" && summary?.view === "nutrition" ? { from: date, through: date } : {}),
    }),
    {
      enabled: allowed && kind !== undefined && !COACH_OWN_LIST_KINDS.has(kind),
    },
  );
  const setups = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "exercise", cursor: setupCursor }),
    {
      enabled: allowed && kind === "cardio" && !edit && !activity && !run,
    },
  );
  const recentWorkouts = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "workout" }), {
    enabled: allowed && !kind && !nutrition && !progress && !edit,
  });
  const kept = useScreenQuery(keptCoachWorkoutQuery(botId), { enabled: allowed }).data ?? null;
  const resume = resumableCoachWorkout(
    kept,
    recentWorkouts.data?.entries.find(
      ({ entry }) => entry.kind === "workout" && entry.status === "in_progress",
    ),
  );
  useLiveStream(allowed);
  const save = useSave({
    save: (action: Pick<RpcInput<"coach/save">, "entry" | "id" | "fromTrainingPlan">, send) =>
      send("coach/save", { ...action, botId, expectedRevision: 0, date }),
    onSaved: (record: CoachEntry) => {
      refreshCoachReads();
      if (record.entry.kind === "workout") {
        setKind("workout");
        setCursor(undefined);
        setEdit(record);
      }
    },
  });

  function stepBack() {
    if (nestedBack) nestedBack();
    else if (edit) closeEditor();
    else if (activity) setActivity(undefined);
    else if (reminders || importing) {
      setReminders(false);
      setImporting(false);
    } else if (buildingPlan) setBuildingPlan(false);
    else if (kind && fromNutrition) {
      choose(undefined);
      setNutrition(true);
    } else showToday();
  }
  function showToday() {
    setProgress(false);
    setPreferences(false);
    choose(undefined);
  }
  function closeEditor() {
    setEdit(undefined);
    setEstimateMeal(false);
    refreshCoachReads();
  }
  function choose(next?: CoachKind, fromNutritionPage = false) {
    setNestedBack(undefined);
    setFromNutrition(fromNutritionPage);
    setNutrition(false);
    setKind(next);
    setCursor(undefined);
  }
  function add(entry: CoachPayload, estimate = false) {
    setEstimateMeal(estimate);
    setEdit({ id: newClientId(), date, revision: 0, entry });
  }
  function createActivity(mode: "stopwatch" | "intervals") {
    add({
      kind: "exercise",
      name: "",
      category: "cardio",
      equipment: "",
      instructions: "",
      cardioTarget: newCoachActivityTarget(mode),
    });
  }
  function chooseRange(value: 7 | 28) {
    setWorkoutCursor(undefined);
    setRange(value);
  }
  function moveDate(days: number) {
    const next = new Date(`${date}T12:00:00`);
    next.setDate(next.getDate() + days);
    setDate(coachDate(next));
  }
  if (reminders && allowed)
    return <NativeCoachReminders botId={botId} onDone={() => setReminders(false)} />;
  if (importing && allowed)
    return <NativeCoachImport botId={botId} onDone={() => setImporting(false)} />;
  if (run && allowed)
    return (
      <Suspense fallback={<ActivityIndicator accessibilityLabel={t`Loading…`} />}>
        <CoachRunScreen
          botId={botId}
          planned={plannedRun}
          onDone={() => {
            setRun(false);
            setPlannedRun(undefined);
          }}
        />
      </Suspense>
    );
  if (activity && allowed)
    return (
      <NativeCoachActivitySession
        exercise={activity.entry}
        onCancel={() => setActivity(undefined)}
        onReview={(seconds, reps) => {
          add(coachActivityEntry(activity.id, activity.entry, seconds, reps));
          setActivity(undefined);
        }}
      />
    );
  if (ownHeader && kind === "run_session")
    return (
      <CoachNativeRunSchedule
        botId={botId}
        date={date}
        onNested={onNested}
        onStartRun={(planned) => {
          setPlannedRun(planned);
          setRun(true);
        }}
      />
    );
  if (ownHeader) return <CoachNativeRoutes botId={botId} date={date} onNested={onNested} />;
  if (edit && allowed)
    return (
      <NativeCoachEditor
        key={edit.id}
        draft={edit}
        active={active.data}
        review={edit.reviewPlan ? "plan" : undefined}
        estimateMeal={estimateMeal}
        botId={botId}
        onSchedule={(record) => {
          if (record.entry.kind !== "recipe") return;
          choose("planned_meal");
          add(coachPlanRecipe(record.id, record.entry));
        }}
        onLogPlan={(record) => {
          if (record.entry.kind !== "planned_meal") return;
          setEstimateMeal(false);
          setEdit({
            id: newClientId(),
            date: record.date,
            revision: 0,
            entry: coachMealFromPlan(record.entry),
            fromPlan: { id: record.id, revision: record.revision },
          });
        }}
        onClose={closeEditor}
      />
    );
  const stats = today.data;
  const target = stats?.target;
  const steps = weeklySteps ? (week.data ? coachStepsTotal(week.data) : null) : stats?.steps;
  const activePlan = active.data?.entry.kind === "plan" ? active.data : null;
  const plan = activePlan?.entry.kind === "plan" ? activePlan.entry : null;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 14 }}
      style={{ backgroundColor: tokens.background }}
    >
      {ownHeader ? null : (
        <CoachOverviewHeader
          title={
            preferences
              ? t`Coach preferences`
              : buildingPlan
                ? t`Build a training plan`
                : progress
                  ? t`Progress`
                  : nutrition
                    ? t`Nutrition`
                    : kind
                      ? names[kind]
                      : t`Today`
          }
          action={
            buildingPlan
              ? { label: t`Done`, prominence: "secondary", onPress: () => setBuildingPlan(false) }
              : nutrition || kind || progress || preferences
                ? {
                    label: t`Overview`,
                    prominence: "secondary",
                    onPress: showToday,
                  }
                : null
          }
        />
      )}
      {available.isPending && botId ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      {!allowed && !available.isPending ? (
        <Text
          style={{ color: tokens.mutedForeground }}
        >{t`Coach is unavailable in this Space.`}</Text>
      ) : null}
      {allowed && preferences ? (
        <NativeCoachPlanBuilder
          botId={botId}
          mode="preferences"
          onDone={() => setPreferences(false)}
        />
      ) : null}
      {allowed && buildingPlan ? (
        <NativeCoachPlanBuilder
          botId={botId}
          mode="build"
          onReview={({ id, revision, entry }) => {
            setBuildingPlan(false);
            setEdit({ id, date, revision, entry, reviewPlan: true });
          }}
          onManual={(input) => {
            setBuildingPlan(false);
            add(newCoachPlan(input));
          }}
        />
      ) : null}
      {allowed && progress ? (
        <>
          <NativeSegmentedControl
            accessibilityLabel={t`Date range`}
            value={range === 28 ? "28" : "7"}
            onChange={(next) => chooseRange(next === "28" ? 28 : 7)}
            options={[
              { value: "7", label: t`7 days` },
              { value: "28", label: t`28 days` },
            ]}
          />
          <CoachNativeSaveReport botId={botId} through={date} days={range} />
          <NativeExerciseRecords botId={botId} />
          {week.data ? (
            <>
              <SettingsGroup>
                <SettingsRow
                  title={t`Completed workouts`}
                  value={String(coachTrainingTotals(week.data).workouts)}
                />
              </SettingsGroup>
              <NativeCoachProgressChart
                points={coachWorkoutBuckets(week.data, range)}
                metric="workouts"
              />
            </>
          ) : null}
          {week.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
          {week.error ? (
            <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
              {week.error.message}
            </Text>
          ) : null}
          {workoutFrom ? (
            <SettingsGroup label={t`Workout history`} footer={workoutHistory.error?.message}>
              {workoutHistory.isPending ? (
                <ActivityIndicator accessibilityLabel={t`Loading workouts…`} />
              ) : null}
              {workoutHistory.data?.entries.length === 0 ? (
                <SettingsRow title={t`No workouts logged in this range.`} />
              ) : null}
              {workoutHistory.data?.entries.map((record) => (
                <SettingsRow
                  key={record.id}
                  title={coachEntryTitle(record)}
                  detail={
                    record.entry.kind === "workout" && record.entry.status === "in_progress"
                      ? t`In progress`
                      : undefined
                  }
                  value={record.date}
                  chevron="right"
                  onPress={() => setEdit(record)}
                />
              ))}
              {workoutCursor ? (
                <SettingsRow title={t`Latest`} onPress={() => setWorkoutCursor(undefined)} />
              ) : null}
              {workoutHistory.data?.cursor ? (
                <SettingsRow
                  title={t`Older workouts`}
                  onPress={() => setWorkoutCursor(workoutHistory.data?.cursor ?? undefined)}
                />
              ) : null}
            </SettingsGroup>
          ) : null}
          {week.data &&
            coachDaysWithEntries(week.data).map((day) => (
              <SettingsGroup key={day.date}>
                <SettingsRow
                  title={day.date}
                  chevron="right"
                  onPress={() => {
                    setWorkoutCursor(undefined);
                    setDate(day.date);
                    setProgress(false);
                  }}
                />
                {day.meals ? (
                  <SettingsRow
                    title={t`Calories`}
                    value={day.knownItems ? t`${Math.round(day.kcal)} kcal` : undefined}
                    detail={
                      [
                        day.includesEstimates && t`Includes estimates.`,
                        day.unknownItems > 0 && t`Some values are missing.`,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                  />
                ) : null}
                {day.completedWorkouts ? (
                  <SettingsRow title={names.workout} value={String(day.completedWorkouts)} />
                ) : null}
                {day.cardioMinutes ? (
                  <SettingsRow title={names.cardio} value={t`${day.cardioMinutes} min`} />
                ) : null}
                {day.steps !== null ? (
                  <SettingsRow title={names.steps} value={String(day.steps)} />
                ) : null}
                {day.waterMl ? <SettingsRow title={t`Water`} value={t`${day.waterMl} ml`} /> : null}
                {day.sleepMinutes != null ? (
                  <SettingsRow
                    title={t`Sleep`}
                    value={t`${Math.floor(day.sleepMinutes / 60)} h ${day.sleepMinutes % 60} min`}
                  />
                ) : null}
                {day.weightKg !== null ? (
                  <SettingsRow title={t`Weight`} value={shown.weight(day.weightKg)} />
                ) : null}
                {day.waistCm != null ? (
                  <SettingsRow title={t`Waist`} value={shown.length(day.waistCm)} />
                ) : null}
                {day.bodyFatPercent != null ? (
                  <SettingsRow title={t`Body fat`} value={t`${day.bodyFatPercent}%`} />
                ) : null}
              </SettingsGroup>
            ))}
        </>
      ) : null}
      {allowed && nutrition ? (
        <>
          <NativeNutritionTotals date={date} stats={stats} />
          <NativeNutritionLinks
            hasTarget={Boolean(target)}
            day={{ botId, date, onOpen: setEdit }}
            add={add}
            choose={(next) => choose(next, true)}
          />
        </>
      ) : null}
      {allowed && !nutrition && !kind && !progress && !preferences ? (
        <>
          {resume || active.isSuccess ? (
            <SettingsGroup label={date}>
              <SettingsRow
                prominent
                title={
                  resume
                    ? t`Resume workout`
                    : plan
                      ? t`Open training plan`
                      : t`Build your training plan`
                }
                detail={resume ? coachEntryTitle(resume) : plan?.name}
                chevron="right"
                onPress={() => {
                  if (resume) {
                    choose("workout");
                    setEdit(resume);
                  } else {
                    choose("plan");
                    if (!plan) setBuildingPlan(true);
                  }
                }}
              />
            </SettingsGroup>
          ) : null}
          <SettingsGroup>
            <SettingsRow
              title={names.workout}
              value={stats ? String(stats.completedWorkouts) : undefined}
              chevron="right"
              onPress={() => choose("workout")}
            />
            <SettingsRow
              title={t`Food calories`}
              value={
                stats?.knownItems
                  ? t`${stats.includesEstimates ? "≈ " : ""}${Math.round(stats.kcal)} kcal`
                  : "—"
              }
              chevron="right"
              onPress={() => setNutrition(true)}
            />
            <SettingsRow
              title={t`Steps`}
              value={stats?.steps == null ? "—" : new Intl.NumberFormat().format(stats.steps)}
              chevron="right"
              onPress={() => choose("steps")}
            />
            <SettingsRow
              title={names.water}
              detail={target?.waterMl ? t`Goal ${target.waterMl} ml` : undefined}
              value={stats?.waterMl ? t`${stats.waterMl} ml` : "—"}
              chevron="right"
              onPress={() => choose("water")}
            />
            <SettingsRow
              title={names.sleep}
              value={
                stats?.sleepMinutes == null
                  ? "—"
                  : t`${Math.floor(stats.sleepMinutes / 60)} h ${stats.sleepMinutes % 60} min`
              }
              chevron="right"
              onPress={() => choose("sleep")}
            />
          </SettingsGroup>
          <SettingsGroup>
            {(
              [
                {
                  title: t`Progress`,
                  ios: "chart.line.uptrend.xyaxis",
                  android: "trending-up-outline",
                  open: () => {
                    setWorkoutCursor(undefined);
                    setProgress(true);
                  },
                },
                {
                  title: names.exercise,
                  ios: "dumbbell",
                  android: "barbell-outline",
                  open: () => choose("exercise"),
                },
                {
                  title: t`Nutrition`,
                  ios: "fork.knife",
                  android: "restaurant-outline",
                  open: () => setNutrition(true),
                },
                {
                  title: names.cardio,
                  ios: "figure.run",
                  android: "walk-outline",
                  open: () => choose("cardio"),
                },
                {
                  title: names.run_session,
                  ios: "calendar",
                  android: "calendar-outline",
                  open: () => choose("run_session"),
                },
                {
                  title: names.steps,
                  ios: "shoeprints.fill",
                  android: "footsteps-outline",
                  open: () => choose("steps"),
                },
                {
                  title: names.check_in,
                  ios: "heart.text.square",
                  android: "pulse-outline",
                  open: () => choose("check_in"),
                },
                {
                  title: names.recovery,
                  ios: "battery.75percent",
                  android: "battery-half-outline",
                  open: () => choose("recovery"),
                },
                {
                  title: t`Reminders`,
                  ios: "bell",
                  android: "notifications-outline",
                  open: () => setReminders(true),
                },
                {
                  title: t`Coach preferences`,
                  ios: "slider.horizontal.3",
                  android: "options-outline",
                  open: () => setPreferences(true),
                },
                {
                  title: t`Import history`,
                  ios: "square.and.arrow.down",
                  android: "download-outline",
                  open: () => setImporting(true),
                },
              ] as const
            ).map(({ title, ios, android, open }) => (
              <SettingsRow
                key={title}
                title={title}
                chevron="right"
                leading={
                  <NativeSymbol ios={ios} android={android} color={tokens.mutedForeground} />
                }
                onPress={open}
              />
            ))}
          </SettingsGroup>
          <SettingsGroup>
            <SettingsRow title={t`Previous day`} onPress={() => moveDate(-1)} />
            {date < coachDate() ? (
              <SettingsRow title={t`Next day`} onPress={() => moveDate(1)} />
            ) : null}
          </SettingsGroup>
        </>
      ) : null}
      {allowed && kind && !buildingPlan ? (
        <>
          {kind === "steps" ? (
            <NativeSegmentedControl
              accessibilityLabel={t`Step date range`}
              value={weeklySteps ? "week" : "day"}
              onChange={(next) => setWeeklySteps(next === "week")}
              options={[
                { value: "day", label: t`Today` },
                { value: "week", label: t`7 days` },
              ]}
            />
          ) : null}
          {kind === "steps" ? (
            <SettingsGroup footer={weeklySteps ? week.error?.message : undefined}>
              <SettingsRow
                title={t`Steps`}
                value={
                  weeklySteps && week.isPending ? t`Loading…` : (steps?.toLocaleString() ?? "—")
                }
              />
            </SettingsGroup>
          ) : null}
          {kind === "steps" && weeklySteps && week.data && steps !== null ? (
            <NativeCoachProgressChart
              points={week.data.days.map(({ date, steps }) => ({ date, value: steps })).reverse()}
              metric="steps"
            />
          ) : null}
          {kind === "plan" && plan && activePlan ? (
            <NativeActivePlan
              plan={plan}
              date={date || coachDate()}
              disabled={save.pending}
              onOpen={() => setEdit(activePlan)}
              onStart={(day, index) =>
                save.run({
                  id: newClientId(),
                  entry: startCoachWorkout(day, exerciseRecords.data?.exercises),
                  fromTrainingPlan: { revision: activePlan.revision, dayIndex: index },
                })
              }
            />
          ) : null}
          <SettingsGroup footer={save.error?.message}>
            {kind === "plan" ? (
              <SettingsRow title={t`New plan`} onPress={() => setBuildingPlan(true)} />
            ) : null}
            {kind === "planned_meal" ? (
              <SettingsRow
                title={t`Choose a recipe`}
                chevron="right"
                onPress={() => choose("recipe")}
              />
            ) : null}
            {addLabel && isCoachEditorKind(kind) ? (
              <SettingsRow title={addLabel} onPress={() => add(newCoachEntry(kind))} />
            ) : null}
            {kind === "cardio" && supportsCoachRun() ? (
              <SettingsRow
                title={t`Record a run or walk`}
                chevron="right"
                onPress={() => setRun(true)}
              />
            ) : null}
            {kind === "cardio" ? (
              <SettingsRow
                title={t`Create activity`}
                chevron="right"
                onPress={() => createActivity("stopwatch")}
              />
            ) : null}
            {kind === "cardio" ? (
              <SettingsRow
                title={t`Build run intervals`}
                chevron="right"
                onPress={() => createActivity("intervals")}
              />
            ) : null}
            {kind === "cardio" ? (
              <SettingsRow title={names.route} chevron="right" onPress={() => choose("route")} />
            ) : null}
            {kind === "workout" ? (
              <SettingsRow title={t`Log workout`} onPress={() => add(newCoachEntry(kind))} />
            ) : null}
            {kind === "workout" ? (
              <SettingsRow title={t`Open training plan`} onPress={() => choose("plan")} />
            ) : null}
          </SettingsGroup>
          {kind === "steps" ? <NativeCoachHealth botId={botId} date={date} /> : null}
          {kind === "workout" ? <CoachNativeWorkoutTrends botId={botId} /> : null}
          {kind === "check_in" ? (
            <NativeCoachMeasurementTrends botId={botId} through={date} />
          ) : null}
          {kind === "shopping_trip" ? (
            <NativeTrips botId={botId} date={date || coachDate()} />
          ) : kind === "meal_template" ? (
            <NativeTemplates botId={botId} onLog={(meal) => add(meal)} />
          ) : (
            <SettingsGroup>
              {history.data?.entries
                .filter((record) => kind !== "plan" || record.id !== active.data?.id)
                .map((record) => {
                  const { entry } = record;
                  const volume = entry.kind === "workout" ? coachWorkoutVolume(entry) : null;
                  const detail =
                    entry.kind === "workout"
                      ? entry.status === "in_progress"
                        ? t`In progress`
                        : volume === null
                          ? undefined
                          : t`${Math.round(shownWeight(volume, shown.units))} ${shown.weightUnit} logged volume`
                      : entry.kind === "steps"
                        ? t`${entry.steps} steps`
                        : entry.kind === "cardio"
                          ? entry.reps
                            ? t`${entry.reps} reps`
                            : entry.minutes < 1
                              ? t`${Math.round(entry.minutes * 60)} sec`
                              : t`${Math.round(entry.minutes)} min`
                          : entry.kind === "check_in"
                            ? coachCheckInDetail(entry, shown)
                            : undefined;
                  return (
                    <SettingsRow
                      key={record.id}
                      title={
                        entry.kind === "steps"
                          ? entry.source === "ios"
                            ? t`iPhone`
                            : t`Android`
                          : coachEntryTitle(record)
                      }
                      detail={
                        entry.kind === "planned_meal"
                          ? entry.loggedMealId
                            ? t`Logged`
                            : entry.prepared
                              ? t`Cooked`
                              : t`Planned`
                          : entry.kind === "pantry_item" || entry.kind === "shopping_item"
                            ? [entry.quantity, entry.unit].filter((part) => part !== "").join(" ")
                            : entry.kind === "food"
                              ? entry.portion || undefined
                              : entry.kind === "nutrition_target" && entry.kcal !== null
                                ? t`${entry.kcal} kcal`
                                : (wellnessDetail(entry) ?? detail)
                      }
                      value={
                        entry.kind === "shopping_item"
                          ? entry.purchased
                            ? t`Purchased`
                            : t`To buy`
                          : entry.kind === "pantry_item"
                            ? entry.expiresOn
                              ? t`Expires ${entry.expiresOn}`
                              : undefined
                            : coachEntryTitle(record) === record.date
                              ? undefined
                              : record.date
                      }
                      chevron="right"
                      onPress={() => setEdit(record)}
                    />
                  );
                })}
              {kind !== "exercise" && history.data?.entries.length === 0 ? (
                <SettingsRow title={t`No entries yet`} />
              ) : null}
              {cursor ? (
                <SettingsRow title={t`Latest`} onPress={() => setCursor(undefined)} />
              ) : null}
              {history.data?.cursor ? (
                <SettingsRow
                  title={t`Older entries`}
                  onPress={() => setCursor(history.data?.cursor ?? undefined)}
                />
              ) : null}
            </SettingsGroup>
          )}
          {kind === "shopping_item" ? (
            <NativeTripRecipes botId={botId} date={date || coachDate()} />
          ) : null}
          {kind === "pantry_item" ? (
            <NativePantryRecipes botId={botId} date={date || coachDate()} onOpen={setEdit} />
          ) : null}
          {kind === "cardio" ? (
            <SettingsGroup label={t`Saved setups`}>
              {setups.data?.entries.flatMap((record) => {
                const { entry } = record;
                if (entry.kind !== "exercise" || entry.category !== "cardio") return [];
                return [
                  <SettingsRow
                    key={record.id}
                    title={entry.name}
                    value={t`Start`}
                    onPress={() => setActivity({ id: record.id, entry })}
                  />,
                  <SettingsRow
                    key={`${record.id}:edit`}
                    title={t`Edit ${entry.name}`}
                    onPress={() => setEdit(record)}
                  />,
                ];
              })}
              {setupCursor ? (
                <SettingsRow title={t`Latest setups`} onPress={() => setSetupCursor(undefined)} />
              ) : null}
              {setups.data?.cursor ? (
                <SettingsRow
                  title={t`Older setups`}
                  onPress={() => setSetupCursor(setups.data?.cursor ?? undefined)}
                />
              ) : null}
            </SettingsGroup>
          ) : null}
          {kind === "exercise" ? (
            <ExerciseSearch
              botId={botId}
              starting={save.pending}
              onStartWorkout={(id, name) =>
                save.run({
                  id: newClientId(),
                  entry: startCoachExercise(id, name),
                })
              }
            />
          ) : null}
          {history.isLoading ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
        </>
      ) : null}
      {available.error || (kind ? history.error : today.error) ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {(available.error ?? (kind ? history.error : today.error))?.message}
        </Text>
      ) : null}
    </ScrollView>
  );
}
