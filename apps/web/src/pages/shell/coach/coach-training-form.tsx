import { useLingui } from "@lingui/react/macro";
import type { CoachCatalogExercise, CoachEntry } from "@rakazo/contracts";
import type { CoachPlan, CoachWorkout } from "@rakazo/core";
import {
  coachApplyLoad,
  coachExerciseMatches,
  coachLoadSuggestion,
  coachSetBeatsRecord,
  coachWarmupSets,
  coachWeekdayName,
  newCoachSet,
} from "@rakazo/core";
import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Label,
  OptionSelect,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSpaceQueries } from "../../../lib/query/query";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { useCoachUnits } from "./coach-units";
import { CoachWeekdayPicker } from "./coach-weekday-picker";
import { CoachGuidedSession } from "./workouts/coach-guided-session";
import { CoachRestTimer } from "./workouts/coach-rest-timer";
import { WorkoutSession } from "./workouts/coach-session";
import { CoachSetTimer } from "./workouts/coach-set-timer";
import { ExerciseGuide } from "./workouts/exercise-guide";

/** The target a set gets when it is switched to timed. */
const TIMED_SET_SECONDS = 30;

export function SearchExercises({
  botId,
  onChoose,
  onStartWorkout,
  starting = false,
}: {
  botId: string;
  onChoose?: (id: string, name: string) => void;
  onStartWorkout?: (id: string, name: string) => void;
  starting?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [query, setQuery] = useState("");
  const [equipment, setEquipment] = useState("");
  const [offset, setOffset] = useState(0);
  const equipmentId = useId();
  const results = useQuery({
    ...queries.coach.catalog.queryOptions({
      input: { botId, query, offset, equipment: equipment || undefined },
    }),
    placeholderData: (previous) => previous,
  });
  const custom = useQuery({
    ...queries.coach.entries.queryOptions({ input: { botId, kind: "exercise" } }),
    enabled: Boolean(onChoose),
  });
  const renderCatalog = ({ id, name, equipment, target, instructions }: CoachCatalogExercise) => (
    <li key={id} className="grid gap-2 rounded-lg border border-border p-3">
      {onChoose ? (
        <Button
          type="button"
          variant="ghost"
          className="justify-start"
          onClick={() => onChoose(id, name)}
        >
          {name}
        </Button>
      ) : (
        <p className="text-label font-medium">{name}</p>
      )}
      <span className="text-body-sm text-muted-foreground">
        <span className="block">{equipment}</span>
        <span className="block">{target}</span>
      </span>
      <details>
        <summary className="cursor-pointer text-body-sm">
          {onStartWorkout ? t`Exercise details` : t`Instructions`}
        </summary>
        <p className="mt-2 text-body-sm">{instructions.join(" ")}</p>
        {onStartWorkout ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-2"
            aria-label={t`Start workout with ${name}`}
            disabled={starting}
            onClick={() => onStartWorkout(id, name)}
          >{t`Start workout`}</Button>
        ) : null}
      </details>
    </li>
  );
  return (
    <div className="grid gap-3">
      <CoachTextField
        label={t`Search exercises`}
        type="search"
        value={query}
        onChange={(next) => {
          setQuery(next);
          setOffset(0);
        }}
        maxLength={120}
      />
      {results.data?.equipmentOptions?.length ? (
        <Field>
          <FieldLabel htmlFor={equipmentId}>{t`Equipment`}</FieldLabel>
          <OptionSelect
            id={equipmentId}
            value={equipment}
            options={[
              { label: t`All equipment`, value: "" },
              ...results.data.equipmentOptions.map((value) => ({ label: value, value })),
            ]}
            onValueChange={(value) => {
              setEquipment(value);
              setOffset(0);
            }}
          />
        </Field>
      ) : null}
      {results.error || custom.error ? (
        <Notice tone="error">{t`Could not load exercises.`}</Notice>
      ) : null}
      <ul className={onChoose ? "grid max-h-64 gap-2 overflow-auto" : "grid gap-2 sm:grid-cols-2"}>
        {custom.data?.entries.map((record: CoachEntry) =>
          onChoose &&
          record.entry.kind === "exercise" &&
          record.entry.category === "strength" &&
          (!equipment || record.entry.equipment.toLowerCase() === equipment) &&
          coachExerciseMatches(
            [record.entry.name, record.entry.primaryMuscle, record.entry.equipment],
            query,
          ) ? (
            <li key={record.id}>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  onChoose(record.id, record.entry.kind === "exercise" ? record.entry.name : "")
                }
              >
                {record.entry.name}
              </Button>
            </li>
          ) : null,
        )}
        {results.data?.exercises.map(renderCatalog)}
      </ul>
      {results.data?.exercises.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">{t`No catalog exercises found.`}</p>
      ) : null}
      <div className="flex gap-2">
        {offset ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setOffset(Math.max(0, offset - 30))}
          >{t`Previous`}</Button>
        ) : null}
        {results.data?.nextOffset != null ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setOffset(results.data?.nextOffset ?? 0)}
          >{t`Next`}</Button>
        ) : null}
      </div>
    </div>
  );
}

