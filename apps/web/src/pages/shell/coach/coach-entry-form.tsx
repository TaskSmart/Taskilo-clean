import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachPayload, RpcInput } from "@rakazo/contracts";
import { COACH_ACTIVE_PLAN_ID, CoachEntry as EntrySchema } from "@rakazo/contracts";
import { changeCoachCardio, coachImportSource, coachRouteDrawing } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { CoachCardioEnergy } from "./cardio-energy";
import { CoachActivityFields } from "./coach-activity-form";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachFoodFields } from "./coach-food-search";
import { CoachHealthImported } from "./coach-health-values";
import { CoachFoodItems, CoachMealForm } from "./coach-meal-form";
import { CoachTargetFields } from "./coach-nutrition";
import { CoachRecipeShopping } from "./coach-recipe-shopping";
import { CoachPlanForm, CoachWorkoutForm } from "./coach-training-form";
import { CoachUnitsProvider, useCoachUnits } from "./coach-units";
import {
  CoachMeasurementFields,
  CoachRecoveryFields,
  CoachSleepFields,
  CoachWaterFields,
} from "./coach-wellness";
import { CoachFoodOverview } from "./meals/coach-food-overview";
import { CoachRecipeScale } from "./meals/coach-recipe-scale";
import { CoachTemplateSave } from "./meals/coach-template-save";
import { CoachRouteSave } from "./running/coach-route-save";

export type CoachDraftRef = { messageId: string; draftId: string };

export interface CoachEditor {
  id: string;
  date: string;
  expectedRevision: number;
  entry: CoachPayload;
  reviewPlan?: boolean;
  fromPlan?: RpcInput<"coach/save">["fromPlan"];
  /** The chat card this editor confirms, so the card shows the receipt. */
  chatDraft?: CoachDraftRef;
}

type CoachEntryFormProps = {
  botId: string;
  initial: CoachEditor;
  activePlan?: CoachEntry | null;
  review?: boolean;
  estimateMeal?: boolean;
  onLogMeal?: (entry: Extract<CoachPayload, { kind: "meal" }>) => void;
  onSchedule?: (record: CoachEntry) => void;
  onLogPlan?: (record: CoachEntry) => void;
  onDone: () => void;
};

/** Opened from Today and from chat, so it reads the owner's units itself. */
export function CoachEntryForm(props: CoachEntryFormProps) {
  return (
    <CoachUnitsProvider botId={props.botId}>
      <EntryForm {...props} />
    </CoachUnitsProvider>
  );
}

