import { useLingui } from "@lingui/react/macro";
import { Field, FieldLabel, OptionSelect, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSpaceQueries } from "../../../../lib/query/query";
import { CoachProgressChart } from "../coach-progress-chart";

/** Volume per workout, and one exercise's heaviest working load per workout. */
export function CoachWorkoutTrends({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const exerciseField = useId();
  const trends = useQuery(queries.coach.training.workoutTrends.queryOptions({ input: { botId } }));
  const [chosen, setChosen] = useState<string>();
  if (trends.isPending) return <Spinner aria-label={t`Loading…`} />;
  if (trends.error) return <Notice tone="error">{trends.error.message}</Notice>;
  const { sessions, exercises } = trends.data;
  if (!sessions.length) return null;
  const exercise = exercises.find(({ exerciseId }) => exerciseId === chosen) ?? exercises[0];
  return (
    <div className="grid gap-6">
      {sessions.some(({ volume }) => volume) ? (
        <section className="grid gap-2">
          <SectionHeading>{t`Volume`}</SectionHeading>
          <CoachProgressChart
            metric="volume"
            points={sessions.map(({ workoutId, date, volume }) => ({
              id: workoutId,
              date,
              value: volume,
            }))}
          />
        </section>
      ) : null}
      {exercise ? (
        <section className="grid gap-3">
          <SectionHeading>{t`Strength`}</SectionHeading>
          {exercises.length > 1 ? (
            <Field>
              <FieldLabel htmlFor={exerciseField}>{t`Exercise`}</FieldLabel>
              <OptionSelect
                id={exerciseField}
                className="w-56"
                value={exercise.exerciseId}
                options={exercises.map(({ exerciseId, exerciseName }) => ({
                  label: exerciseName,
                  value: exerciseId,
                }))}
                onValueChange={setChosen}
              />
            </Field>
          ) : (
            <span className="text-body text-muted-foreground">{exercise.exerciseName}</span>
          )}
          <CoachProgressChart
            metric="kg"
            points={exercise.points.map(({ workoutId, date, kg }) => ({
              id: workoutId,
              date,
              value: kg,
            }))}
          />
        </section>
      ) : null}
    </div>
  );
}