export function CoachPlanForm({
  botId,
  entry,
  change,
}: {
  botId: string;
  entry: CoachPlan;
  change: (value: CoachPlan) => void;
}) {
  const { t, i18n } = useLingui();
  const [selectedDay, setSelectedDay] = useState(entry.days[0]?.name ? -1 : 0);
  const [move, setMove] = useState(-1);
  const [searchDay, setSearchDay] = useState<number | null>(null);
  const changeDay = (index: number, value: Partial<CoachPlan["days"][number]>) =>
    change({
      ...entry,
      days: entry.days.map((day, dayIndex) => (dayIndex === index ? { ...day, ...value } : day)),
    });
  return (
    <FieldGroup>
      <CoachTextField
        label={t`Plan name`}
        value={entry.name}
        onChange={(name) => change({ ...entry, name })}
        maxLength={120}
      />
      <CoachTextField
        label={t`Goal`}
        value={entry.goal}
        onChange={(goal) => change({ ...entry, goal })}
        maxLength={2000}
      />
      <CoachTextField
        label={t`Available equipment`}
        value={entry.equipment}
        onChange={(equipment) => change({ ...entry, equipment })}
        maxLength={120}
      />
      {entry.days.map((day, index) => {
        const expanded = selectedDay === index;
        const when = day.weekdays?.length
          ? day.weekdays.map((day) => coachWeekdayName(day, i18n.locale, "short")).join(", ")
          : t`Any day`;
        const summary = t`${day.exercises.length} exercises, ${day.minutes} min`;
        const toggle = () => {
          setSelectedDay(expanded ? -1 : index);
          setMove(-1);
          setSearchDay(null);
        };
        return (
          <fieldset key={index} className="grid gap-3 rounded-lg border border-border p-3">
            <button
              type="button"
              className="flex items-center justify-between gap-2 text-start"
              aria-expanded={expanded}
              onClick={toggle}
            >
              <span className="grid gap-1">
                <span className="font-medium">{day.name || t`Day ${index + 1}`}</span>
                <span className="text-body-sm text-muted-foreground">{summary}</span>
              </span>
              <span className="text-body-sm">{when}</span>
            </button>
            {expanded ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <CoachTextField
                    label={t`Training day`}
                    value={day.name}
                    onChange={(name) => changeDay(index, { name })}
                    maxLength={120}
                  />
                  <CoachNumberField
                    label={t`Session length (minutes)`}
                    value={day.minutes || null}
                    step={1}
                    min={1}
                    onChange={(minutes) => changeDay(index, { minutes: minutes ?? 0 })}
                  />
                </div>
                <CoachWeekdayPicker
                  label={t`Days`}
                  groupLabel={t`Days for ${day.name || t`this session`}`}
                  value={day.weekdays ?? []}
                  onChange={(weekdays) =>
                    changeDay(index, { weekdays: weekdays.length ? weekdays : undefined })
                  }
                />
                {day.exercises.map((exercise, exerciseIndex) => {
                  const adjust = (patch: Partial<typeof exercise>) =>
                    changeDay(index, {
                      exercises: day.exercises.map((item, at) =>
                        at === exerciseIndex ? { ...item, ...patch } : item,
                      ),
                    });
                  return (
                    <div key={exerciseIndex} className="grid gap-2 border-t border-border pt-3">
                      <button
                        type="button"
                        className="flex justify-between gap-3 text-start"
                        aria-expanded={move === exerciseIndex}
                        onClick={() => setMove(move === exerciseIndex ? -1 : exerciseIndex)}
                      >
                        <span>{exercise.exerciseName}</span>
                        <span className="whitespace-nowrap text-muted-foreground">
                          {exercise.sets} × {exercise.reps}
                        </span>
                      </button>
                      {move === exerciseIndex ? (
                        <>
                          <div className="grid grid-cols-3 items-end gap-2">
                            <CoachNumberField
                              label={t`Sets`}
                              value={exercise.sets || null}
                              min={1}
                              step={1}
                              onChange={(sets) => adjust({ sets: sets ?? 0 })}
                            />
                            <CoachNumberField
                              label={t`Reps`}
                              value={exercise.reps || null}
                              min={1}
                              step={1}
                              onChange={(reps) => adjust({ reps: reps ?? 0 })}
                            />
                            <CoachNumberField
                              label={t`Rest (seconds)`}
                              value={exercise.restSeconds}
                              step={1}
                              onChange={(restSeconds) => adjust({ restSeconds: restSeconds ?? 0 })}
                            />
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setMove(-1);
                              changeDay(index, {
                                exercises: day.exercises.filter((_, at) => exerciseIndex !== at),
                              });
                            }}
                          >{t`Remove exercise`}</Button>
                          <ExerciseGuide
                            key={exercise.exerciseId}
                            botId={botId}
                            exerciseId={exercise.exerciseId}
                            name={exercise.exerciseName}
                          />
                        </>
                      ) : null}
                    </div>
                  );
                })}
                {searchDay === index ? (
                  <SearchExercises
                    botId={botId}
                    onChoose={(exerciseId, exerciseName) => {
                      changeDay(index, {
                        exercises: [
                          ...day.exercises,
                          { exerciseId, exerciseName, sets: 3, reps: 10, restSeconds: 60 },
                        ],
                      });
                      setSearchDay(null);
                    }}
                  />
                ) : day.exercises.length < 30 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setSearchDay(index)}
                  >{t`Add exercise`}</Button>
                ) : null}
                {entry.days.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setSearchDay(null);
                      change({ ...entry, days: entry.days.filter((_, at) => index !== at) });
                    }}
                  >{t`Remove training day`}</Button>
                ) : null}
              </>
            ) : null}
          </fieldset>
        );
      })}
      {entry.days.length < 7 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setSelectedDay(entry.days.length);
            setMove(-1);
            change({ ...entry, days: [...entry.days, { name: "", minutes: 0, exercises: [] }] });
          }}
        >{t`Add training day`}</Button>
      ) : null}
    </FieldGroup>
  );
}

