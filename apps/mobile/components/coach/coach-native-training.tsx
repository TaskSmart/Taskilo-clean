import { useLingui } from "@lingui/react/macro";
import type { CoachPlan, CoachWorkout } from "@rakazo/core";
import {
  coachApplyLoad,
  coachExerciseMatches,
  coachLoadSuggestion,
  coachSetAmount,
  coachSetBeatsRecord,
  coachWarmupSets,
  coachWeekdayName,
  newCoachSet,
} from "@rakazo/core";
import { useState } from "react";
import { View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { useCoachUnits } from "../../lib/coach/units";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { CoachField, CoachNumber } from "./coach-native-fields";
import { NativeWeekdayPicker } from "./coach-native-weekdays";
import { CoachNativeGuidedSession } from "./workouts/coach-native-guided-session";
import { CoachNativeRestTimer } from "./workouts/coach-native-rest-timer";
import { NativeSession } from "./workouts/coach-native-session";
import { CoachNativeSetTimer } from "./workouts/coach-native-set-timer";
import { NativeGuide } from "./workouts/native-guide";

/** The target a set gets when it is switched to timed. */
const TIMED_SET_SECONDS = 30;

function timed(set: CoachWorkout["sets"][number]) {
  return set.seconds !== undefined || set.plannedSeconds !== undefined;
}

function wholeSeconds(seconds: number | null) {
  return seconds ? Math.min(3600, Math.max(1, Math.round(seconds))) : undefined;
}

export function ExerciseSearch({
  botId,
  onPick,
  onStartWorkout,
  starting = false,
}: {
  botId: string;
  onPick?: (id: string, name: string) => void;
  onStartWorkout?: (id: string, name: string) => void;
  starting?: boolean;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [equipment, setEquipment] = useState("");
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const catalog = useScreenQuery({
    ...rpcQuery("coach/catalog", { botId, query, offset, equipment: equipment || undefined }),
    placeholderData: (previous) => previous,
  });
  const custom = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "exercise" }), {
    enabled: Boolean(onPick),
  });
  const typed = query.trim().slice(0, 115);
  return (
    <>
      <CoachField
        label={t`Search exercises`}
        value={query}
        maxLength={120}
        onChangeText={(text) => {
          setQuery(text);
          setOffset(0);
        }}
      />
      {catalog.data?.equipmentOptions?.length ? (
        <SettingsGroup>
          <MenuPicker
            label={t`Equipment`}
            value={equipment}
            choices={[
              { label: t`All equipment`, key: "" },
              ...catalog.data.equipmentOptions.map((key) => ({ label: key, key })),
            ]}
            onChange={(value) => {
              setEquipment(value);
              setOffset(0);
            }}
          />
        </SettingsGroup>
      ) : null}
      <SettingsGroup>
        {custom.data?.entries.map((record) => {
          const { entry } = record;
          return onPick &&
            entry.kind === "exercise" &&
            entry.category === "strength" &&
            (!equipment || entry.equipment.toLowerCase() === equipment) &&
            coachExerciseMatches([entry.name, entry.primaryMuscle, entry.equipment], query) ? (
            <SettingsRow
              key={record.id}
              title={entry.name}
              onPress={() => onPick(record.id, entry.name)}
            />
          ) : null;
        })}
        {catalog.data?.exercises.flatMap(({ id, name, equipment, target, instructions }) => [
          <SettingsRow
            key={id}
            title={name}
            detail={
              expanded === id
                ? instructions.join(" ")
                : [equipment, target].filter(Boolean).join("\n")
            }
            chevron={onPick ? "right" : expanded === id ? "down" : "right"}
            accessibilityState={onPick ? undefined : { expanded: expanded === id }}
            onPress={() =>
              onPick ? onPick(id, name) : setExpanded(expanded === id ? undefined : id)
            }
          />,
          expanded === id && onStartWorkout ? (
            <SettingsRow
              key={`${id}-workout`}
              title={t`Start workout`}
              accessibilityLabel={t`Start workout with ${name}`}
              chevron="right"
              disabled={starting}
              onPress={() => onStartWorkout(id, name)}
            />
          ) : null,
        ])}
        {catalog.error ? (
          <SettingsRow title={t`Could not load exercises`} detail={errorText(catalog.error)} />
        ) : null}
        {catalog.error && onPick && typed ? (
          // Offline, a typed name is kept as it is; the server files it under the catalog
          // exercise of that name, or one id per name, when the workout is saved.
          <SettingsRow title={t`Add ${typed}`} onPress={() => onPick(`name:${typed}`, typed)} />
        ) : null}
        {catalog.data?.exercises.length === 0 ? (
          <SettingsRow title={t`No catalog exercises found`} />
        ) : null}
        {offset ? (
          <SettingsRow title={t`Previous`} onPress={() => setOffset(Math.max(0, offset - 30))} />
        ) : null}
        {catalog.data?.nextOffset != null ? (
          <SettingsRow title={t`Next`} onPress={() => setOffset(catalog.data?.nextOffset ?? 0)} />
        ) : null}
      </SettingsGroup>
    </>
  );
}

