import { useLingui } from "@lingui/react/macro";
import type { CoachCheckInBlock } from "@rakazo/contracts";
import { coachCalorieAverage, coachTrainingTotals } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

const CoachDialog = lazy(() => import("./coach-dialog"));

function weekStart(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
}

/** A scheduled check-in: the figures are read fresh for the owner, never stored in the message. */
export function CoachCheckInCard({
  block,
  botId,
  messageId,
}: {
  block: CoachCheckInBlock;
  botId: string;
  messageId: string;
}) {
  const { t, i18n } = useLingui();
  const [shopping, setShopping] = useState(false);
  if (block.check === "shopping")
    return (
      <>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShopping(true)}
        >{t`View shopping list`}</Button>
        {shopping ? (
          <Suspense fallback={<Spinner />}>
            <CoachDialog botId={botId} shopping onClose={() => setShopping(false)} />
          </Suspense>
        ) : null}
      </>
    );
  const weekly = block.check === "weekly";
  const day = (date: string) => i18n.date(`${date}T00:00:00`, { month: "short", day: "numeric" });
  return (
    <div className="grid w-full max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-body-sm font-medium">{weekly ? t`Weekly review` : t`Food check-in`}</p>
        <span className="text-caption text-muted-foreground">
          {weekly ? `${day(weekStart(block.date))} – ${day(block.date)}` : day(block.date)}
        </span>
      </div>
      {weekly ? (
        <WeeklyReview botId={botId} date={block.date} />
      ) : (
        <FoodCheckIn block={block} botId={botId} messageId={messageId} />
      )}
    </div>
  );
}

function WeeklyReview({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const week = useQuery(queries.coach.progress.queryOptions({ input: { botId, through: date } }));
  if (week.error)
    return <span className="text-body-sm text-muted-foreground">{t`Summary unavailable`}</span>;
  if (!week.data) return <Spinner aria-label={t`Loading…`} />;
  const totals = coachTrainingTotals(week.data);
  const calories = coachCalorieAverage(week.data);
  return (
    <>
      <div className="flex flex-wrap gap-x-4 text-body-sm">
        <span>{t`Workouts: ${totals.workouts}`}</span>
        <span>{t`Cardio: ${totals.cardioMinutes} min`}</span>
      </div>
      {calories ? (
        <>
          <div className="flex flex-wrap gap-x-4 text-body-sm">
            <span>{t`Average on ${calories.days} logged days`}</span>
            <span className="tabular-nums">{t`${calories.estimated ? "≈ " : ""}${calories.kcal} kcal`}</span>
          </div>
          {calories.estimated ? (
            <span className="text-body-sm text-muted-foreground">{t`Includes estimates`}</span>
          ) : null}
          {calories.partial ? (
            <span className="text-body-sm text-muted-foreground">{t`Some foods are missing calories.`}</span>
          ) : null}
        </>
      ) : null}
      <Button
        className="justify-self-start"
        size="sm"
        variant="secondary"
        onClick={() => setOpen(true)}
      >
        {t`View 7 days`}
      </Button>
      {open ? (
        <Suspense>
          <CoachDialog
            botId={botId}
            summary={{ kind: "coach_summary", view: "training", date }}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}

function FoodCheckIn({
  block,
  botId,
  messageId,
}: {
  block: CoachCheckInBlock;
  botId: string;
  messageId: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [logging, setLogging] = useState(false);
  const today = useQuery(queries.coach.today.queryOptions({ input: { botId, date: block.date } }));
  const skip = useSave({
    save: (_: undefined, rpc) => rpc.coach.skipCheckIn({ botId, messageId }),
    stale: [queries.coach.reminders.key({ input: { botId } })],
  });
  const idea = useSave({
    save: (text: string, rpc) => rpc.threads.send({ botId, text }),
  });
  if (block.skipped)
    return <span className="text-body-sm text-muted-foreground">{t`Skipped today`}</span>;
  const logged = today.data?.knownItems ? today.data : null;
  const error = skip.error ?? idea.error;
  return (
    <>
      {logged ? (
        <div className="flex flex-wrap gap-x-4 text-body-sm">
          <span>{t`Logged today`}</span>
          <span className="tabular-nums">{t`${logged.includesEstimates ? "≈ " : ""}${Math.round(logged.kcal)} kcal`}</span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setLogging(true)}>{t`Log food`}</Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={idea.pending}
          onClick={() => idea.run(t`Suggest a meal I could have now.`)}
        >
          {t`Get a meal idea`}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={skip.pending}
          onClick={() => skip.run(undefined)}
        >
          {t`Skip today`}
        </Button>
      </div>
      {error ? <Notice tone="error">{error.message}</Notice> : null}
      {logging ? (
        <Suspense>
          <CoachDialog
            botId={botId}
            summary={{ kind: "coach_summary", view: "nutrition", date: block.date }}
            logMeal
            onClose={() => setLogging(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