export function CoachWorkoutForm({
  botId,
  entry,
  change,
  checkpoint,
  pending,
  date,
  onDate,
}: {
  botId: string;
  entry: CoachWorkout;
  date: string;
  onDate: (date: string) => void;
  change: (value: CoachWorkout) => void;
  checkpoint: (value: CoachWorkout) => void;
  pending: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [searching, setSearching] = useState(false);
  const [guided, setGuided] = useState<"warmup" | "cooldown">();
  const inProgress = entry.status === "in_progress";
  const withWarmups = coachWarmupSets(entry);
  const doneSets = entry.sets.filter((set) => set.done).length;
  const queries = useSpaceQueries();
  const records = useQuery({
    ...queries.coach.exerciseRecords.queryOptions({ input: { botId } }),
    enabled: inProgress,
  });
  const recordFor = (exerciseId: string) =>
    records.data?.exercises.find((record) => record.exerciseId === exerciseId);
  const update = (index: number, patch: Partial<CoachWorkout["sets"][number]>) =>
    change({
      ...entry,
      sets: entry.sets.map((set, at) => (at === index ? { ...set, ...patch } : set)),
    });
  return (
    <FieldGroup>
      <WorkoutSession
        botId={botId}
        entry={entry}
        change={change}
        date={date}
        onDate={onDate}
        pending={pending}
        submit={inProgress ? checkpoint : change}
        tools={
          <>
            {guided ? (
              <CoachGuidedSession kind={guided} onDone={() => setGuided(undefined)} />
            ) : inProgress &&
              entry.sets.length > 0 &&
              (doneSets === 0 || doneSets === entry.sets.length) ? (
              <div className="flex flex-wrap gap-2">
                {doneSets === 0 ? (
                  <>
                    <Button type="button" variant="secondary" onClick={() => setGuided("warmup")}>
                      {t`Warm up`}
                    </Button>
                    {withWarmups.sets.length <= 600 &&
                    withWarmups.sets.length > entry.sets.length ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => change(withWarmups)}
                      >{t`Add warm-up sets`}</Button>
                    ) : null}
                  </>
                ) : (
                  <Button type="button" variant="secondary" onClick={() => setGuided("cooldown")}>
                    {t`Cool down`}
                  </Button>
                )}
              </div>
            ) : null}
            {inProgress && entry.restUntil ? (
              <CoachRestTimer
                until={entry.restUntil}
                pending={pending}
                onChange={(restUntil) => checkpoint({ ...entry, restUntil })}
              />
            ) : null}
          </>
        }
        renderSet={(index) => {
          const set = entry.sets[index];
          if (!set) return null;
          const record = inProgress ? recordFor(set.exerciseId) : undefined;
          const suggested =
            entry.sets.findIndex((item) => item.exerciseId === set.exerciseId) === index
              ? coachLoadSuggestion(entry, record)
              : null;
          return (
            <fieldset key={index} className="grid gap-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-body-sm">
                {t`Set ${index + 1}`}{" "}
                <span className="text-muted-foreground">{set.exerciseName}</span>
                {records.data && coachSetBeatsRecord(set, record) ? (
                  <span className="ms-2 text-success">{t`New record`}</span>
                ) : null}
              </legend>
              {suggested ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="justify-self-start"
                  disabled={pending}
                  onClick={() => change(coachApplyLoad(entry, set.exerciseId, suggested))}
                >{t`Use suggested ${shown.weight(suggested)}`}</Button>
              ) : null}
              <div className={timed(set) ? "grid grid-cols-3 gap-3" : "grid grid-cols-2 gap-3"}>
                {timed(set) ? (
                  <>
                    <CoachNumberField
                      label={t`Seconds`}
                      value={set.seconds ?? null}
                      step={1}
                      onChange={(seconds) =>
                        update(index, {
                          seconds: seconds
                            ? Math.min(3600, Math.max(1, Math.round(seconds)))
                            : undefined,
                          done: seconds ? set.done : false,
                        })
                      }
                    />
                    <CoachNumberField
                      label={t`Target seconds`}
                      value={set.plannedSeconds ?? null}
                      step={1}
                      onChange={(seconds) =>
                        update(index, {
                          plannedSeconds: seconds
                            ? Math.min(3600, Math.max(1, Math.round(seconds)))
                            : undefined,
                        })
                      }
                    />
                  </>
                ) : (
                  <CoachNumberField
                    label={
                      set.plannedReps ? t`Actual reps (target ${set.plannedReps})` : t`Actual reps`
                    }
                    value={set.reps || null}
                    step={1}
                    onChange={(reps) =>
                      update(index, { reps: reps ?? 0, done: reps ? set.done : false })
                    }
                  />
                )}
                <CoachNumberField
                  label={t`Load (${shown.weightUnit})`}
                  value={set.kg === null ? null : shown.weightField(set.kg)}
                  onChange={(load) => update(index, { kg: shown.storeWeight(load) })}
                />
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid gap-3">
                  <Label>
                    <Checkbox
                      checked={Boolean(set.warmup)}
                      disabled={pending}
                      onCheckedChange={(warmup) => update(index, { warmup: warmup || undefined })}
                    />
                    {t`Warm-up set`}
                  </Label>
                  <Label>
                    <Checkbox
                      checked={timed(set)}
                      disabled={pending}
                      onCheckedChange={(on) =>
                        update(
                          index,
                          on
                            ? { reps: 0, done: false, plannedSeconds: TIMED_SET_SECONDS }
                            : { seconds: undefined, plannedSeconds: undefined, done: false },
                        )
                      }
                    />
                    {t`Timed set`}
                  </Label>
                </div>
                {inProgress && timed(set) && !set.done ? (
                  <CoachSetTimer
                    plannedSeconds={set.plannedSeconds}
                    disabled={pending}
                    onStop={(seconds) => update(index, { seconds })}
                  />
                ) : null}
                {set.done && set.restSeconds && entry.status === "in_progress" ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      checkpoint({
                        ...entry,
                        restUntil: Date.now() + (set.restSeconds ?? 0) * 1000,
                      })
                    }
                  >{t`Start ${set.restSeconds}s rest`}</Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t`Remove set ${index + 1}`}
                  className="ms-auto text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:bg-destructive/20 dark:hover:bg-destructive/20 dark:active:bg-destructive/30"
                  onClick={() =>
                    change({ ...entry, sets: entry.sets.filter((_, at) => at !== index) })
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              {set.done && !set.warmup && !timed(set) ? (
                <div className="grid grid-cols-2 gap-3">
                  <CoachNumberField
                    label={t`Reps left in reserve`}
                    value={set.repsInReserve ?? null}
                    step={1}
                    onChange={(left) =>
                      update(index, {
                        repsInReserve:
                          left === null ? null : Math.min(10, Math.max(0, Math.round(left))),
                      })
                    }
                  />
                </div>
              ) : null}
            </fieldset>
          );
        }}
      />
      {entry.sets.length < 600 ? (
        <Button type="button" variant="secondary" onClick={() => setSearching(!searching)}>
          {searching ? t`Cancel search` : t`Add set`}
        </Button>
      ) : null}
      {searching ? (
        <SearchExercises
          botId={botId}
          onChoose={(id, name) => {
            change({ ...entry, sets: [...entry.sets, newCoachSet(id, name)] });
            setSearching(false);
          }}
        />
      ) : null}
    </FieldGroup>
  );
}

function timed(set: CoachWorkout["sets"][number]) {
  return set.seconds !== undefined || set.plannedSeconds !== undefined;
}