export function NativePlanFields({
  botId,
  entry,
  change,
}: {
  botId: string;
  entry: CoachPlan;
  change: (entry: CoachPlan) => void;
}) {
  const { t, i18n } = useLingui();
  const [selectedDay, setSelectedDay] = useState(entry.days[0]?.name ? -1 : 0);
  const [move, setMove] = useState(-1);
  const [searchDay, setSearchDay] = useState<number>();
  function updateDay(index: number, patch: Partial<CoachPlan["days"][number]>) {
    change({
      ...entry,
      days: entry.days.map((day, at) => (at === index ? { ...day, ...patch } : day)),
    });
  }
  return (
    <>
      <CoachField
        label={t`Plan name`}
        value={entry.name}
        maxLength={120}
        onChangeText={(name) => change({ ...entry, name })}
      />
      <CoachField
        label={t`Goal`}
        value={entry.goal}
        maxLength={2000}
        onChangeText={(goal) => change({ ...entry, goal })}
      />
      <CoachField
        label={t`Available equipment`}
        value={entry.equipment}
        maxLength={120}
        onChangeText={(equipment) => change({ ...entry, equipment })}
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
          setSearchDay(undefined);
        };
        return (
          <View key={index} style={{ gap: 12 }}>
            <SettingsGroup>
              <SettingsRow
                title={day.name || t`Day ${index + 1}`}
                detail={summary}
                value={when}
                chevron={expanded ? "down" : "right"}
                accessibilityState={{ expanded }}
                onPress={toggle}
              />
            </SettingsGroup>
            {expanded ? (
              <>
                <CoachField
                  label={t`Training day`}
                  value={day.name}
                  maxLength={120}
                  onChangeText={(name) => updateDay(index, { name })}
                />
                <CoachNumber
                  label={t`Duration (minutes)`}
                  value={day.minutes || null}
                  onChange={(minutes) => updateDay(index, { minutes: minutes ?? 0 })}
                />
                <NativeWeekdayPicker
                  sessionName={day.name}
                  value={day.weekdays ?? []}
                  onChange={(weekdays) =>
                    updateDay(index, { weekdays: weekdays.length ? weekdays : undefined })
                  }
                />
                {day.exercises.map((exercise, exerciseIndex) => {
                  const adjust = (patch: Partial<typeof exercise>) =>
                    updateDay(index, {
                      exercises: day.exercises.map((item, at) =>
                        at === exerciseIndex ? { ...item, ...patch } : item,
                      ),
                    });
                  return (
                    <View key={exerciseIndex}>
                      <SettingsGroup>
                        <SettingsRow
                          title={exercise.exerciseName}
                          value={`${exercise.sets} × ${exercise.reps}`}
                          chevron={move === exerciseIndex ? "down" : "right"}
                          onPress={() => setMove(move === exerciseIndex ? -1 : exerciseIndex)}
                        />
                      </SettingsGroup>
                      {move === exerciseIndex ? (
                        <>
                          <SettingsGroup>
                            <SettingsRow
                              title={t`Remove exercise`}
                              destructive
                              onPress={() => {
                                setMove(-1);
                                updateDay(index, {
                                  exercises: day.exercises.filter((_, at) => at !== exerciseIndex),
                                });
                              }}
                            />
                          </SettingsGroup>
                          <CoachNumber
                            label={t`Sets`}
                            value={exercise.sets || null}
                            onChange={(sets) => adjust({ sets: sets ?? 0 })}
                          />
                          <CoachNumber
                            label={t`Reps`}
                            value={exercise.reps || null}
                            onChange={(reps) => adjust({ reps: reps ?? 0 })}
                          />
                          <CoachNumber
                            label={t`Rest (seconds)`}
                            value={exercise.restSeconds}
                            onChange={(restSeconds) => adjust({ restSeconds: restSeconds ?? 0 })}
                          />
                          <NativeGuide
                            key={exercise.exerciseId}
                            botId={botId}
                            exerciseId={exercise.exerciseId}
                            name={exercise.exerciseName}
                          />
                        </>
                      ) : null}
                    </View>
                  );
                })}
                {searchDay === index ? (
                  <ExerciseSearch
                    botId={botId}
                    onPick={(exerciseId, exerciseName) => {
                      updateDay(index, {
                        exercises: [
                          ...day.exercises,
                          { exerciseId, exerciseName, sets: 3, reps: 10, restSeconds: 60 },
                        ],
                      });
                      setSearchDay(undefined);
                    }}
                  />
                ) : null}
                <SettingsGroup>
                  {searchDay !== index && day.exercises.length < 30 ? (
                    <SettingsRow title={t`Add exercise`} onPress={() => setSearchDay(index)} />
                  ) : null}
                  {searchDay === index ? (
                    <SettingsRow title={t`Cancel search`} onPress={() => setSearchDay(undefined)} />
                  ) : null}
                  {entry.days.length > 1 ? (
                    <SettingsRow
                      title={t`Remove training day`}
                      destructive
                      onPress={() => {
                        setSearchDay(undefined);
                        change({ ...entry, days: entry.days.filter((_, at) => at !== index) });
                      }}
                    />
                  ) : null}
                </SettingsGroup>
              </>
            ) : null}
          </View>
        );
      })}
      {entry.days.length < 7 ? (
        <SettingsGroup>
          <SettingsRow
            title={t`Add training day`}
            onPress={() => {
              setSelectedDay(entry.days.length);
              setMove(-1);
              change({ ...entry, days: [...entry.days, { name: "", minutes: 0, exercises: [] }] });
            }}
          />
        </SettingsGroup>
      ) : null}
    </>
  );
}

