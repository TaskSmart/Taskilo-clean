import { useLingui } from "@lingui/react/macro";
import type {
  CoachEntry,
  CoachKind,
  CoachPayload,
  CoachSummaryBlock,
  RpcInput,
} from "@rakazo/contracts";
import type { CoachCustomExercise, CoachEditorKind } from "@rakazo/core";
import {
  coachActivityEntry,
  coachCalorieAverage,
  coachDate,
  coachDaysWithEntries,
  coachEntryTitle,
  coachImportSource,
  coachMealFromPlan,
  coachPlanDaysOn,
  coachPlanRecipe,
  coachStepsTotal,
  coachTrainingTotals,
  coachWeekdayName,
  coachWorkoutBuckets,
  isCoachEditorKind,
  newCoachActivityTarget,
  newCoachEntry,
  newCoachPlan,
  startCoachExercise,
  startCoachWorkout,
} from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  SectionHeading,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { newClientId } from "../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { CoachActivitySession } from "./coach-activity-session";
import type { CoachEditor } from "./coach-entry-form";
import { CoachEntryForm } from "./coach-entry-form";
import { CoachExerciseRecords } from "./coach-exercise-records";
import { CoachFindAndLog } from "./coach-food-search";
import { CoachMeasurementTrends } from "./coach-health-trends";
import { CoachHealthSource, CoachHealthValues } from "./coach-health-values";
import { CoachImport } from "./coach-import";
import { OWN_LIST_PAGES, useCoachKinds, useEntrySummary, WorkoutVolume } from "./coach-kinds";
import { CoachNutrition } from "./coach-nutrition";
import { CoachOverview } from "./coach-overview";
import { CoachPantryRecipes } from "./coach-pantry-recipes";
import { CoachPlanBuilder } from "./coach-plan-builder";
import { CoachProgressChart } from "./coach-progress-chart";
import { CoachReminders } from "./coach-reminders";
import { CoachSaveReport } from "./coach-save-report";
import { SearchExercises } from "./coach-training-form";
import { CoachUnitsProvider, useCoachUnits } from "./coach-units";
import { CoachRecipeBuilder } from "./meals/coach-recipe-builder";
import { CoachShoppingRow } from "./meals/coach-shopping-row";
import { CoachTemplates } from "./meals/coach-template-list";
import { CoachTrips } from "./meals/coach-trip-list";
import { CoachTripRecipes } from "./meals/coach-trip-recipes";
import { CoachRoutes } from "./running/coach-route-list";
import { CoachRunSchedule } from "./running/coach-run-schedule";
import { CoachWorkoutTrends } from "./workouts/coach-workout-trends";

type CoachDialogProps = {
  botId: string;
  shopping?: boolean;
  summary?: CoachSummaryBlock;
  /** Opens straight into a new meal on the summary's date. */
  logMeal?: boolean;
  onClose: () => void;
};

export default function CoachDialog(props: CoachDialogProps) {
  return (
    <CoachUnitsProvider botId={props.botId}>
      <CoachToday {...props} />
    </CoachUnitsProvider>
  );
}

