import { useLingui } from "@lingui/react/macro";
import type { CoachSummaryBlock } from "@rakazo/contracts";
import { coachTrainingTotals } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";

const CoachDialog = lazy(() => import("./coach-dialog"));

export function CoachSummaryCard({ block, botId }: { block: CoachSummaryBlock; botId: string }) {
  const { t } = useLingui();
  const { view, date } = block;
  const nutrition = view === "nutrition";
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const daily = useQuery({
    ...queries.coach.today.queryOptions({ input: { botId, date } }),
    enabled: nutrition,
  });
  const weekly = useQuery({
    ...queries.coach.progress.queryOptions({ input: { botId, through: date } }),
    enabled: !nutrition,
  });
  const result = nutrition ? daily : weekly;
  const totals = weekly.data ? coachTrainingTotals(weekly.data) : null;
  return (
    <div className="grid w-full max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-body-sm font-medium">
          {nutrition ? t`Logged calories` : t`Training progress`}
        </p>
        <time className="text-caption text-muted-foreground" dateTime={date}>
          {date}
        </time>
      </div>
      {result.error ? (
        <span className="text-body-sm text-muted-foreground">{t`Summary unavailable`}</span>
      ) : result.isPending ? (
        <Spinner aria-label={t`Loading…`} />
      ) : (
        <>
          {nutrition && daily.data ? (
            <>
              <span className="text-body-lg tabular-nums">
                {daily.data.knownItems
                  ? t`${Math.round(daily.data.kcal)} kcal`
                  : t`No calories recorded`}
              </span>
              {daily.data.includesEstimates ? (
                <span className="text-body-sm text-muted-foreground">{t`Includes estimates`}</span>
              ) : null}
              {daily.data.unknownItems ? (
                <span className="text-body-sm text-muted-foreground">{t`Some foods are missing calories.`}</span>
              ) : null}
            </>
          ) : totals ? (
            <div className="flex flex-wrap gap-x-4 text-body-sm">
              <span>{t`Workouts: ${totals.workouts}`}</span>
              <span>{t`Cardio: ${totals.cardioMinutes} min`}</span>
            </div>
          ) : null}
          <Button
            className="justify-self-start"
            size="sm"
            variant="secondary"
            onClick={() => setOpen(true)}
          >
            {nutrition ? t`View meals` : t`View 7 days`}
          </Button>
        </>
      )}
      {open && !result.error ? (
        <Suspense>
          <CoachDialog botId={botId} summary={block} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
