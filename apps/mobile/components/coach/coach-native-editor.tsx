import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachPayload, RpcInput } from "@rakazo/contracts";
import { COACH_ACTIVE_PLAN_ID, CoachEntry as EntrySchema } from "@rakazo/contracts";
import { changeCoachCardio, coachDate, coachImportSource } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useRef, useState } from "react";
import { Alert, Keyboard, ScrollView, Text } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { CoachUnitsProvider, useCoachUnits } from "../../lib/coach/units";
import { forgetCoachWorkout, keepCoachWorkout } from "../../lib/coach/workout-draft";
import { useMobileTokens } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { NativeCardioEnergy } from "./cardio-energy";
import { NativeCoachActivityFields } from "./coach-native-activity-fields";
import type { CoachDraftCardRef } from "./coach-native-draft-card";
import { CoachDateRow, CoachField, CoachIntervals, CoachNumber } from "./coach-native-fields";
import { NativeFoodFields, NativeTargetFields } from "./coach-native-food";
import { NativeFoodItems, NativeMealFields } from "./coach-native-meal";
import { NativeRecipeShopping } from "./coach-native-recipe-shopping";
import { NativePlanFields, NativeWorkoutFields } from "./coach-native-training";
import {
  NativeHealthImported,
  NativeMeasurementFields,
  NativeRecoveryFields,
  NativeSleepFields,
  NativeWaterFields,
} from "./coach-native-wellness";
import { CoachRoutePreview } from "./coach-route-preview";
import { NativeFoodOverview } from "./meals/coach-native-food-overview";
import { NativeRecipeScale } from "./meals/coach-native-recipe-scale";
import { NativeTemplateSave } from "./meals/coach-native-template-save";
import { CoachNativeRouteSave } from "./running/coach-native-route-save";

export interface NativeCoachDraft {
  id: string;
  date: string;
  revision: number;
  entry: CoachPayload;
  reviewPlan?: boolean;
  fromPlan?: RpcInput<"coach/save">["fromPlan"];
  /** The chat card this editor confirms, so the card shows the receipt. */
  chatDraft?: CoachDraftCardRef;
}

type NativeCoachEditorProps = {
  botId: string;
  draft: NativeCoachDraft;
  active?: CoachEntry | null;
  review?: "plan" | "water" | "meal" | "workout" | "recipe";
  estimateMeal?: boolean;
  onLogMeal?: (entry: Extract<CoachPayload, { kind: "meal" }>) => void;
  onSchedule?: (record: CoachEntry) => void;
  onLogPlan?: (record: CoachEntry) => void;
  onClose: () => void;
};

/** Opened from Today and from chat, so it reads the owner's units itself. */
export function NativeCoachEditor(props: NativeCoachEditorProps) {
  return (
    <CoachUnitsProvider botId={props.botId}>
      <Editor {...props} />
    </CoachUnitsProvider>
  );
}

