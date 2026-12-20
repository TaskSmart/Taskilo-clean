import { useLingui } from "@lingui/react/macro";
import type { CoachPlanReview, CoachPreferenceRecord, CoachUnits } from "@rakazo/contracts";
import { CoachPlanPreferences, CoachPreferences } from "@rakazo/contracts";
import { coachWeeklySchedule, ensureAiDataConsent } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, OptionSelect, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { promptDataConsent } from "../../../lib/calls/voice-consent";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachProgramImport } from "./coach-program-import";
import { CoachWeekdayPicker } from "./coach-weekday-picker";

type PlanBuilderProps = {
  botId: string;
} & (
  | { mode: "preferences"; onDone: () => void }
  | {
      mode: "build";
      onReview: (draft: CoachPlanReview) => void;
      onManual: (input: CoachPlanPreferences) => void;
    }
);

export function CoachPlanBuilder(props: PlanBuilderProps) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const result = useQuery(
    queries.coach.preferences.queryOptions({ input: { botId: props.botId } }),
  );
  if (result.data !== undefined) return <PlanForm {...props} initial={result.data} />;
  if (result.error) return <Notice tone="error">{result.error.message}</Notice>;
  return <Spinner aria-label={t`Loading…`} />;
}

function PlanForm(props: PlanBuilderProps & { initial: CoachPreferenceRecord | null }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const { botId, initial, mode } = props;
  const unitsId = useId();
  const saved = initial?.preferences;
  const [input, setInput] = useState({
    goal: saved?.goal ?? "",
    equipment: saved?.equipment ?? "",
    days: saved?.days ?? 3,
    weekdays: saved?.weekdays ?? [],
    minutes: saved?.minutes ?? 30,
  });
  const [units, setUnits] = useState<CoachUnits>(saved?.units ?? "metric");
  const [revision] = useState(initial?.revision ?? 0);
  const plan = CoachPlanPreferences.safeParse(input);
  // Only units are needed here: plan fields left empty stay unset.
  const preferences =
    mode === "preferences"
      ? CoachPreferences.safeParse({
          goal: input.goal,
          equipment: input.equipment.trim() || undefined,
          days: input.days || undefined,
          weekdays: input.weekdays.length ? input.weekdays : undefined,
          minutes: input.minutes || undefined,
          units,
        })
      : plan;
  const save = useSave({
    save: (preferences: CoachPreferences, rpc) =>
      rpc.coach.savePreferences({ botId, preferences, expectedRevision: revision }),
    stale: [queries.coach.preferences.key({ input: { botId } })],
    onSaved: (saved) => {
      queryClient.setQueryData(
        queries.coach.preferences.queryKey({ input: { botId } }),
        (current) => (current && current.revision > saved.revision ? current : saved),
      );
      if (mode === "preferences") props.onDone();
    },
  });
  const generate = useSave({
    save: async (preferences: CoachPlanPreferences | null, rpc) => {
      if (!preferences) return rpc.coach.starterPlan({ botId });
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => rpc.aiConsent.status({ botId, uses: ["model"] }),
        allow: (review) => rpc.aiConsent.allow(review),
        prompt: promptDataConsent,
      });
      return rpc.coach.generatePlan({ botId, preferences });
    },
    onSaved:
      mode === "build"
        ? (draft) => {
            if (!input.weekdays.length) return props.onReview(draft);
            const schedule = coachWeeklySchedule(draft.entry.days.length, input.weekdays);
            props.onReview({
              ...draft,
              entry: {
                ...draft.entry,
                days: draft.entry.days.map((day, i) => ({ ...day, weekdays: schedule[i] })),
              },
            });
          }
        : undefined,
  });
  const action = mode === "preferences" ? save : generate;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === "preferences") {
          if (preferences.success) save.run(preferences.data);
        } else if (plan.success) generate.run(plan.data);
      }}
    >
      <FieldGroup>
        <CoachTextField
          label={t`Goal (optional)`}
          value={input.goal}
          maxLength={500}
          onChange={(goal) => setInput({ ...input, goal })}
        />
        <CoachTextField
          label={t`Equipment`}
          value={input.equipment}
          maxLength={120}
          onChange={(equipment) => setInput({ ...input, equipment })}
        />
        <div className="grid grid-cols-2 gap-3">
          <CoachNumberField
            label={t`Days per week`}
            value={input.days || null}
            onChange={(days) =>
              setInput({
                ...input,
                weekdays: days === input.weekdays.length ? input.weekdays : [],
                days: days ?? 0,
              })
            }
          />
          <CoachNumberField
            label={t`Minutes per session`}
            value={input.minutes || null}
            onChange={(minutes) => setInput({ ...input, minutes: minutes ?? 0 })}
          />
        </div>

        <CoachWeekdayPicker
          label={t`Repeat weekly`}
          groupLabel={t`Training days`}
          value={input.weekdays}
          onChange={(weekdays) =>
            setInput({ ...input, weekdays, days: weekdays.length || input.days })
          }
        />

        {mode === "preferences" ? (
          <Field>
            <FieldLabel htmlFor={unitsId}>{t`Units`}</FieldLabel>
            <OptionSelect
              id={unitsId}
              value={units}
              options={[
                { value: "metric", label: t`Metric (kg, km, cm)` },
                { value: "imperial", label: t`Imperial (lb, mi, in)` },
              ]}
              onValueChange={setUnits}
            />
          </Field>
        ) : null}
        {action.error ? <Notice tone="error">{action.error.message}</Notice> : null}
        {mode === "preferences" ? (
          <div className="flex justify-end">
            <Button type="submit" disabled={!preferences.success || save.pending}>
              {save.pending ? t`Saving…` : t`Save preferences`}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={generate.pending}
              onClick={() => generate.run(null)}
            >
              {t`Use starter plan`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={generate.pending}
              onClick={() => props.onManual(input)}
            >{t`Build manually`}</Button>
            <Button type="submit" disabled={!plan.success || generate.pending}>
              {generate.pending ? t`Preparing plan…` : t`Generate with Coach`}
            </Button>
          </div>
        )}
      </FieldGroup>
      {mode === "build" ? (
        <div className="mt-4">
          <CoachProgramImport botId={botId} onReview={props.onReview} />
        </div>
      ) : null}
    </form>
  );
}