function EntryForm({
  botId,
  initial,
  activePlan,
  review = false,
  estimateMeal = false,
  onLogMeal,
  onSchedule,
  onLogPlan,
  onDone,
}: CoachEntryFormProps) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // Follow a refreshed record until the first edit. Keep unsaved changes on their original revision.
  const [edited, setDraft] = useState<CoachEditor | undefined>(
    review || initial.chatDraft ? initial : undefined,
  );
  const draft = edited ?? initial;
  const [issue, setIssue] = useState<string>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [activationRevision, setActivationRevision] = useState<number>();
  const [estimatingMeal, setEstimatingMeal] = useState(
    estimateMeal && initial.entry.kind === "meal",
  );
  const [editingFood, setEditingFood] = useState(false);
  const categoryId = useId();
  const { entry } = draft;
  const logged = entry.kind === "planned_meal" && Boolean(entry.loggedMealId);
  const grocery = entry.kind === "shopping_item" || entry.kind === "pantry_item";
  const saved =
    initial.expectedRevision > 0 && entry === initial.entry && draft.date === initial.date;
  const change = (value: CoachPayload) => {
    if (write.pending) return;
    setDraft({ ...draft, entry: value });
    setIssue(undefined);
  };
  const write = useSave({
    save: (
      action:
        | { operation: "save"; input: RpcInput<"coach/save">; checkpoint: boolean }
        | { operation: "remove" }
        | { operation: "discard"; card: CoachDraftRef },
      rpc,
    ) =>
      action.operation === "save"
        ? rpc.coach.save(action.input)
        : action.operation === "discard"
          ? rpc.coach.cancelDraft({ botId, ...action.card }).then(() => undefined)
          : rpc.coach
              .remove({ botId, id: draft.id, expectedRevision: draft.expectedRevision })
              .then(() => undefined),
    stale: [
      queries.coach.entries.key(),
      queries.coach.today.key(),
      queries.coach.activePlan.key(),
      queries.coach.reviewPlan.key(),
      queries.coach.reviewLog.key(),
      queries.coach.progress.key(),
      queries.coach.entry.key(),
      queries.coach.exerciseRecords.key(),
      queries.coach.foods.key(),
      queries.pages.get.key(),
    ],
    onSaved: (record, action) => {
      if (action.operation === "save" && action.checkpoint && record) {
        setDraft({ ...draft, entry: record.entry, expectedRevision: record.revision });
        return;
      }
      onDone();
    },
  });

  function commit(next: CoachPayload, replacingAt?: number, checkpoint = false) {
    const parsed = EntrySchema.safeParse({
      ...draft,
      revision: draft.expectedRevision + 1,
      entry: next,
    });
    if (!parsed.success) {
      setIssue(t`Check the required fields and enter valid values before saving.`);
      return;
    }
    setIssue(undefined);
    write.run({
      operation: "save",
      checkpoint,
      input: {
        botId,
        date: parsed.data.date,
        entry: parsed.data.entry,
        id: replacingAt === undefined ? draft.id : COACH_ACTIVE_PLAN_ID,
        expectedRevision: replacingAt ?? draft.expectedRevision,
        fromPlan: draft.fromPlan,
        replacePlan: replacingAt ? true : undefined,
        ...(draft.chatDraft ? { draft: draft.chatDraft } : {}),
      },
    });
  }

  // A phone's value is changed on the phone: here it is only shown or deleted.
  const imported = coachImportSource(entry);

  function fields() {
    switch (entry.kind) {
      case "meal":
        return (
          <>
            <CoachMealForm
              botId={botId}
              entry={entry}
              change={change}
              allowEstimate={!draft.fromPlan}
              showEstimate={estimatingMeal}
              setShowEstimate={setEstimatingMeal}
            />
            {initial.expectedRevision && saved ? (
              <CoachTemplateSave botId={botId} sourceId={initial.id} />
            ) : null}
          </>
        );
      case "recipe":
        return (
          <>
            <CoachTextField
              label={t`Recipe name`}
              value={entry.name}
              maxLength={120}
              onChange={(name) => change({ ...entry, name })}
            />
            <CoachNumberField
              label={t`Servings in recipe`}
              value={entry.servings || null}
              min={0.25}
              onChange={(servings) => change({ ...entry, servings: servings ?? 0 })}
            />
            <CoachRecipeScale recipe={entry} onScale={change} />
            <CoachFoodItems
              recipe
              servings={entry.servings}
              botId={botId}
              items={entry.items}
              onChange={(items) => change({ ...entry, items })}
            />
            <CoachTextField
              label={t`Cooking instructions`}
              value={entry.instructions}
              multiline
              maxLength={2000}
              onChange={(instructions) => change({ ...entry, instructions })}
            />
            {initial.expectedRevision && saved ? (
              <>
                <CoachRecipeShopping botId={botId} recipeId={initial.id} />
                <CoachTemplateSave botId={botId} sourceId={initial.id} />
              </>
            ) : null}
          </>
        );
      case "planned_meal":
        return (
          <>
            <p className="font-medium">{entry.name}</p>
            <CoachNumberField
              label={t`Servings to eat`}
              value={entry.servings || null}
              min={0.25}
              onChange={(servings) => change({ ...entry, servings: servings ?? 0 })}
            />
            {logged ? (
              <p>{t`Logged`}</p>
            ) : (
              <Field>
                <FieldLabel htmlFor={categoryId}>{t`Status`}</FieldLabel>
                <OptionSelect
                  id={categoryId}
                  value={entry.prepared ? "prepared" : "planned"}
                  options={[
                    { label: t`Planned`, value: "planned" },
                    { label: t`Cooked`, value: "prepared" },
                  ]}
                  onValueChange={(status) => change({ ...entry, prepared: status === "prepared" })}
                />
              </Field>
            )}
            <details>
              <summary className="cursor-pointer text-body-sm">{t`Recipe details`}</summary>
              <ul className="mt-2 grid gap-1 text-body-sm">
                {entry.items.map(({ name, portion }, index) => (
                  <li key={index} className="flex flex-wrap gap-x-2">
                    <span>{name}</span>
                    {portion ? <span className="text-muted-foreground">{portion}</span> : null}
                  </li>
                ))}
              </ul>
              {entry.instructions ? (
                <p className="mt-2 whitespace-pre-wrap text-body-sm">{entry.instructions}</p>
              ) : null}
            </details>
          </>
        );
      case "food":
        return <CoachFoodFields food={entry} change={change} />;
      case "nutrition_target":
        return <CoachTargetFields target={entry} change={change} />;
      case "shopping_item":
      case "pantry_item":
        return (
          <>
            <CoachTextField
              label={t`Item name`}
              value={entry.name}
              maxLength={120}
              onChange={(name) => change({ ...entry, name })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <CoachNumberField
                label={t`Quantity`}
                value={entry.quantity < 0 ? null : entry.quantity}
                onChange={(quantity) => change({ ...entry, quantity: quantity ?? -1 })}
              />
              <CoachTextField
                label={t`Unit`}
                value={entry.unit}
                maxLength={48}
                onChange={(unit) => change({ ...entry, unit })}
              />
            </div>
            {entry.kind === "shopping_item" ? (
              <Field>
                <FieldLabel htmlFor={categoryId}>{t`Status`}</FieldLabel>
                <OptionSelect
                  id={categoryId}
                  value={entry.purchased ? "purchased" : "to-buy"}
                  options={[
                    { label: t`To buy`, value: "to-buy" },
                    { label: t`Purchased`, value: "purchased" },
                  ]}
                  onValueChange={(status) =>
                    change({ ...entry, purchased: status === "purchased" })
                  }
                />
              </Field>
            ) : (
              <CoachTextField
                label={t`Expiry date`}
                type="date"
                value={entry.expiresOn ?? ""}
                onChange={(expiresOn) => change({ ...entry, expiresOn: expiresOn || null })}
              />
            )}
          </>
        );
      case "plan":
        return <CoachPlanForm botId={botId} entry={entry} change={change} />;
      case "workout":
        return (
          <CoachWorkoutForm
            date={draft.date}
            onDate={(date) => setDraft({ ...draft, date })}
            botId={botId}
            entry={entry}
            change={change}
            pending={write.pending}
            checkpoint={(next) => commit(next, undefined, true)}
          />
        );
      case "exercise":
        return (
          <>
            <CoachTextField
              label={entry.category === "cardio" ? t`Activity name` : t`Exercise name`}
              value={entry.name}
              onChange={(name) => change({ ...entry, name })}
              maxLength={120}
            />
            <Field>
              <FieldLabel htmlFor={categoryId}>{t`Category`}</FieldLabel>
              <OptionSelect
                id={categoryId}
                value={entry.category}
                options={[
                  { label: t`Strength`, value: "strength" },
                  { label: t`Cardio`, value: "cardio" },
                ]}
                onValueChange={(category) =>
                  change({
                    ...entry,
                    category,
                    cardioTarget:
                      category === "cardio"
                        ? (entry.cardioTarget ?? { mode: "stopwatch" })
                        : undefined,
                  })
                }
              />
            </Field>
            {entry.category === "cardio" ? (
              <CoachActivityFields
                target={entry.cardioTarget ?? { mode: "stopwatch" }}
                onChange={(cardioTarget) => change({ ...entry, cardioTarget })}
              />
            ) : null}
            <CoachTextField
              label={t`Equipment`}
              value={entry.equipment}
              onChange={(equipment) => change({ ...entry, equipment })}
              maxLength={120}
            />
            {entry.category === "strength" ? (
              <CoachTextField
                label={t`Primary muscle`}
                value={entry.primaryMuscle ?? ""}
                onChange={(primaryMuscle) => change({ ...entry, primaryMuscle })}
                maxLength={120}
              />
            ) : null}
            <CoachTextField
              label={t`Instructions`}
              value={entry.instructions}
              onChange={(instructions) => change({ ...entry, instructions })}
              multiline
              maxLength={2000}
            />
          </>
        );
      case "cardio":
        return imported ? (
          <CoachHealthImported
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
            <CoachCardioFields botId={botId} entry={entry} change={change} />
            {initial.expectedRevision && saved && entry.route ? (
              <CoachRouteSave
                botId={botId}
                cardio={{
                  id: initial.id,
                  date: initial.date,
                  revision: initial.expectedRevision,
                  entry: initial.entry,
                }}
              />
            ) : null}
          </>
        );
      case "water":
        return <CoachWaterFields water={entry} change={change} />;
      case "recovery":
        return <CoachRecoveryFields recovery={entry} change={change} />;
      case "sleep":
        return <CoachSleepFields sleep={entry} change={change} />;
      case "check_in":
        return (
          <>
            <CoachMeasurementFields check={entry} change={change} />
            {imported ? null : (
              <CoachTextField
                label={t`Notes`}
                value={entry.notes}
                onChange={(notes) => change({ ...entry, notes })}
                multiline
                maxLength={2000}
              />
            )}
          </>
        );
      case "steps":
        return (
          <CoachHealthImported
            source={entry.source}
            values={[{ metric: "steps", value: entry.steps }]}
          />
        );
      case "distance":
        return (
          <CoachHealthImported
            source={entry.source}
            values={[{ metric: "distance", value: entry.meters }]}
          />
        );
      case "active_energy":
        return (
          <CoachHealthImported
            source={entry.source}
            values={[{ metric: "active_energy", value: entry.kcal }]}
          />
        );
    }
  }

  if (
    saved &&
    !review &&
    !editingFood &&
    !imported &&
    (entry.kind === "recipe" || entry.kind === "meal" || entry.kind === "food")
  )
    return (
      <CoachFoodOverview
        botId={botId}
        id={initial.id}
        date={draft.date}
        entry={entry}
        onLogMeal={onLogMeal}
        onSchedule={
          onSchedule
            ? () =>
                onSchedule({
                  id: initial.id,
                  date: initial.date,
                  revision: initial.expectedRevision,
                  entry,
                })
            : undefined
        }
        onEdit={() => setEditingFood(true)}
      />
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!estimatingMeal && !logged) commit(entry);
      }}
      className={review ? "flex min-h-0 flex-1 flex-col" : "grid gap-4"}
    >
      <div className={review ? "min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6" : "contents"}>
        <fieldset className="grid gap-4" disabled={write.pending || logged}>
          {!grocery &&
          !imported &&
          entry.kind !== "workout" &&
          entry.kind !== "exercise" &&
          entry.kind !== "plan" ? (
            <CoachTextField
              label={entry.kind === "nutrition_target" ? t`Starts on` : t`Date`}
              type="date"
              value={draft.date}
              onChange={(date) => {
                if (!write.pending) setDraft({ ...draft, date });
              }}
            />
          ) : null}
          <FieldGroup>{fields()}</FieldGroup>
        </fieldset>
      </div>
      {issue || write.error ? (
        <Notice tone="error" className={review ? "mx-4 mb-2 sm:mx-6" : ""}>
          {issue ?? (write.error ? errorText(write.error) : null)}
        </Notice>
      ) : null}
      <div
        className={
          review
            ? "flex shrink-0 flex-wrap gap-2 border-t border-border px-4 py-3 sm:px-6"
            : "flex flex-wrap gap-2"
        }
      >
        {!imported && !estimatingMeal && !logged ? (
          <Button
            disabled={write.pending}
            variant={
              (review && entry.kind === "plan" && !entry.active) ||
              (entry.kind === "workout" && entry.status === "in_progress")
                ? "secondary"
                : "default"
            }
            type="submit"
          >
            {write.pending
              ? t`Saving…`
              : entry.kind === "workout" && entry.status === "in_progress"
                ? t`Save progress`
                : review && entry.kind === "plan" && !entry.active
                  ? t`Save draft`
                  : draft.fromPlan
                    ? t`Confirm and log`
                    : t`Save`}
          </Button>
        ) : null}
        {initial.expectedRevision &&
        ((entry.kind === "recipe" && onSchedule) ||
          (entry.kind === "planned_meal" && !logged && onLogPlan)) ? (
          <Button
            type="button"
            variant="secondary"
            disabled={!saved || write.pending}
            onClick={() => {
              const action = entry.kind === "recipe" ? onSchedule : onLogPlan;
              action?.({
                id: initial.id,
                date: initial.date,
                revision: initial.expectedRevision,
                entry: initial.entry,
              });
            }}
          >
            {entry.kind === "recipe" ? t`Plan a meal` : t`Review and log meal`}
          </Button>
        ) : null}
        {entry.kind === "plan" && !entry.active && activePlan !== undefined ? (
          <Button
            type="button"
            variant={review ? "default" : "secondary"}
            disabled={write.pending}
            onClick={() => {
              if (activationRevision !== undefined)
                commit({ ...entry, active: true }, activationRevision);
              else if (activePlan) setActivationRevision(activePlan.revision);
              else commit({ ...entry, active: true }, 0);
            }}
          >
            {activationRevision === undefined ? t`Activate plan` : t`Replace active plan`}
          </Button>
        ) : null}
        {entry.kind === "workout" && entry.status === "in_progress" ? (
          <Button
            type="button"
            disabled={write.pending || !entry.sets.some((set) => set.done)}
            onClick={() => commit({ ...entry, status: "complete", restUntil: undefined })}
          >{t`Finish workout`}</Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          disabled={write.pending}
          onClick={onDone}
        >{t`Cancel`}</Button>
        {review && !initial.expectedRevision && initial.chatDraft ? (
          <Button
            type="button"
            variant={confirmDiscard ? "destructive" : "ghost"}
            disabled={write.pending}
            onClick={() => {
              if (!confirmDiscard) setConfirmDiscard(true);
              else if (initial.chatDraft)
                write.run({ operation: "discard", card: initial.chatDraft });
            }}
          >
            {confirmDiscard ? t`Confirm discard` : t`Discard draft`}
          </Button>
        ) : null}
        {initial.expectedRevision ? (
          <Button
            type="button"
            variant={confirmRemove ? "destructive" : "destructive-secondary"}
            disabled={write.pending}
            onClick={() => {
              if (confirmRemove) write.run({ operation: "remove" });
              else setConfirmRemove(true);
            }}
          >
            <Trash2 data-icon="inline-start" />
            {confirmRemove ? t`Confirm delete` : t`Delete`}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function CoachCardioFields({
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
  const queries = useSpaceQueries();
  const activityFieldId = useId();
  const custom = useQuery(
    queries.coach.entries.queryOptions({ input: { botId, kind: "exercise" } }),
  );
  const choices = [
    { value: "run", label: t`Run` },
    { value: "walk", label: t`Walk` },
    { value: "cycle", label: t`Cycle` },
  ];
  for (const record of custom.data?.entries ?? []) {
    if (record.entry.kind === "exercise" && record.entry.category === "cardio")
      choices.push({ value: record.id, label: record.entry.name });
  }
  return (
    <>
      <Field>
        <FieldLabel htmlFor={activityFieldId}>{t`Activity`}</FieldLabel>
        <OptionSelect
          id={activityFieldId}
          value={entry.exerciseId ?? null}
          options={choices}
          onValueChange={(exerciseId) => {
            const name = choices.find((choice) => choice.value === exerciseId)?.label ?? "";
            change(changeCoachCardio(entry, { exerciseId, name }));
          }}
        />
      </Field>
      <CoachTextField
        label={t`Activity name`}
        value={entry.name}
        onChange={(name) => change({ ...entry, name })}
        maxLength={120}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <CoachNumberField
          label={t`Duration (minutes)`}
          value={entry.minutes ? Number(entry.minutes.toFixed(2)) : null}
          onChange={(minutes) => change(changeCoachCardio(entry, { minutes: minutes ?? 0 }))}
        />
        {entry.route ? (
          <p className="self-end pb-1.5 text-body text-muted-foreground">
            {t`GPS distance`}{" "}
            <strong className="text-foreground">{shown.distance(entry.kilometers ?? 0)}</strong>
          </p>
        ) : (
          <CoachNumberField
            label={t`Distance (${shown.distanceUnit})`}
            value={entry.kilometers === null ? null : shown.distanceField(entry.kilometers)}
            onChange={(distance) =>
              change(changeCoachCardio(entry, { kilometers: shown.storeDistance(distance) }))
            }
          />
        )}
        <CoachCardioEnergy
          minutes={entry.minutes}
          kilometers={entry.kilometers}
          walking={entry.exerciseId === "walk"}
          value={entry.energy}
          onChange={(energy) => change({ ...entry, energy })}
        />
        <CoachNumberField
          label={t`Effort (1 to 10)`}
          value={entry.effort ?? null}
          step={1}
          onChange={(effort) =>
            change({
              ...entry,
              effort: effort === null ? null : Math.min(10, Math.max(1, Math.round(effort))),
            })
          }
        />
      </div>
      {entry.route ? (
        <svg
          role="img"
          aria-label={t`Recorded route`}
          viewBox="0 0 480 180"
          className="h-44 w-full rounded-lg bg-muted text-foreground"
        >
          {coachRouteDrawing(entry.route.points, 480, 180).map((segment, index) =>
            segment.length === 1 ? (
              <circle key={index} cx={segment[0]?.x} cy={segment[0]?.y} r={3} fill="currentColor" />
            ) : (
              <polyline
                key={index}
                points={segment.map(({ x, y }) => `${x},${y}`).join(" ")}
                stroke="currentColor"
                strokeWidth={3}
                fill="none"
                strokeLinejoin="round"
              />
            ),
          )}
        </svg>
      ) : null}
      {entry.intervals.map((interval, index) => {
        const edit = (patch: Partial<typeof interval>) =>
          change({
            ...entry,
            intervals: entry.intervals.map((item, at) =>
              at === index ? { ...item, ...patch } : item,
            ),
          });
        return (
          <div key={index} className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3">
            <CoachNumberField
              label={t`Work (seconds)`}
              value={interval.workSeconds || null}
              step={1}
              onChange={(workSeconds) => edit({ workSeconds: workSeconds ?? 0 })}
            />
            <CoachNumberField
              label={t`Recovery (seconds)`}
              value={interval.restSeconds}
              step={1}
              onChange={(restSeconds) => edit({ restSeconds: restSeconds ?? 0 })}
            />
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                change({ ...entry, intervals: entry.intervals.filter((_, at) => at !== index) })
              }
            >{t`Remove interval`}</Button>
          </div>
        );
      })}
      {entry.intervals.length < 60 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            change({
              ...entry,
              intervals: [...entry.intervals, { workSeconds: 0, restSeconds: 0 }],
            })
          }
        >{t`Add interval`}</Button>
      ) : null}
      <CoachTextField
        label={t`Notes`}
        value={entry.notes}
        onChange={(notes) => change({ ...entry, notes })}
        multiline
        maxLength={2000}
      />
    </>
  );
}