function Editor({
  botId,
  draft: initial,
  active,
  review: reviewNow,
  estimateMeal = false,
  onLogMeal,
  onSchedule,
  onLogPlan,
  onClose,
}: NativeCoachEditorProps) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [edited, setDraft] = useState<NativeCoachDraft | undefined>(
    reviewNow || initial.chatDraft ? initial : undefined,
  );
  const draft = edited ?? initial;
  // Like the draft, the review stays as opened: a save whose answer was lost marks the draft
  // saved underneath, and a retry still confirms that same draft. Discarding follows the server.
  const [review] = useState(reviewNow);
  const [issue, setIssue] = useState<string>();
  const [showRecipe, setShowRecipe] = useState(false);
  const [estimatingMeal, setEstimatingMeal] = useState(
    estimateMeal && initial.entry.kind === "meal",
  );
  const { entry, revision, id, date } = draft;
  const logged = entry.kind === "planned_meal" && Boolean(entry.loggedMealId);
  const grocery = entry.kind === "shopping_item" || entry.kind === "pantry_item";
  const saved = Boolean(initial.revision) && entry === initial.entry && date === initial.date;
  // An unfinished workout stays editable while its save waits; later edits stay on top of it.
  const edits = useRef(0);
  const editsAtSend = useRef<number | null>(null);
  const latest = useRef(entry);
  latest.current = entry;
  const change = (entry: CoachPayload) => {
    if (save.pending && editsAtSend.current === null) return;
    edits.current++;
    setDraft({ ...draft, entry });
    setIssue(undefined);
    if (entry.kind === "workout" && entry.status === "in_progress")
      void bestEffort(
        "keep Coach workout on this phone",
        keepCoachWorkout({ botId, id, date, revision, entry }),
      );
  };
  const save = useSave({
    save: async (
      action:
        | { input: RpcInput<"coach/save">; checkpoint: boolean }
        | { remove: true }
        | { discard: CoachDraftCardRef },
      send,
    ) => {
      if ("remove" in action) await send("coach/remove", { botId, id, expectedRevision: revision });
      else if ("discard" in action) await send("coach/cancelDraft", { botId, ...action.discard });
      else return send("coach/save", action.input);
    },
    onSaved: (record, action) => {
      const checkpoint = "checkpoint" in action && action.checkpoint;
      const editedSince = editsAtSend.current !== null && edits.current !== editsAtSend.current;
      editsAtSend.current = null;
      const current = record && editedSince ? latest.current : record?.entry;
      if ("remove" in action || "discard" in action)
        void bestEffort("forget Coach workout", forgetCoachWorkout(botId, id));
      else if (record)
        void bestEffort(
          "keep Coach workout on this phone",
          keepCoachWorkout({
            botId,
            id: record.id,
            date: record.date,
            revision: record.revision,
            entry: current ?? record.entry,
          }),
        );
      if ((checkpoint || editedSince) && record) {
        setDraft({
          ...record,
          entry: current ?? record.entry,
          reviewPlan: draft.reviewPlan,
          chatDraft: draft.chatDraft,
        });
        return;
      }
      onClose();
    },
  });
  function commit(payload: CoachPayload, activate = false, checkpoint = false) {
    const verified = EntrySchema.safeParse({ id, date, revision: revision + 1, entry: payload });
    if (!verified.success) {
      setIssue(t`Check the required fields and enter valid values before saving.`);
      return;
    }
    setIssue(undefined);
    if (checkpoint) Keyboard.dismiss();
    const unfinishedWorkout =
      !activate &&
      verified.data.entry.kind === "workout" &&
      verified.data.entry.status === "in_progress";
    editsAtSend.current = unfinishedWorkout ? edits.current : null;
    if (unfinishedWorkout) {
      setDraft({ ...draft, entry: verified.data.entry });
      void bestEffort(
        "keep Coach workout on this phone",
        keepCoachWorkout({ botId, id, date, revision, entry: verified.data.entry, sending: true }),
      );
    }
    save.run({
      checkpoint,
      input: {
        botId,
        date,
        id: activate ? COACH_ACTIVE_PLAN_ID : id,
        expectedRevision: activate ? (active?.revision ?? 0) : revision,
        entry: verified.data.entry,
        fromPlan: draft.fromPlan,
        replacePlan: activate && active ? true : undefined,
        ...(draft.chatDraft ? { draft: draft.chatDraft } : {}),
      },
    });
  }
  const unfinished = entry.kind === "workout" && entry.status === "in_progress";
  const canActivate = entry.kind === "plan" && !entry.active && active !== undefined;
  function activatePlan() {
    if (entry.kind !== "plan" || !canActivate) return;
    const activate = () => commit({ ...entry, active: true }, true);
    if (active) {
      Alert.alert(t`Replace active plan?`, "", [
        { text: t`Cancel`, style: "cancel" },
        { text: t`Replace`, onPress: activate },
      ]);
    } else activate();
  }
  // A phone's value is changed on the phone: here it is only shown or deleted.
  const imported = coachImportSource(entry);
  const [editingFood, setEditingFood] = useState(false);
  const overview =
    saved &&
    !review &&
    !editingFood &&
    !imported &&
    (entry.kind === "recipe" || entry.kind === "meal" || entry.kind === "food")
      ? entry
      : null;
  useScreenHeader({
    title:
      entry.kind === "water" && !review
        ? revision
          ? t`Edit water`
          : t`Log water`
        : overview?.kind === "food"
          ? t`Saved food`
          : overview?.kind === "meal"
            ? t`Meal`
            : unfinished
              ? t`Workout`
              : review === "plan"
                ? t`Review plan`
                : review === "water"
                  ? t`Review water`
                  : (entry.kind === "meal" &&
                        (entry.source === "text_estimate" || entry.source === "photo_estimate")) ||
                      review === "meal" ||
                      draft.fromPlan
                    ? t`Review meal`
                    : entry.kind === "meal"
                      ? revision
                        ? t`Edit meal`
                        : t`New meal`
                      : review === "workout"
                        ? t`Review workout`
                        : review === "recipe"
                          ? t`Review recipe`
                          : entry.kind === "recipe"
                            ? t`Recipe`
                            : entry.kind === "planned_meal"
                              ? t`Planned meal`
                              : grocery
                                ? t`Item`
                                : revision
                                  ? t`Edit entry`
                                  : t`New entry`,
    action: overview
      ? { label: t`Edit`, onPress: () => setEditingFood(true) }
      : imported || estimatingMeal || logged
        ? null
        : {
            label:
              review === "plan" && canActivate
                ? t`Activate plan`
                : review === "plan"
                  ? t`Save draft`
                  : unfinished
                    ? t`Save progress`
                    : draft.fromPlan
                      ? t`Confirm and log`
                      : t`Save`,
            busy: save.pending,
            onPress: review === "plan" && canActivate ? activatePlan : () => commit(entry),
          },
  });
  function fields() {
    switch (entry.kind) {
      case "recipe":
        return (
          <>
            <CoachField
              label={t`Recipe name`}
              value={entry.name}
              maxLength={120}
              onChangeText={(name) => change({ ...entry, name })}
            />
            <CoachNumber
              label={t`Servings in recipe`}
              value={entry.servings || null}
              onChange={(servings) => change({ ...entry, servings: servings ?? 0 })}
            />
            <NativeRecipeScale recipe={entry} onScale={change} />
            <NativeFoodItems
              recipe
              servings={entry.servings}
              botId={botId}
              items={entry.items}
              onChange={(items) => change({ ...entry, items })}
            />
            <CoachField
              label={t`Cooking instructions`}
              value={entry.instructions}
              multiline
              maxLength={2000}
              onChangeText={(instructions) => change({ ...entry, instructions })}
            />
            {saved ? (
              <>
                <NativeRecipeShopping botId={botId} recipeId={id} />
                <NativeTemplateSave botId={botId} sourceId={id} />
              </>
            ) : null}
          </>
        );
      case "planned_meal":
        return (
          <>
            <SettingsGroup>
              <SettingsRow title={entry.name} value={logged ? t`Logged` : undefined} />
              {!logged ? (
                <MenuPicker
                  label={t`Status`}
                  choices={[
                    { key: "planned", label: t`Planned` },
                    { key: "prepared", label: t`Cooked` },
                  ]}
                  value={entry.prepared ? "prepared" : "planned"}
                  disabled={save.pending}
                  onChange={(value) => change({ ...entry, prepared: value === "prepared" })}
                />
              ) : null}
              <SettingsRow
                title={t`Recipe details`}
                chevron={showRecipe ? "down" : "right"}
                onPress={() => setShowRecipe(!showRecipe)}
              />
            </SettingsGroup>
            {showRecipe ? (
              <SettingsGroup label={t`Ingredients`} footer={entry.instructions}>
                {entry.items.map(({ name, portion }, index) => (
                  <SettingsRow key={index} title={name} value={portion} />
                ))}
              </SettingsGroup>
            ) : null}
            {logged ? (
              <Text style={{ color: tokens.mutedForeground }}>{t`${entry.servings} servings`}</Text>
            ) : (
              <CoachNumber
                label={t`Servings to eat`}
                value={entry.servings || null}
                onChange={(servings) => change({ ...entry, servings: servings ?? 0 })}
              />
            )}
          </>
        );
      case "food":
        return <NativeFoodFields food={entry} change={change} />;
      case "nutrition_target":
        return <NativeTargetFields target={entry} change={change} />;
      case "shopping_item":
      case "pantry_item":
        return (
          <>
            <CoachField
              label={t`Item name`}
              testID="coach-grocery-name"
              value={entry.name}
              maxLength={120}
              onChangeText={(name) => change({ ...entry, name })}
            />
            <CoachNumber
              label={t`Quantity`}
              value={entry.quantity < 0 ? null : entry.quantity}
              onChange={(quantity) => change({ ...entry, quantity: quantity ?? -1 })}
            />
            <CoachField
              label={t`Unit`}
              value={entry.unit}
              maxLength={48}
              onChangeText={(unit) => change({ ...entry, unit })}
            />
            {entry.kind === "pantry_item" ? (
              <SettingsGroup>
                {entry.expiresOn ? (
                  <>
                    <CoachDateRow
                      label={t`Expiry date`}
                      value={entry.expiresOn}
                      disabled={save.pending}
                      onChange={(expiresOn) => change({ ...entry, expiresOn })}
                    />
                    <SettingsRow
                      title={t`Remove expiry date`}
                      disabled={save.pending}
                      onPress={() => change({ ...entry, expiresOn: null })}
                    />
                  </>
                ) : (
                  <SettingsRow
                    title={t`Add expiry date`}
                    disabled={save.pending}
                    onPress={() => change({ ...entry, expiresOn: coachDate() })}
                  />
                )}
              </SettingsGroup>
            ) : (
              <SettingsGroup>
                <MenuPicker
                  label={t`Status`}
                  choices={[
                    { key: "to-buy", label: t`To buy` },
                    { key: "purchased", label: t`Purchased` },
                  ]}
                  value={entry.purchased ? "purchased" : "to-buy"}
                  disabled={save.pending}
                  onChange={(value) => change({ ...entry, purchased: value === "purchased" })}
                />
              </SettingsGroup>
            )}
          </>
        );
      case "meal":
        return (
          <>
            <NativeMealFields
              botId={botId}
              entry={entry}
              change={change}
              allowEstimate={!draft.fromPlan}
              showEstimate={estimatingMeal}
              setShowEstimate={setEstimatingMeal}
            />
            {saved ? <NativeTemplateSave botId={botId} sourceId={id} /> : null}
          </>
        );
      case "plan":
        return <NativePlanFields botId={botId} entry={entry} change={change} />;
      case "workout":
        return (
          <NativeWorkoutFields
            date={date}
            onDate={(date) => setDraft({ ...draft, date })}
            botId={botId}
            entry={entry}
            change={change}
            pending={save.pending}
            checkpoint={(next) => commit(next, false, true)}
          />
        );
      case "water":
        return <NativeWaterFields water={entry} change={change} />;
      case "recovery":
        return <NativeRecoveryFields recovery={entry} change={change} />;
      case "sleep":
        return <NativeSleepFields sleep={entry} change={change} disabled={save.pending} />;
      case "check_in":
        return (
          <>
            <NativeMeasurementFields check={entry} change={change} />
            {imported ? null : (
              <CoachField
                label={t`Notes`}
                multiline
                value={entry.notes}
                maxLength={2000}
                onChangeText={(notes) => change({ ...entry, notes })}
              />
            )}
          </>
        );
      case "steps":
        return (
          <NativeHealthImported
            source={entry.source}
            values={[{ metric: "steps", value: entry.steps }]}
          />
        );
      case "distance":
        return (
          <NativeHealthImported
            source={entry.source}
            values={[{ metric: "distance", value: entry.meters }]}
          />
        );
      case "active_energy":
        return (
          <NativeHealthImported
            source={entry.source}
            values={[{ metric: "active_energy", value: entry.kcal }]}
          />
        );
      case "cardio":
        return imported ? (
          <NativeHealthImported
            source={imported}
            values={[
              { metric: "workouts", value: entry.minutes },
              {
                metric: "distance",
                value: entry.kilometers === null ? null : entry.kilometers * 1000,
              },
            ]}
          />
        ) : (
          <>
            <NativeCardioFields botId={botId} entry={entry} change={change} />
            {saved && entry.route ? (
              <CoachNativeRouteSave
                botId={botId}
                cardio={{
                  id: initial.id,
                  date: initial.date,
                  revision: initial.revision,
                  entry: initial.entry,
                }}
              />
            ) : null}
          </>
        );
      case "exercise":
        return (
          <>
            <CoachField
              label={entry.category === "cardio" ? t`Activity name` : t`Exercise name`}
              value={entry.name}
              maxLength={120}
              onChangeText={(name) => change({ ...entry, name })}
            />
            <SettingsGroup>
              <SettingsRow
                title={t`Category`}
                value={entry.category === "strength" ? t`Strength` : t`Cardio`}
                chevron="right"
                onPress={() =>
                  Alert.alert(t`Exercise category`, "", [
                    {
                      text: t`Strength`,
                      onPress: () =>
                        change({ ...entry, category: "strength", cardioTarget: undefined }),
                    },
                    {
                      text: t`Cardio`,
                      onPress: () =>
                        change({
                          ...entry,
                          category: "cardio",
                          cardioTarget: entry.cardioTarget ?? { mode: "stopwatch" },
                        }),
                    },
                    { text: t`Cancel`, style: "cancel" },
                  ])
                }
              />
            </SettingsGroup>
            {entry.category === "cardio" ? (
              <NativeCoachActivityFields
                target={entry.cardioTarget ?? { mode: "stopwatch" }}
                onChange={(cardioTarget) => change({ ...entry, cardioTarget })}
              />
            ) : null}
            <CoachField
              label={t`Equipment`}
              value={entry.equipment}
              maxLength={120}
              onChangeText={(equipment) => change({ ...entry, equipment })}
            />
            {entry.category === "strength" ? (
              <CoachField
                label={t`Primary muscle`}
                value={entry.primaryMuscle ?? ""}
                onChangeText={(primaryMuscle) => change({ ...entry, primaryMuscle })}
                maxLength={120}
              />
            ) : null}
            <CoachField
              label={t`Instructions`}
              multiline
              value={entry.instructions}
              maxLength={2000}
              onChangeText={(instructions) => change({ ...entry, instructions })}
            />
          </>
        );
    }
  }
  const error = issue ?? (save.error ? errorText(save.error) : undefined);
  const notice = error ? (
    <Text style={{ color: tokens.destructive }} accessibilityRole="alert">
      {error}
    </Text>
  ) : null;
  if (overview)
    return (
      <NativeFoodOverview
        botId={botId}
        id={id}
        entry={overview}
        date={date}
        onLogMeal={onLogMeal}
        onSchedule={onSchedule ? () => onSchedule({ ...initial, entry: overview }) : undefined}
      />
    );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
      style={{ backgroundColor: tokens.background }}
    >
      {entry.kind === "planned_meal" ||
      entry.kind === "recipe" ||
      entry.kind === "meal" ||
      entry.kind === "food" ||
      entry.kind === "nutrition_target" ||
      entry.kind === "water" ||
      draft.fromPlan ? (
        <SettingsGroup>
          <CoachDateRow
            label={entry.kind === "nutrition_target" ? t`Starts on` : t`Date`}
            value={date}
            disabled={save.pending || logged}
            onChange={(date) => setDraft({ ...draft, date })}
          />
        </SettingsGroup>
      ) : !grocery &&
        !imported &&
        entry.kind !== "workout" &&
        entry.kind !== "plan" &&
        entry.kind !== "exercise" ? (
        <CoachField
          label={t`Date (YYYY-MM-DD)`}
          value={date}
          maxLength={10}
          editable={!save.pending && !logged}
          onChangeText={(date) => setDraft({ ...draft, date })}
        />
      ) : null}
      {review ? notice : null}
      {fields()}
      {review ? null : notice}
      <SettingsGroup>
        {revision > 0 && entry.kind === "recipe" && onSchedule ? (
          <SettingsRow
            title={t`Plan a meal`}
            disabled={!saved || save.pending}
            onPress={() => onSchedule({ ...initial, entry: initial.entry })}
          />
        ) : null}
        {revision > 0 && entry.kind === "planned_meal" && !logged && onLogPlan ? (
          <SettingsRow
            title={t`Review and log meal`}
            disabled={!saved || save.pending}
            onPress={() => onLogPlan({ ...initial, entry: initial.entry })}
          />
        ) : null}
        {canActivate ? (
          <SettingsRow
            title={review ? t`Save draft` : t`Activate plan`}
            disabled={save.pending}
            onPress={review ? () => commit(entry) : activatePlan}
          />
        ) : null}
        {unfinished ? (
          <SettingsRow
            title={t`Finish workout`}
            disabled={save.pending || !entry.sets.some((set) => set.done)}
            onPress={() => commit({ ...entry, status: "complete", restUntil: undefined })}
          />
        ) : null}
        <SettingsRow title={t`Cancel`} disabled={save.pending} onPress={onClose} />
        {reviewNow && !revision && draft.chatDraft ? (
          <SettingsRow
            title={t`Discard draft`}
            destructive
            disabled={save.pending}
            onPress={() => {
              const discard = draft.chatDraft;
              if (!discard) return;
              Alert.alert(t`Discard this draft?`, "", [
                { text: t`Cancel`, style: "cancel" },
                {
                  text: t`Discard`,
                  style: "destructive",
                  onPress: () => save.run({ discard }),
                },
              ]);
            }}
          />
        ) : null}
        {revision ? (
          <SettingsRow
            title={t`Delete entry`}
            destructive
            disabled={save.pending}
            onPress={() =>
              Alert.alert(t`Delete this entry?`, "", [
                { text: t`Cancel`, style: "cancel" },
                {
                  text: t`Delete`,
                  style: "destructive",
                  onPress: () => save.run({ remove: true }),
                },
              ])
            }
          />
        ) : null}
      </SettingsGroup>
    </ScrollView>
  );
}

