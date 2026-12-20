import { useLingui } from "@lingui/react/macro";
import { useCoachActivity } from "@rakazo/chat-ui/hooks";
import type { CoachCustomExercise } from "@rakazo/core";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { CoachNumberField } from "./coach-fields";

export function CoachActivitySession({
  exercise,
  onReview,
}: {
  exercise: CoachCustomExercise;
  onReview: (seconds: number, reps: number) => void;
}) {
  const { t } = useLingui();
  const target = exercise.cardioTarget ?? { mode: "stopwatch" };
  const session = useCoachActivity(target);
  const { progress } = session;
  const time = `${Math.floor(progress.remaining / 60)}:${String(progress.remaining % 60).padStart(2, "0")}`;
  const ready =
    target.mode === "reps"
      ? Number.isInteger(session.reps) && session.reps > 0 && session.reps <= 500
      : session.elapsed >= 1;
  return (
    <div className="grid gap-4">
      <SectionHeading>{exercise.name}</SectionHeading>
      {target.mode === "reps" ? (
        <CoachNumberField
          label={t`Completed reps (target ${target.reps})`}
          value={session.reps}
          onChange={(reps) => session.setReps(reps ?? 0)}
        />
      ) : (
        <div className="grid gap-2 rounded-xl border border-border bg-card p-4">
          {"round" in progress && progress.round ? (
            <p className="text-body-sm text-muted-foreground">
              {progress.finished
                ? t`Intervals complete`
                : progress.recovering
                  ? t`Recovery in round ${progress.round}`
                  : t`Work in round ${progress.round}`}
            </p>
          ) : null}
          <p className="text-heading2 tabular-nums" role="timer" aria-label={t`Timer`}>
            {time}
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {target.mode !== "reps" && !progress.finished ? (
          <Button
            variant={ready && !session.running ? "secondary" : "brand"}
            onClick={session.toggle}
          >
            {session.running ? t`Pause` : session.elapsed ? t`Resume` : t`Start`}
          </Button>
        ) : null}
        <Button
          variant={session.running ? "secondary" : "brand"}
          disabled={!ready}
          onClick={() => onReview(session.secondsNow(), session.reps)}
        >{t`Review activity`}</Button>
      </div>
    </div>
  );
}
