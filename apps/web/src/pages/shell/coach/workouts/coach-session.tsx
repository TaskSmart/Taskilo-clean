import { useLingui } from "@lingui/react/macro";
import { useCoachSession } from "@rakazo/chat-ui/hooks";
import type { CoachWorkout } from "@rakazo/core";
import { coachCheckInWeight, coachPrescription, coachSetAmount } from "@rakazo/core";
import { Button, Checkbox, Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { useId } from "react";
import { useSpaceQueries } from "../../../../lib/query/query";
import { CoachNumberField, CoachTextField } from "../coach-fields";
import { useCoachUnits } from "../coach-units";
import { ExerciseGuide } from "./exercise-guide";

type Props = {
  botId: string;
  entry: CoachWorkout;
  change: (workout: CoachWorkout) => void;
  submit: (workout: CoachWorkout) => void;
  date: string;
  onDate: (date: string) => void;
  pending: boolean;
  tools: ReactNode;
  renderSet: (index: number) => ReactNode;
};

export function WorkoutSession({
  botId,
  entry,
  change,
  submit,
  date,
  onDate,
  pending,
  tools,
  renderSet,
}: Props) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const {
    details,
    setDetails,
    editing,
    setEditing,
    energy,
    setEnergy,
    blocks,
    open,
    done,
    kcal,
    check,
    toggle,
  } = useCoachSession(entry, submit);
  const queries = useSpaceQueries();
  const activityId = useId();
  const history = useQuery({
    ...queries.coach.entries.queryOptions({ input: { botId, kind: "check_in" } }),
    enabled: energy,
  });
  const suggested = coachCheckInWeight(history.data?.entries, date);
  const activities = [
    { key: "strength", label: t`Weight training` },
    { key: "bodyweight", label: t`Bodyweight` },
    { key: "circuit", label: t`Moderate circuit` },
    { key: "vigorous", label: t`Vigorous lifting` },
  ] as const;
  const total = blocks.length;
  const progress = t`${done} of ${total} exercises`;
  const calories = kcal === null ? t`Estimate calories` : t`≈ ${kcal} active kcal`;

  return (
    <>
      <div className="grid gap-3 rounded-xl border border-border p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-heading3">{entry.name || t`Workout`}</p>
            {entry.trainingPlan ? (
              <p className="text-body-sm text-muted-foreground">{entry.trainingPlan.name}</p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={details}
            onClick={() => setDetails(!details)}
          >{t`Details`}</Button>
        </div>
        {details ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <CoachTextField
              label={t`Workout name`}
              maxLength={120}
              value={entry.name}
              onChange={(name) => change({ ...entry, name })}
            />
            <CoachTextField type="date" label={t`Date`} value={date} onChange={onDate} />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm">
          <span>{progress}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={energy}
            onClick={() => setEnergy(!energy)}
          >
            {calories}
          </Button>
        </div>
        {total ? (
          <div className="flex gap-1" aria-hidden>
            {blocks.map((block) => (
              <div key={block.start} className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-success"
                  style={{ width: `${(100 * block.completed) / block.sets.length}%` }}
                />
              </div>
            ))}
          </div>
        ) : null}
        {energy ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={activityId}>{t`Activity`}</FieldLabel>
              <OptionSelect
                id={activityId}
                options={activities.map((item) => ({ label: item.label, value: item.key }))}
                value={entry.activity ?? "strength"}
                onValueChange={(value) => change({ ...entry, activity: value })}
              />
            </Field>
            <CoachNumberField
              label={t`Body weight (${shown.weightUnit})`}
              value={entry.bodyWeightKg ? shown.weightField(entry.bodyWeightKg) : null}
              onChange={(value) =>
                change({ ...entry, bodyWeightKg: shown.storeWeight(value) ?? undefined })
              }
            />
            <CoachNumberField
              label={t`Minutes trained`}
              value={entry.minutes ?? null}
              onChange={(value) => change({ ...entry, minutes: value ?? undefined })}
            />
            {suggested && suggested !== entry.bodyWeightKg ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => change({ ...entry, bodyWeightKg: suggested })}
              >{t`Use last check-in (${shown.weight(suggested)})`}</Button>
            ) : null}
            <p className="text-body-sm text-muted-foreground sm:col-span-2">{t`Estimates use training time and weight after your first completed set.`}</p>
          </div>
        ) : null}
      </div>
      {tools}
      {blocks.map((block) => {
        const { start, name, sets, completed } = block;
        const expanded = open === start;
        const complete = completed === sets.length;
        const action = complete ? t`Undo exercise` : t`Complete exercise`;
        const count = sets.length;
        const prescription = coachPrescription(block);
        const tally = complete ? t`Done` : t`${completed}/${count} sets`;

        return (
          <section
            key={block.id + start}
            className="grid gap-3 rounded-xl border border-border p-3"
          >
            <button
              type="button"
              className="flex w-full items-center gap-3 text-start"
              aria-expanded={expanded}
              onClick={() => toggle(start)}
            >
              {complete ? (
                <Check className="size-4 shrink-0 text-success" />
              ) : expanded ? (
                <ChevronDown className="size-4 shrink-0" />
              ) : (
                <ChevronRight className="size-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 break-words font-medium">
                {name}
                <span className="block text-body-sm font-normal text-muted-foreground">
                  {prescription}
                </span>
              </span>
              <span className="text-body-sm text-muted-foreground">{tally}</span>
            </button>
            {expanded ? (
              <>
                <div className="divide-y divide-border">
                  {sets.map((set, i) => {
                    const index = start + i;
                    const amount = coachSetAmount(set);
                    const label = set.warmup ? t`Warm-up ${i + 1}` : t`Set ${i + 1}`;
                    const detail = [
                      amount
                        ? set.seconds || set.plannedSeconds
                          ? t`${amount} s`
                          : t`${amount} reps`
                        : t`Enter reps`,
                      set.kg != null ? shown.weight(set.kg) : null,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    const edit = editing === index;

                    return (
                      <div key={index} className="grid gap-2 py-1">
                        <div className="flex items-center gap-3">
                          <Checkbox
                            aria-label={label}
                            disabled={!amount || pending}
                            checked={set.done}
                            onCheckedChange={(checked) => check(index, 1, checked)}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            className="min-w-0 flex-1 justify-between"
                            aria-expanded={edit}
                            onClick={() => setEditing(edit ? undefined : index)}
                          >
                            {label}
                            <span className="text-muted-foreground">{detail}</span>
                            <Pencil />
                          </Button>
                        </div>
                        {edit ? renderSet(index) : null}
                      </div>
                    );
                  })}
                </div>
                {block.ready ? (
                  <Button
                    type="button"
                    disabled={pending}
                    variant={complete ? "secondary" : "default"}
                    onClick={() => check(start, count, !complete)}
                  >
                    {action}
                  </Button>
                ) : null}
                <ExerciseGuide key={block.id} botId={botId} exerciseId={block.id} name={name} />
              </>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