export function NativeWorkoutFields({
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
  change: (entry: CoachWorkout) => void;
  checkpoint: (entry: CoachWorkout) => void;
  pending: boolean;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [searching, setSearching] = useState(false);
  const [guided, setGuided] = useState<"warmup" | "cooldown">();
  const inProgress = entry.status === "in_progress";
  const withWarmups = coachWarmupSets(entry);
  const doneSets = entry.sets.filter((set) => set.done).length;
  const records = useScreenQuery(rpcQuery("coach/exerciseRecords", { botId }), {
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
    <>
      <NativeSession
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
              <CoachNativeGuidedSession kind={guided} onDone={() => setGuided(undefined)} />
            ) : inProgress && entry.sets.length > 0 && doneSets === 0 ? (
              <SettingsGroup>
                <SettingsRow title={t`Warm up`} onPress={() => setGuided("warmup")} />
                {withWarmups.sets.length <= 600 && withWarmups.sets.length > entry.sets.length ? (
                  <SettingsRow
                    title={t`Add warm-up sets`}
                    disabled={pending}
                    onPress={() => change(withWarmups)}
                  />
                ) : null}
              </SettingsGroup>
            ) : inProgress && entry.sets.length > 0 && doneSets === entry.sets.length ? (
              <SettingsGroup>
                <SettingsRow title={t`Cool down`} onPress={() => setGuided("cooldown")} />
              </SettingsGroup>
            ) : null}
            {inProgress && entry.restUntil ? (
              <CoachNativeRestTimer
                until={entry.restUntil}
                pending={pending}
                onChange={(restUntil) => checkpoint({ ...entry, restUntil })}
              />
            ) : null}
          </>
        }
        renderSet={(index, toggleDone) => {
          const set = entry.sets[index];
          if (!set) return null;
          const record = inProgress ? recordFor(set.exerciseId) : undefined;
          const suggested =
            entry.sets.findIndex((item) => item.exerciseId === set.exerciseId) === index
              ? coachLoadSuggestion(entry, record)
              : null;
          return (
            <View key={index} style={{ gap: 10 }}>
              <SettingsGroup label={t`Set ${index + 1}`}>
                <SettingsRow
                  title={set.exerciseName}
                  value={
                    records.data && coachSetBeatsRecord(set, record) ? t`New record` : undefined
                  }
                />
                {suggested ? (
                  <SettingsRow
                    title={t`Use suggested ${shown.weight(suggested)}`}
                    disabled={pending}
                    onPress={() => change(coachApplyLoad(entry, set.exerciseId, suggested))}
                  />
                ) : null}
                <SettingsRow
                  title={set.done ? t`Set completed` : t`Complete set`}
                  disabled={!coachSetAmount(set) || pending}
                  onPress={toggleDone}
                />
                {inProgress && timed(set) && !set.done ? (
                  <CoachNativeSetTimer
                    plannedSeconds={set.plannedSeconds}
                    disabled={pending}
                    onStop={(seconds) => update(index, { seconds })}
                  />
                ) : null}
                {set.done && set.restSeconds && inProgress ? (
                  <SettingsRow
                    title={t`Start ${set.restSeconds}s rest`}
                    disabled={pending}
                    onPress={() =>
                      checkpoint({
                        ...entry,
                        restUntil: Date.now() + (set.restSeconds ?? 0) * 1000,
                      })
                    }
                  />
                ) : null}
              </SettingsGroup>
              {timed(set) ? (
                <>
                  <CoachNumber
                    label={t`Seconds`}
                    value={set.seconds ?? null}
                    onChange={(seconds) =>
                      update(index, {
                        seconds: wholeSeconds(seconds),
                        done: seconds ? set.done : false,
                      })
                    }
                  />
                  <CoachNumber
                    label={t`Target seconds`}
                    value={set.plannedSeconds ?? null}
                    onChange={(seconds) => update(index, { plannedSeconds: wholeSeconds(seconds) })}
                  />
                </>
              ) : (
                <CoachNumber
                  label={
                    set.plannedReps ? t`Actual reps (target ${set.plannedReps})` : t`Actual reps`
                  }
                  value={set.reps || null}
                  onChange={(reps) =>
                    update(index, { reps: reps ?? 0, done: reps ? set.done : false })
                  }
                />
              )}
              <CoachNumber
                label={t`Load (${shown.weightUnit})`}
                value={set.kg === null ? null : shown.weightField(set.kg)}
                onChange={(load) => update(index, { kg: shown.storeWeight(load) })}
              />
              <SettingsGroup>
                <SettingsSwitch
                  label={t`Warm-up set`}
                  value={Boolean(set.warmup)}
                  disabled={pending}
                  onChange={(warmup) => update(index, { warmup: warmup || undefined })}
                />
                <SettingsSwitch
                  label={t`Timed set`}
                  value={timed(set)}
                  disabled={pending}
                  onChange={(on) =>
                    update(
                      index,
                      on
                        ? { reps: 0, done: false, plannedSeconds: TIMED_SET_SECONDS }
                        : { seconds: undefined, plannedSeconds: undefined, done: false },
                    )
                  }
                />
              </SettingsGroup>
              {set.done && !set.warmup && !timed(set) ? (
                <CoachNumber
                  label={t`Reps left in reserve`}
                  value={set.repsInReserve ?? null}
                  onChange={(left) =>
                    update(index, {
                      repsInReserve:
                        left === null ? null : Math.min(10, Math.max(0, Math.round(left))),
                    })
                  }
                />
              ) : null}
              <SettingsGroup>
                <SettingsRow
                  title={t`Remove set`}
                  destructive
                  onPress={() =>
                    change({ ...entry, sets: entry.sets.filter((_, at) => at !== index) })
                  }
                />
              </SettingsGroup>
            </View>
          );
        }}
      />
      {entry.sets.length < 600 ? (
        <SettingsGroup>
          <SettingsRow
            title={searching ? t`Cancel search` : t`Add set`}
            onPress={() => setSearching(!searching)}
          />
        </SettingsGroup>
      ) : null}
      {searching ? (
        <ExerciseSearch
          botId={botId}
          onPick={(id, name) => {
            change({ ...entry, sets: [...entry.sets, newCoachSet(id, name)] });
            setSearching(false);
          }}
        />
      ) : null}
    </>
  );
}
