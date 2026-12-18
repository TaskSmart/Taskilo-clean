import { useLingui } from "@lingui/react/macro";
import { SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { useCoachUnits } from "./coach-units";

const CoachRecordDialog = lazy(() => import("./coach-record-dialog"));

/** Each exercise's heaviest completed set, linked to the workout it was recorded in. */
export function CoachExerciseRecords({ botId }: { botId: string }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState<string>();
  const records = useQuery(queries.coach.exerciseRecords.queryOptions({ input: { botId } }));
  const bests = (records.data?.exercises ?? []).filter((record) => record.best);
  if (!bests.length) return null;
  return (
    <section className="grid gap-2">
      <SectionHeading>{t`Personal records`}</SectionHeading>
      {bests.map(({ exerciseId, exerciseName, best }) =>
        best ? (
          <button
            key={exerciseId}
            type="button"
            className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-3 text-start hover:bg-muted"
            onClick={() => setOpen(best.workoutId)}
          >
            <span className="grid min-w-0 gap-1">
              <span className="truncate font-medium">{exerciseName}</span>
              <span className="text-body-sm text-muted-foreground tabular-nums">{t`${shown.weight(best.kg)} × ${best.reps}`}</span>
            </span>
            <time className="shrink-0 text-body-sm text-muted-foreground" dateTime={best.date}>
              {best.date}
            </time>
          </button>
        ) : null,
      )}
      {open ? (
        <Suspense>
          <CoachRecordDialog botId={botId} id={open} onClose={() => setOpen(undefined)} />
        </Suspense>
      ) : null}
    </section>
  );
}
