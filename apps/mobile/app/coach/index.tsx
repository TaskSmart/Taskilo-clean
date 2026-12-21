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
  coachCalorieAverage,
  coachCardioReads,
  coachDate,
  coachDaysWithEntries,
  coachEntryTitle,
  coachMealFromPlan,
  coachPlanRecipe,
  coachStepsTotal,
  coachTrainingTotals,
  coachWorkoutBuckets,
  isCoachEditorKind,
  isNetworkFailure,
  newClientId,
  newCoachActivityTarget,
  newCoachEntry,
  newCoachPlan,
  resumableCoachWorkout,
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
import { CoachDateRow } from "../../components/coach/coach-native-fields";
import { NativeFindAndLog } from "../../components/coach/coach-native-food";
import { NativeCoachHealth } from "../../components/coach/coach-native-health-settings";
import { NativeCoachMeasurementTrends } from "../../components/coach/coach-native-health-trends";
import { NativeCoachImport } from "../../components/coach/coach-native-import";
import { NativeNutritionLinks } from "../../components/coach/coach-native-nutrition-links";
import { NativePantryRecipes } from "../../components/coach/coach-native-pantry-recipes";
import { NativeCoachPlanBuilder } from "../../components/coach/coach-native-plan-builder";
import { NativeCoachProgressChart } from "../../components/coach/coach-native-progress-chart";
import { NativeCoachRecord } from "../../components/coach/coach-native-record";
import { CoachNativeSaveReport } from "../../components/coach/coach-native-save-report";
import { ExerciseSearch } from "../../components/coach/coach-native-training";
import { useWellnessDetail } from "../../components/coach/coach-native-wellness";
import { CoachOverviewLinks } from "../../components/coach/coach-overview-links";
import { NativeCoachReminders } from "../../components/coach/coach-reminders";
import { NativeMenuReview } from "../../components/coach/meals/coach-native-menu-review";
import { NativeRecipeBuilder } from "../../components/coach/meals/coach-native-recipe-builder";
import { NativeTemplates } from "../../components/coach/meals/coach-native-template-list";
import { NativeTrips } from "../../components/coach/meals/coach-native-trip-list";
import { NativeTripRecipes } from "../../components/coach/meals/coach-native-trip-recipes";
import {
  NativeCardio,
  NativeCardioSetups,
} from "../../components/coach/running/coach-native-cardio";
import { CoachNativeRoutes } from "../../components/coach/running/coach-native-route-list";
import { CoachNativeRunSchedule } from "../../components/coach/running/coach-native-run-schedule";
import { useCoachDayReadings } from "../../components/coach/use-device-health";
import { NativeActivePlan } from "../../components/coach/workouts/coach-native-active-plan";
import { CoachNativeWorkoutTrends } from "../../components/coach/workouts/coach-native-workout-trends";
import { NativeSegmentedControl } from "../../components/native/native-segmented-control";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { refreshCoachReads, useLiveStream } from "../../lib/api/roster-signals";
import {
  COACH_OWN_LIST_KINDS,
  useCoachAddLabels,
  useCoachKindNames,
} from "../../lib/coach/kind-names";
import { useRecordDetail } from "../../lib/coach/record-detail";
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
        key={`${botId}:${messageId}:${draftId}:${draftKind}`}
        botId={botId}
        card={{ messageId, ...(typeof draftId === "string" ? { draftId } : {}) }}
        draftKind={draftKind}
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
      shopping={view === "shopping"}
      recording={view === "recording" && supportsCoachRun()}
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
  shopping = false,
  recording = false,
}: {
  botId: string;
  summary?: CoachSummaryBlock;
  /** Opens straight into a new meal on the summary's date. */
  logMeal?: boolean;
  shopping?: boolean;
  recording?: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const tokens = useMobileTokens();
  const [date, setDate] = useState(() => summary?.date ?? coachDate());
  const linkedKind =
    summary?.view === "nutrition" ? "meal" : summary?.view === "hydration" ? "water" : "steps";
  const [kind, setKind] = useState<CoachKind | undefined>(
    shopping ? "shopping_item" : summary && summary.view !== "training" ? linkedKind : undefined,
  );
  const [progress, setProgress] = useState(summary?.view === "training");
  const [range, setRange] = useState<7 | 28>(7);
  const [weeklySteps, setWeeklySteps] = useState(false);
  const [reminders, setReminders] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const [importing, setImporting] = useState(false);
  const [run, setRun] = useState(recording);
  const [plannedRun, setPlannedRun] = useState<CoachRunRecord>();
  // A page with an inner view gives the way back to its own list.
  const [nestedBack, setNestedBack] = useState<() => void>();
  const onNested = (next: (() => void) | undefined) => setNestedBack(() => next);
  const [cursor, setCursor] = useState<string>();
  const [fromCardio, setFromCardio] = useState(false);
  const [cardioRange, setCardioRange] = useState<7 | 28>(7);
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
  const [nutritionTab, setNutritionTab] = useState("diary");
  const [fromNutrition, setFromNutrition] = useState(false);
  const [buildingPlan, setBuildingPlan] = useState(false);
  const [activity, setActivity] = useState<{ id: string; entry: CoachCustomExercise }>();
  const names = useCoachKindNames();
  const addLabel = useCoachAddLabels()[kind ?? "plan"];
  const wellnessDetail = useWellnessDetail();
  const recordDetail = useRecordDetail();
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
  const [linked, setLinked] = useState(logMeal || Boolean(summary?.view));
  if (linked && !inside) setLinked(false);
  usePreventRemove(allowed && !run && inside && !linked, stepBack);
  const today = useScreenQuery(rpcQuery("coach/today", { botId, date }), { enabled: allowed });
  const showHealth = allowed && !run && (!inside || kind === "steps");
  const stats = useCoachDayReadings(botId, date, today.data, showHealth);
  const active = useScreenQuery(rpcQuery("coach/activePlan", { botId }), { enabled: allowed });
  const cardioPage = allowed && kind === "cardio" && !edit && !activity && !run;
  const runs = useScreenQuery(rpcQuery("coach/training/runs", { botId }), { enabled: cardioPage });
  const week = useScreenQuery(
    rpcQuery("coach/progress", {
      botId,
      through: date,
      days: progress ? range : cardioPage ? cardioRange : 7,
    }),
    { enabled: cardioPage || (allowed && (progress || (kind === "steps" && weeklySteps))) },
  );
  const exerciseRecords = useScreenQuery(rpcQuery("coach/exerciseRecords", { botId }), {
    enabled: allowed && kind === "plan",
  });
  const training = week.data ? coachTrainingTotals(week.data) : null;
  const average = week.data ? coachCalorieAverage(week.data) : null;
  const periodSteps = week.data ? coachStepsTotal(week.data) : null;
  const [showHistory, setShowHistory] = useState(false);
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
      ...(summary && kind === linkedKind && (kind === "meal" || kind === "water")
        ? { from: date, through: date }
        : {}),
    }),
    {
      enabled: allowed && kind !== undefined && !COACH_OWN_LIST_KINDS.has(kind),
    },
  );
  const setups = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "exercise", cursor: setupCursor }),
    {
      enabled: cardioPage,
    },
  );
  const cardioReads = coachCardioReads([available, history, setups, week, runs]);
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
    else if (fromCardio) choose("cardio");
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
    setFromCardio(kind === "cardio" && (next === "run_session" || next === "route"));
    setFromNutrition(fromNutritionPage);
    setNutrition(false);
    setKind(next);
    setCursor(undefined);
  }
  function add(entry: CoachPayload, estimate = false) {
    setEstimateMeal(estimate);
    setEdit({ id: newClientId(), date, revision: 0, entry });
  }
  function reviewPlannedMeal(record: CoachEntry) {
    if (record.entry.kind !== "planned_meal") return;
    setEstimateMeal(false);
    setEdit({
      id: newClientId(),
      date: record.date,
      revision: 0,
      entry: coachMealFromPlan(record.entry),
      fromPlan: { id: record.id, revision: record.revision },
    });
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
  if (reminders && allowed)
    return <NativeCoachReminders botId={botId} onDone={() => setReminders(false)} />;
  if (importing && allowed)
    return <NativeCoachImport botId={botId} onDone={() => setImporting(false)} />;
  // Keep local stop controls reachable when the runner loses service.
  const restoreLocal =
    recording && !available.data && (!available.error || isNetworkFailure(available.error));
  if (run && (allowed || restoreLocal))
    return (
      <Suspense fallback={<ActivityIndicator accessibilityLabel={t`Loading…`} />}>
        <CoachRunScreen
          botId={botId}
          existingOnly={!allowed}
          planned={plannedRun}
          onDone={() => {
            setRun(false);
            setNestedBack(undefined);
            setFromCardio(false);
            setKind("cardio");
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
        onLogMeal={(meal) => add(meal)}
        onSchedule={(record) => {
          if (record.entry.kind !== "recipe") return;
          choose("planned_meal", fromNutrition);
          add(coachPlanRecipe(record.id, record.entry));
        }}
        onLogPlan={reviewPlannedMeal}
        onClose={closeEditor}
      />
    );
  const target = stats?.target;
  const steps = weeklySteps ? (week.data ? coachStepsTotal(week.data) : null) : stats?.steps;
  const activePlan = active.data?.entry.kind === "plan" ? active.data : null;
  const plan = activePlan?.entry.kind === "plan" ? activePlan.entry : null;
  return (
    <ScrollView
      key={
        buildingPlan
          ? "building"
          : (kind ??
            (nutrition
              ? "nutrition"
              : progress
                ? "progress"
                : preferences
                  ? "preferences"
                  : "overview"))
      }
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
                      : date === coachDate()
                        ? t`Today`
                        : t`Overview`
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
      {!allowed && available.error ? (
        <SettingsGroup>
          <SettingsRow title={t`Retry loading Coach`} onPress={() => void available.refetch()} />
        </SettingsGroup>
      ) : null}
      {!allowed && !available.isPending && !available.error ? (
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
          {week.data && training ? (
            <>
              <SettingsGroup label={t`Summary`}>
                <SettingsRow
                  title={t`Days logged`}
                  value={t`${coachDaysWithEntries(week.data).length} of ${range}`}
                />
                {average ? (
                  <SettingsRow
                    title={t`Average food calories`}
                    value={average.estimated ? t`≈ ${average.kcal} kcal` : t`${average.kcal} kcal`}
                    detail={
                      average.partial
                        ? t`Logged days only. Some values are missing.`
                        : t`On days with calories logged`
                    }
                  />
                ) : null}
                {periodSteps !== null ? (
                  <SettingsRow title={t`Total steps`} value={periodSteps.toLocaleString()} />
                ) : null}
                <SettingsRow title={t`Completed workouts`} value={String(training.workouts)} />
                {training.cardioMinutes ? (
                  <SettingsRow title={t`Cardio`} value={t`${training.cardioMinutes} min`} />
                ) : null}
              </SettingsGroup>
              {training.workouts > 0 ? (
                <NativeCoachProgressChart
                  points={coachWorkoutBuckets(week.data, range)}
                  metric="workouts"
                />
              ) : null}
            </>
          ) : null}
          <CoachNativeSaveReport botId={botId} through={date} days={range} />
          <NativeExerciseRecords botId={botId} />
          {week.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
          {week.error ? (
            <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
              {week.error.message}
            </Text>
          ) : null}
          {workoutFrom ? (
            <SettingsGroup footer={workoutHistory.error?.message}>
              <SettingsRow
                title={t`Workout history`}
                onPress={() => setShowHistory(!showHistory)}
                accessibilityState={{ expanded: showHistory }}
                chevron={showHistory ? "down" : "right"}
              />
              {showHistory ? (
                <>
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
                </>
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
        <NativeNutritionLinks
          tab={nutritionTab}
          onTab={setNutritionTab}
          onDate={setDate}
          stats={stats}
          hasTarget={Boolean(target)}
          day={{ botId, date, onOpen: setEdit, onLog: reviewPlannedMeal }}
          add={add}
          choose={(next) => choose(next, true)}
        />
      ) : null}
      {allowed && !nutrition && !kind && !progress && !preferences ? (
        <>
          <SettingsGroup>
            <CoachDateRow label={t`Day`} value={date} disabled={false} onChange={setDate} />
            {date !== coachDate() ? (
              <SettingsRow title={t`Today`} onPress={() => setDate(coachDate())} />
            ) : null}
          </SettingsGroup>
          {resume || active.isSuccess ? (
            <SettingsGroup>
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
          {active.error && !resume ? (
            <SettingsGroup footer={active.error.message}>
              <SettingsRow title={names.plan} chevron="right" onPress={() => choose("plan")} />
            </SettingsGroup>
          ) : null}
          {today.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
          <SettingsGroup>
            <SettingsRow
              title={names.workout}
              value={stats ? String(stats.completedWorkouts) : undefined}
              chevron="right"
              onPress={() => choose("workout")}
            />
            <SettingsRow
              title={names.cardio}
              value={stats?.cardioMinutes ? t`${stats.cardioMinutes} min` : "—"}
              chevron="right"
              onPress={() => choose("cardio")}
            />
            <SettingsRow
              title={t`Nutrition`}
              value={
                stats?.knownItems
                  ? t`${stats.includesEstimates ? "≈ " : ""}${Math.round(stats.kcal)} kcal`
                  : "—"
              }
              chevron="right"
              onPress={() => setNutrition(true)}
            />
            <SettingsRow
              title={names.steps}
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
          <CoachOverviewLinks
            choose={choose}
            onProgress={() => {
              setWorkoutCursor(undefined);
              setProgress(true);
            }}
            onPreferences={() => setPreferences(true)}
            onImport={() => setImporting(true)}
            onReminders={() => setReminders(true)}
          />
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
                { value: "day", label: date === coachDate() ? t`Today` : t`Day` },
                { value: "week", label: t`7 days` },
              ]}
            />
          ) : null}
          {kind === "steps" ? (
            <SettingsGroup
              label={date}
              footer={weeklySteps ? week.error?.message : today.error?.message}
            >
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
          {kind === "food" ? <NativeFindAndLog botId={botId} onLog={(meal) => add(meal)} /> : null}
          {kind === "recipe" ? (
            <NativeRecipeBuilder
              showIdeas={history.data?.entries.length === 0}
              botId={botId}
              onDraft={(recipe) => add(recipe)}
            />
          ) : null}
          {kind === "cardio" ? (
            <NativeCardio
              record={supportsCoachRun() ? () => setRun(true) : undefined}
              log={() => add(newCoachEntry("cardio"))}
              schedule={() => choose("run_session")}
              routes={() => choose("route")}
              create={createActivity}
              date={date}
              range={cardioRange}
              setRange={setCardioRange}
              progress={week.data}
              runs={runs.data}
              {...cardioReads}
              loading={week.isLoading || history.isLoading}
            />
          ) : (
            <SettingsGroup footer={save.error?.message}>
              {kind === "plan" ? (
                <SettingsRow title={t`New plan`} onPress={() => setBuildingPlan(true)} />
              ) : null}
              {kind === "planned_meal" ? (
                <SettingsRow
                  title={t`Choose a recipe`}
                  chevron="right"
                  onPress={() => choose("recipe", fromNutrition)}
                />
              ) : null}
              {addLabel && isCoachEditorKind(kind) ? (
                <SettingsRow title={addLabel} onPress={() => add(newCoachEntry(kind))} />
              ) : null}
              {kind === "workout" ? (
                <SettingsRow title={t`Log workout`} onPress={() => add(newCoachEntry(kind))} />
              ) : null}
              {kind === "workout" ? (
                <SettingsRow title={t`Open training plan`} onPress={() => choose("plan")} />
              ) : null}
            </SettingsGroup>
          )}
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
            <SettingsGroup
              label={
                kind === "cardio" &&
                (history.data?.entries.length || cursor || history.data?.cursor)
                  ? t`Activity history`
                  : kind === "recipe" && history.data?.entries.length
                    ? t`Saved recipes`
                    : undefined
              }
            >
              {history.data?.entries
                .filter((record) => kind !== "plan" || record.id !== active.data?.id)
                .map((record) => {
                  const { entry } = record;
                  const detail = recordDetail(entry);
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
                            : entry.kind === "food" || entry.kind === "recipe"
                              ? detail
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
                            : entry.kind === "recipe" ||
                                entry.kind === "food" ||
                                coachEntryTitle(record) === record.date
                              ? undefined
                              : record.date
                      }
                      chevron="right"
                      onPress={() => setEdit(record)}
                    />
                  );
                })}
              {kind !== "exercise" &&
              kind !== "steps" &&
              kind !== "cardio" &&
              history.isSuccess &&
              kind !== "recipe" &&
              kind !== "food" &&
              history.data?.entries.length === 0 ? (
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
            <NativeCardioSetups
              data={setups.data}
              setupCursor={setupCursor}
              setSetupCursor={setSetupCursor}
              setActivity={setActivity}
              setEdit={setEdit}
            />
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
          {history.isLoading && kind !== "cardio" ? (
            <ActivityIndicator accessibilityLabel={t`Loading…`} />
          ) : null}
        </>
      ) : null}
      {!(allowed && kind === "cardio") &&
      (available.error || (kind ? history.error : today.error)) ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {(available.error ?? (kind ? history.error : today.error))?.message}
        </Text>
      ) : null}
    </ScrollView>
  );
}