function NativeCardioFields({
  botId,
  entry,
  change,
}: {
  botId: string;
  entry: Extract<CoachPayload, { kind: "cardio" }>;
  change: (entry: CoachPayload) => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [choosing, setChoosing] = useState(false);
  const custom = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "exercise" }), {
    enabled: choosing,
  });
  const choices = [
    { id: "run", name: t`Run` },
    { id: "walk", name: t`Walk` },
    { id: "cycle", name: t`Cycle` },
    ...(custom.data?.entries.flatMap(({ id, entry }) =>
      entry.kind === "exercise" && entry.category === "cardio" ? [{ id, name: entry.name }] : [],
    ) ?? []),
  ];
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          title={t`Activity`}
          value={choices.find(({ id }) => id === entry.exerciseId)?.name ?? entry.name}
          chevron={choosing ? "down" : "right"}
          onPress={() => setChoosing(!choosing)}
        />
        {choosing
          ? choices.map(({ id, name }) => (
              <SettingsRow
                key={id}
                title={name}
                onPress={() => {
                  change(changeCoachCardio(entry, { exerciseId: id, name }));
                  setChoosing(false);
                }}
              />
            ))
          : null}
      </SettingsGroup>
      <CoachField
        testID="coach-cardio-name"
        label={t`Activity name`}
        value={entry.name}
        maxLength={120}
        onChangeText={(name) => change({ ...entry, name })}
      />
      <CoachNumber
        testID="coach-cardio-duration"
        label={t`Duration (minutes)`}
        value={entry.minutes ? Number(entry.minutes.toFixed(2)) : null}
        onChange={(minutes) => change(changeCoachCardio(entry, { minutes: minutes ?? 0 }))}
      />
      {entry.route ? (
        <>
          <SettingsGroup>
            <SettingsRow title={t`GPS distance`} value={shown.distance(entry.kilometers ?? 0)} />
          </SettingsGroup>
          <CoachRoutePreview points={entry.route.points} />
        </>
      ) : (
        <CoachNumber
          testID="coach-cardio-distance"
          label={t`Distance (${shown.distanceUnit})`}
          value={entry.kilometers === null ? null : shown.distanceField(entry.kilometers)}
          onChange={(distance) =>
            change(changeCoachCardio(entry, { kilometers: shown.storeDistance(distance) }))
          }
        />
      )}
      <NativeCardioEnergy
        minutes={entry.minutes}
        kilometers={entry.kilometers}
        walking={entry.exerciseId === "walk"}
        value={entry.energy}
        onChange={(energy) => change({ ...entry, energy })}
      />
      <CoachNumber
        label={t`Effort (1 to 10)`}
        value={entry.effort ?? null}
        onChange={(effort) =>
          change({
            ...entry,
            effort: effort === null ? null : Math.min(10, Math.max(1, Math.round(effort))),
          })
        }
      />
      <CoachIntervals
        intervals={entry.intervals}
        onChange={(intervals) => change({ ...entry, intervals })}
      />
      <CoachField
        label={t`Notes`}
        multiline
        value={entry.notes}
        maxLength={2000}
        onChangeText={(notes) => change({ ...entry, notes })}
      />
    </>
  );
}