function CoachToday({ botId, shopping, summary, logMeal = false, onClose }: CoachDialogProps) {
  const { t, i18n } = useLingui();
  const shown = useCoachUnits();
  const popup = useRef<HTMLDivElement>(null);
  const queries = useSpaceQueries();
  const [date, setDate] = useState(() => summary?.date ?? coachDate());
  const [page, setPage] = useState<CoachKind | undefined>(
    shopping
      ? "shopping_item"
      : summary?.view === "nutrition"
        ? "meal"
        : summary?.view === "hydration"
          ? "water"
          : undefined,
  );
  const [progress, setProgress] = useState(summary?.view === "training");
  const [range, setRange] = useState<7 | 28>(7);
  const [weeklySteps, setWeeklySteps] = useState(false);
  const [reminders, setReminders] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const [importing, setImporting] = useState(false);
  const [edit, setEdit] = useState<CoachEditor | undefined>(() =>
    logMeal
      ? {
          id: newClientId(),
          date: summary?.date ?? coachDate(),
          expectedRevision: 0,
          entry: newCoachEntry("meal"),
        }
      : undefined,
  );
  const [estimateMeal, setEstimateMeal] = useState(false);
  const [nutrition, setNutrition] = useState(false);
  const [fromNutrition, setFromNutrition] = useState(false);
  const [buildingPlan, setBuildingPlan] = useState(false);
  const [activity, setActivity] = useState<{ id: string; entry: CoachCustomExercise }>();
  const [cursor, setCursor] = useState<string>();
  // A workstream page with an inner view gives the way back to its own list.
  const [nestedBack, setNestedBack] = useState<() => void>();
  const onNested = (next: (() => void) | undefined) => setNestedBack(() => next);
  const [setupCursor, setSetupCursor] = useState<string>();
  const [workoutCursor, setWorkoutCursor] = useState<string>();
  const representations = useCoachKinds();
  const entrySummary = useEntrySummary();
  const exerciseRecords = useQuery({
    ...queries.coach.exerciseRecords.queryOptions({ input: { botId } }),
    enabled: page === "plan",
  });
  const today = useQuery({
    ...queries.coach.today.queryOptions({ input: { botId, date } }),
    enabled: Boolean(date),
  });
  const records = useQuery({
    ...queries.coach.entries.queryOptions({
      input: {
        botId,
        kind: page ?? "meal",
        cursor,
        ...((page === "meal" && summary?.view === "nutrition") ||
        (page === "water" && summary?.view === "hydration")
          ? { from: date, through: date }
          : {}),
      },
    }),
    enabled: page !== undefined && !OWN_LIST_PAGES.has(page),
  });
  const setups = useQuery({
    ...queries.coach.entries.queryOptions({
      input: { botId, kind: "exercise", cursor: setupCursor },
    }),
    enabled: page === "cardio" && !edit && !activity,
  });
  const recentWorkouts = useQuery({
    ...queries.coach.entries.queryOptions({ input: { botId, kind: "workout" } }),
    enabled: !page && !progress && !nutrition && !edit,
  });
  const resume = recentWorkouts.data?.entries.find(
    ({ entry }) => entry.kind === "workout" && entry.status === "in_progress",
  );
  const active = useQuery(queries.coach.activePlan.queryOptions({ input: { botId } }));
  const week = useQuery({
    ...queries.coach.progress.queryOptions({
      input: { botId, through: date, days: progress ? range : 7 },
    }),
    enabled: progress || (page === "steps" && weeklySteps),
  });
  const training = week.data ? coachTrainingTotals(week.data) : null;
  const average = week.data ? coachCalorieAverage(week.data) : null;
  const periodSteps = week.data ? coachStepsTotal(week.data) : null;
  const workoutFrom = week.data?.days.at(-1)?.date;
  const workoutHistory = useQuery({
    ...queries.coach.entries.queryOptions({
      input: { botId, kind: "workout", from: workoutFrom, through: date, cursor: workoutCursor },
    }),
    enabled: progress && Boolean(workoutFrom),
  });
  function chooseRange(value: 7 | 28) {
    setWorkoutCursor(undefined);
    setRange(value);
  }
  const open = (next: CoachKind) => {
    setCursor(undefined);
    setNestedBack(undefined);
    setNutrition(false);
    setFromNutrition(nutrition || fromNutrition);
    setPage(next);
  };
  const editRecord = (record: CoachEntry) => {
    setEstimateMeal(false);
    setEdit({
      id: record.id,
      date: record.date,
      entry: record.entry,
      expectedRevision: record.revision,
    });
  };
  const workout = useSave({
    save: (input: Pick<RpcInput<"coach/save">, "id" | "entry" | "fromTrainingPlan">, rpc) =>
      rpc.coach.save({
        ...input,
        botId,
        date: date || coachDate(),
        expectedRevision: 0,
      }),
    stale: [queries.coach.entries.key()],
    onSaved: (saved) => {
      open("workout");
      editRecord(saved);
    },
  });

  function add(kind: CoachEditorKind, estimate = false) {
    reviewNew(newCoachEntry(kind), estimate);
  }

  function reviewNew(entry: CoachPayload, estimate = false) {
    setEstimateMeal(estimate);
    setEdit({ id: newClientId(), date: date || coachDate(), expectedRevision: 0, entry });
  }

  function scheduleRecipe(record: CoachEntry) {
    if (record.entry.kind !== "recipe") return;
    open("planned_meal");
    setEdit({
      id: newClientId(),
      date,
      expectedRevision: 0,
      entry: coachPlanRecipe(record.id, record.entry),
    });
  }

  function reviewPlannedMeal(record: CoachEntry) {
    if (record.entry.kind !== "planned_meal") return;
    setEdit({
      id: newClientId(),
      date: record.date,
      expectedRevision: 0,
      entry: coachMealFromPlan(record.entry),
      fromPlan: { id: record.id, revision: record.revision },
    });
  }

  function createActivity(mode: "stopwatch" | "intervals") {
    setEdit({
      id: newClientId(),
      date: date || coachDate(),
      expectedRevision: 0,
      entry: {
        kind: "exercise",
        category: "cardio",
        name: "",
        equipment: "",
        instructions: "",
        cardioTarget: newCoachActivityTarget(mode),
      },
    });
  }

  const heading = preferences
    ? t`Coach preferences`
    : buildingPlan
      ? t`Build a training plan`
      : activity
        ? t`Cardio activity`
        : edit
          ? edit.reviewPlan
            ? t`Review plan`
            : edit.fromPlan
              ? t`Review meal`
              : edit.entry.kind === "water"
                ? edit.expectedRevision
                  ? t`Edit water`
                  : t`Log water`
                : edit.entry.kind === "meal"
                  ? t`Meal`
                  : edit.entry.kind === "food"
                    ? t`Food`
                    : edit.entry.kind === "recipe"
                      ? t`Recipe`
                      : edit.entry.kind === "planned_meal"
                        ? t`Planned meal`
                        : edit.entry.kind === "shopping_item" || edit.entry.kind === "pantry_item"
                          ? t`Item`
                          : edit.expectedRevision
                            ? t`Edit entry`
                            : t`New entry`
          : nutrition
            ? t`Nutrition`
            : importing
              ? t`Import history`
              : reminders
                ? t`Reminders`
                : progress
                  ? t`Progress`
                  : page
                    ? representations[page].name
                    : date === coachDate()
                      ? t`Today`
                      : t`Overview`;
  const back = () => {
    if (nestedBack) nestedBack();
    else if (preferences) setPreferences(false);
    else if (importing) setImporting(false);
    else if (reminders) setReminders(false);
    else if (buildingPlan) setBuildingPlan(false);
    else if (edit) setEdit(undefined);
    else if (progress) setProgress(false);
    else if (activity) setActivity(undefined);
    else if (nutrition) setNutrition(false);
    else {
      setNutrition(fromNutrition);
      setFromNutrition(false);
      setPage(undefined);
      setCursor(undefined);
      setNestedBack(undefined);
    }
  };
  const error = page ? (records.error ?? (page === "steps" ? today.error : null)) : today.error;
  const activePlan = active.data?.entry.kind === "plan" ? active.data : null;
  const plan = activePlan?.entry.kind === "plan" ? activePlan.entry : null;
  const stat = today.data;
  const steps = weeklySteps ? (week.data ? coachStepsTotal(week.data) : null) : stat?.steps;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={popup}
        initialFocus={popup}
        size="lg"
        data-testid="coach-today"
        className="h-auto bg-dialog"
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-2 px-4 pt-4 sm:px-6">
          {edit || nutrition || page || progress || reminders || importing || preferences ? (
            <Button variant="ghost" size="icon-sm" onClick={back} aria-label={t`Back`}>
              <ChevronLeft />
            </Button>
          ) : null}
          <DialogTitle>{heading}</DialogTitle>
        </DialogHeader>
        <div
          key={
            edit?.id ??
            (buildingPlan ||
            activity ||
            page ||
            nutrition ||
            progress ||
            preferences ||
            reminders ||
            importing
              ? heading
              : "overview")
          }
          className={
            edit?.reviewPlan
              ? "flex min-h-0 flex-1 flex-col"
              : "min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6 sm:px-6"
          }
        >
          {importing ? <CoachImport botId={botId} /> : null}
          {reminders ? <CoachReminders botId={botId} onDone={back} /> : null}
          {preferences ? <CoachPlanBuilder botId={botId} mode="preferences" onDone={back} /> : null}
          {buildingPlan ? (
            <CoachPlanBuilder
              botId={botId}
              mode="build"
              onReview={({ id, revision, entry }) => {
                setBuildingPlan(false);
                setEdit({
                  id,
                  date: date || coachDate(),
                  expectedRevision: revision,
                  entry,
                  reviewPlan: true,
                });
              }}
              onManual={(input) => {
                setBuildingPlan(false);
                setEdit({
                  id: newClientId(),
                  date: date || coachDate(),
                  expectedRevision: 0,
                  entry: newCoachPlan(input),
                });
              }}
            />
          ) : null}
          {edit ? (
            <CoachEntryForm
              key={edit.id}
              botId={botId}
              initial={edit}
              activePlan={active.data}
              review={edit.reviewPlan}
              estimateMeal={estimateMeal}
              onLogMeal={reviewNew}
              onSchedule={scheduleRecipe}
              onLogPlan={reviewPlannedMeal}
              onDone={() => setEdit(undefined)}
            />
          ) : null}
          {!edit && progress ? (
            <div className="grid gap-3">
              <ToggleGroup
                aria-label={t`Date range`}
                variant="segmented"
                size="sm"
                spacing={1}
                className="grid w-56 grid-cols-2"
                value={[String(range)]}
                onValueChange={([next]) => {
                  if (next) chooseRange(next === "28" ? 28 : 7);
                }}
              >
                <ToggleGroupItem value="7">{t`7 days`}</ToggleGroupItem>
                <ToggleGroupItem value="28">{t`28 days`}</ToggleGroupItem>
              </ToggleGroup>
              {week.data && training ? (
                <section className="grid gap-2">
                  <SectionHeading>{t`Summary`}</SectionHeading>
                  <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-4 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
                    <div>
                      <dt className="text-body-sm text-muted-foreground">{t`Days logged`}</dt>
                      <dd className="text-heading2 tabular-nums">{t`${coachDaysWithEntries(week.data).length} of ${range}`}</dd>
                    </div>
                    {average ? (
                      <div>
                        <dt className="text-body-sm text-muted-foreground">{t`Average food calories`}</dt>
                        <dd className="text-heading2 tabular-nums">
                          {average.estimated ? t`≈ ${average.kcal} kcal` : t`${average.kcal} kcal`}
                        </dd>
                        <dd className="text-body-sm text-muted-foreground">
                          {average.partial
                            ? t`Logged days only. Some values are missing.`
                            : t`On days with calories logged`}
                        </dd>
                      </div>
                    ) : null}
                    {periodSteps !== null ? (
                      <div>
                        <dt className="text-body-sm text-muted-foreground">{t`Total steps`}</dt>
                        <dd className="text-heading2 tabular-nums">
                          {periodSteps.toLocaleString()}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="text-body-sm text-muted-foreground">{t`Completed workouts`}</dt>
                      <dd className="text-heading2 tabular-nums">{training.workouts}</dd>
                    </div>
                    {training.cardioMinutes ? (
                      <div>
                        <dt className="text-body-sm text-muted-foreground">{t`Cardio`}</dt>
                        <dd className="text-heading2 tabular-nums">{t`${training.cardioMinutes} min`}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {training.workouts > 0 ? (
                    <CoachProgressChart
                      points={coachWorkoutBuckets(week.data, range)}
                      metric="workouts"
                    />
                  ) : null}
                </section>
              ) : null}
              <details>
                <summary className="cursor-pointer font-medium">{t`Create report`}</summary>
                <CoachSaveReport botId={botId} through={date} days={range} />
              </details>
              <CoachExerciseRecords botId={botId} />
              {week.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
              {week.error ? <Notice tone="error">{week.error.message}</Notice> : null}
              {workoutFrom ? (
                <details>
                  <summary className="cursor-pointer font-medium">{t`Workout history`}</summary>
                  <div className="grid gap-2 pt-2">
                    {workoutHistory.isPending ? (
                      <Spinner aria-label={t`Loading workouts…`} />
                    ) : null}
                    {workoutHistory.error ? (
                      <Notice tone="error">{workoutHistory.error.message}</Notice>
                    ) : null}
                    {workoutHistory.data?.entries.length === 0 ? (
                      <p className="text-body-sm text-muted-foreground">{t`No workouts logged in this range.`}</p>
                    ) : null}
                    {workoutHistory.data?.entries.map((record) => (
                      <button
                        key={record.id}
                        type="button"
                        onClick={() => editRecord(record)}
                        className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-3 text-start hover:bg-muted"
                      >
                        <span className="grid min-w-0 gap-1">
                          <span className="truncate font-medium">{coachEntryTitle(record)}</span>
                          {record.entry.kind === "workout" ? (
                            <WorkoutVolume entry={record.entry} />
                          ) : null}
                        </span>
                        <time
                          className="shrink-0 text-body-sm text-muted-foreground"
                          dateTime={record.date}
                        >
                          {record.date}
                        </time>
                      </button>
                    ))}
                    {workoutCursor || workoutHistory.data?.cursor ? (
                      <div className="flex gap-2">
                        {workoutCursor ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setWorkoutCursor(undefined)}
                          >{t`Latest`}</Button>
                        ) : null}
                        {workoutHistory.data?.cursor ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setWorkoutCursor(workoutHistory.data?.cursor ?? undefined)
                            }
                          >{t`Older workouts`}</Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </details>
              ) : null}
              {week.data && coachDaysWithEntries(week.data).length ? (
                <section className="grid gap-2">
                  <SectionHeading>{t`Days`}</SectionHeading>
                  {coachDaysWithEntries(week.data).map((day) => (
                    <button
                      key={day.date}
                      type="button"
                      className="grid gap-1 rounded-lg border border-border p-3 text-start hover:bg-muted"
                      onClick={() => {
                        setWorkoutCursor(undefined);
                        setDate(day.date);
                        setProgress(false);
                      }}
                    >
                      <time className="font-medium" dateTime={day.date}>
                        {day.date}
                      </time>
                      <span className="flex flex-wrap gap-x-3 gap-y-1 text-body-sm text-muted-foreground">
                        {day.meals ? (
                          <span>
                            {!day.knownItems
                              ? t`Calories unknown`
                              : day.unknownItems
                                ? t`${Math.round(day.kcal)} kcal recorded, values missing`
                                : t`${Math.round(day.kcal)} kcal`}
                          </span>
                        ) : null}
                        {day.includesEstimates ? <span>{t`Includes estimates`}</span> : null}
                        {day.completedWorkouts ? (
                          <span>{t`Workouts: ${day.completedWorkouts}`}</span>
                        ) : null}
                        {day.cardioMinutes ? (
                          <span>{t`${day.cardioMinutes} min cardio`}</span>
                        ) : null}
                        {day.steps !== null ? <span>{t`${day.steps} steps`}</span> : null}
                        {day.waterMl ? <span>{t`${day.waterMl} ml water`}</span> : null}
                        {day.sleepMinutes != null ? (
                          <span>
                            {t`${Math.floor(day.sleepMinutes / 60)} h ${day.sleepMinutes % 60} min sleep`}
                          </span>
                        ) : null}
                        {day.weightKg !== null ? <span>{shown.weight(day.weightKg)}</span> : null}
                        {day.waistCm != null ? (
                          <span>{t`${shown.length(day.waistCm)} waist`}</span>
                        ) : null}
                        {day.bodyFatPercent != null ? (
                          <span>{t`${day.bodyFatPercent}% body fat`}</span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </section>
              ) : null}
            </div>
          ) : null}
          {!edit && nutrition ? (
            <CoachNutrition
              onWater={() => add("water")}
              summary={stat}
              onLog={(estimate) => add("meal", estimate)}
              onSetTarget={() => add("nutrition_target")}
              onOpen={open}
              day={{ botId, date, onEdit: editRecord, onLog: reviewPlannedMeal, onDate: setDate }}
            />
          ) : null}
          {!edit && !nutrition && !page && !progress && !reminders && !importing && !preferences ? (
            <CoachOverview
              date={date}
              setDate={setDate}
              stat={stat}
              loading={today.isPending}
              planError={active.error}
              planReady={active.isSuccess}
              planName={plan?.name}
              resume={resume}
              open={open}
              onWorkout={() => {
                if (resume) {
                  open("workout");
                  editRecord(resume);
                } else {
                  open("plan");
                  if (!plan) setBuildingPlan(true);
                }
              }}
              onNutrition={() => setNutrition(true)}
              onProgress={() => {
                setWorkoutCursor(undefined);
                setProgress(true);
              }}
              onPreferences={() => setPreferences(true)}
              onImporting={() => setImporting(true)}
              onReminders={() => setReminders(true)}
            />
          ) : null}
          {activity ? (
            <CoachActivitySession
              exercise={activity.entry}
              onReview={(seconds, reps) => {
                setEdit({
                  id: newClientId(),
                  date: date || coachDate(),
                  expectedRevision: 0,
                  entry: coachActivityEntry(activity.id, activity.entry, seconds, reps),
                });
                setActivity(undefined);
              }}
            />
          ) : null}
          {!edit && !activity && !buildingPlan && page ? (
            <div className="grid gap-4">
              {page === "plan" && plan && activePlan ? (
                <section className="grid gap-2 rounded-lg border border-border bg-card p-3">
                  <SectionHeading variant="label">{t`Active plan`}</SectionHeading>
                  <SectionHeading>{plan.name}</SectionHeading>
                  {plan.days.map((day, index) => (
                    <div key={index} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="grid">
                        <span>{day.name}</span>
                        {day.weekdays?.length ? (
                          <span className="text-body-sm text-muted-foreground">
                            {(date || coachDate()) === coachDate() &&
                            coachPlanDaysOn(plan, coachDate()).includes(index)
                              ? t`Today`
                              : day.weekdays
                                  .map((weekday) => coachWeekdayName(weekday, i18n.locale, "short"))
                                  .join(", ")}
                          </span>
                        ) : null}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={workout.pending}
                        onClick={() =>
                          workout.run({
                            id: newClientId(),
                            entry: startCoachWorkout(day, exerciseRecords.data?.exercises),
                            fromTrainingPlan: { revision: activePlan.revision, dayIndex: index },
                          })
                        }
                      >{t`Start workout`}</Button>
                    </div>
                  ))}
                  {workout.error ? <Notice tone="error">{workout.error.message}</Notice> : null}
                </section>
              ) : null}
              {page === "steps" ? (
                <section className="grid gap-2 rounded-xl border border-border p-4">
                  <SectionHeading>{t`Steps`}</SectionHeading>
                  <ToggleGroup
                    aria-label={t`Step date range`}
                    variant="segmented"
                    size="sm"
                    spacing={1}
                    className="grid w-56 grid-cols-2"
                    value={[weeklySteps ? "week" : "day"]}
                    onValueChange={([next]) => {
                      if (next) setWeeklySteps(next === "week");
                    }}
                  >
                    <ToggleGroupItem value="day">
                      {date === coachDate() ? t`Today` : date}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="week">{t`7 days`}</ToggleGroupItem>
                  </ToggleGroup>
                  {weeklySteps && week.isPending ? (
                    <Spinner aria-label={t`Loading…`} />
                  ) : (
                    <p className="text-heading2 tabular-nums">{steps ?? "—"}</p>
                  )}
                  {weeklySteps && week.error ? (
                    <Notice tone="error">{week.error.message}</Notice>
                  ) : null}
                  {weeklySteps && week.data && steps !== null ? (
                    <CoachProgressChart
                      points={week.data.days
                        .map(({ date, steps }) => ({ date, value: steps }))
                        .reverse()}
                      metric="steps"
                    />
                  ) : null}
                </section>
              ) : null}
              {page === "steps" ? (
                <CoachHealthValues botId={botId} date={date || coachDate()} />
              ) : null}
              {page === "workout" ? <CoachWorkoutTrends botId={botId} /> : null}
              {page === "check_in" ? (
                <CoachMeasurementTrends botId={botId} through={date || coachDate()} />
              ) : null}
              {page === "food" ? <CoachFindAndLog botId={botId} onLog={reviewNew} /> : null}
              {page === "recipe" ? (
                <CoachRecipeBuilder
                  showIdeas={records.data?.entries.length === 0}
                  botId={botId}
                  onDraft={reviewNew}
                />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {isCoachEditorKind(page) ? (
                  <Button
                    variant={page === "recipe" ? "secondary" : "default"}
                    onClick={() => (page === "plan" ? setBuildingPlan(true) : add(page))}
                  >
                    <Plus />
                    {representations[page].add}
                  </Button>
                ) : null}
                {page === "planned_meal" ? (
                  <Button onClick={() => open("recipe")}>{t`Choose a recipe`}</Button>
                ) : null}
                {page === "cardio" ? (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => createActivity("stopwatch")}
                    >{t`Create activity`}</Button>
                    <Button
                      variant="secondary"
                      onClick={() => createActivity("intervals")}
                    >{t`Build run intervals`}</Button>
                    <Button
                      variant="secondary"
                      onClick={() => open("route")}
                    >{t`Saved routes`}</Button>
                  </>
                ) : null}
                {page === "workout" ? (
                  <Button
                    variant="secondary"
                    onClick={() => open("plan")}
                  >{t`Open training plan`}</Button>
                ) : null}
              </div>
              {page === "cardio" ? (
                <>
                  <p className="text-body-sm text-muted-foreground">{t`Record GPS runs in the Taskilo mobile app.`}</p>
                  {setupCursor ||
                  setups.data?.cursor ||
                  setups.data?.entries.some(
                    ({ entry }) => entry.kind === "exercise" && entry.category === "cardio",
                  ) ? (
                    <section className="grid gap-2">
                      <SectionHeading>{t`Saved setups`}</SectionHeading>
                      {setups.data?.entries.map((record) => {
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
                      {setupCursor || setups.data?.cursor ? (
                        <div className="flex gap-2">
                          {setupCursor ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSetupCursor(undefined)}
                            >
                              {t`Latest setups`}
                            </Button>
                          ) : null}
                          {setups.data?.cursor ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSetupCursor(setups.data?.cursor ?? undefined)}
                            >
                              {t`Older setups`}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </section>
                  ) : null}
                  <SectionHeading>{t`Cardio history`}</SectionHeading>
                </>
              ) : null}
              {page === "exercise" ? (
                <>
                  {workout.error ? <Notice tone="error">{workout.error.message}</Notice> : null}
                  <SearchExercises
                    botId={botId}
                    starting={workout.pending}
                    onStartWorkout={(id, name) =>
                      workout.run({ id: newClientId(), entry: startCoachExercise(id, name) })
                    }
                  />
                </>
              ) : null}
              {page === "run_session" ? (
                <CoachRunSchedule botId={botId} date={date || coachDate()} onNested={onNested} />
              ) : page === "route" ? (
                <CoachRoutes botId={botId} date={date || coachDate()} onNested={onNested} />
              ) : page === "shopping_trip" ? (
                <CoachTrips botId={botId} date={date || coachDate()} />
              ) : page === "meal_template" ? (
                <CoachTemplates botId={botId} onLog={reviewNew} />
              ) : (
                <>
                  {records.isFetching && !records.data ? (
                    <Spinner aria-label={t`Loading…`} />
                  ) : null}
                  {page === "recipe" && records.data?.entries.length ? (
                    <SectionHeading>{t`Saved recipes`}</SectionHeading>
                  ) : null}
                  {!["recipe", "exercise", "steps", "food"].includes(page) &&
                  records.data?.entries.length === 0 ? (
                    <p className="text-body-sm text-muted-foreground">{t`No entries yet.`}</p>
                  ) : null}
                  <ul className="grid gap-2">
                    {records.data?.entries.map((record) => (
                      <li key={record.id}>
                        {record.entry.kind === "shopping_item" ? (
                          <CoachShoppingRow
                            botId={botId}
                            record={record}
                            onEdit={() => editRecord(record)}
                          />
                        ) : (
                          <button
                            type="button"
                            className="flex w-full items-start justify-between gap-3 rounded-lg border border-border p-3 text-start hover:bg-muted"
                            onClick={() => editRecord(record)}
                          >
                            <span className="min-w-0">
                              <span className="block font-medium">{coachEntryTitle(record)}</span>
                              <span className="block truncate text-body-sm text-muted-foreground">
                                {entrySummary(record)}
                              </span>
                              {coachImportSource(record.entry) ? (
                                <CoachHealthSource source={coachImportSource(record.entry)!} />
                              ) : null}
                              {record.entry.kind === "workout" ? (
                                <WorkoutVolume entry={record.entry} />
                              ) : null}
                              {record.entry.kind === "planned_meal" ? (
                                <span className="text-body-sm text-muted-foreground">
                                  {record.entry.loggedMealId
                                    ? t`Logged`
                                    : record.entry.prepared
                                      ? t`Cooked`
                                      : t`Planned`}
                                </span>
                              ) : null}
                              {record.entry.kind === "steps" ? (
                                <span className="text-body-sm text-muted-foreground">{t`${record.entry.steps} steps`}</span>
                              ) : null}
                              {record.entry.kind === "check_in" ? (
                                <span className="text-body-sm text-muted-foreground">
                                  {record.entry.weightKg !== null
                                    ? shown.weight(record.entry.weightKg)
                                    : record.entry.bodyFatPercent != null
                                      ? t`${record.entry.bodyFatPercent}% body fat`
                                      : record.entry.waistCm != null
                                        ? t`${shown.length(record.entry.waistCm)} waist`
                                        : null}
                                </span>
                              ) : null}
                              {record.entry.kind === "cardio" ? (
                                <span className="text-body-sm text-muted-foreground">
                                  {record.entry.reps
                                    ? t`${record.entry.reps} reps`
                                    : record.entry.minutes < 1
                                      ? t`${Math.round(record.entry.minutes * 60)} sec`
                                      : t`${Math.round(record.entry.minutes)} min`}
                                  {record.entry.kilometers === null ? null : (
                                    <span className="ms-2">
                                      {shown.distance(record.entry.kilometers)}
                                    </span>
                                  )}
                                </span>
                              ) : null}
                            </span>
                            {record.entry.kind === "pantry_item" ? (
                              record.entry.expiresOn ? (
                                <span className="text-body-sm text-muted-foreground">{t`Expires ${record.entry.expiresOn}`}</span>
                              ) : null
                            ) : record.entry.kind === "food" ||
                              record.entry.kind === "recipe" ||
                              coachEntryTitle(record) === record.date ? null : (
                              <time
                                className="shrink-0 text-body-sm text-muted-foreground"
                                dateTime={record.date}
                              >
                                {record.date}
                              </time>
                            )}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2">
                    {cursor ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCursor(undefined)}
                      >{t`Latest`}</Button>
                    ) : null}
                    {records.data?.cursor ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCursor(records.data?.cursor ?? undefined)}
                      >{t`Older entries`}</Button>
                    ) : null}
                  </div>
                </>
              )}
              {page === "shopping_item" ? (
                <CoachTripRecipes botId={botId} date={date || coachDate()} />
              ) : null}
              {page === "pantry_item" ? (
                <CoachPantryRecipes botId={botId} date={date || coachDate()} onOpen={editRecord} />
              ) : null}
            </div>
          ) : null}
          {error &&
          !edit &&
          !activity &&
          !buildingPlan &&
          !progress &&
          !reminders &&
          !importing &&
          !preferences ? (
            <Notice tone="error">{error.message}</Notice>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
