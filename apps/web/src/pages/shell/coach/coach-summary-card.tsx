import { useLingui } from "@lingui/react/macro";
import type { CoachSummaryBlock } from "@rakazo/contracts";
import { coachMealPreview, coachTrainingTotals } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { CoachChatHealth, coachHealthMetricLabel } from "./coach-health-values";
import { CoachUnitsProvider } from "./coach-units";
import { CoachMapCard } from "./location/coach-map-card";

const CoachDialog = lazy(() => import("./coach-dialog"));

export function CoachSummaryCard({ block, botId }: { block: CoachSummaryBlock; botId: string }) {
  if (block.view === "map")
    return block.map ? <CoachMapCard key={botId} botId={botId} request={block.map} /> : null;
  return <RecordCard block={{ ...block, view: block.view }} botId={botId} />;
}
function RecordCard({
  block,
  botId,
}: {
  block: CoachSummaryBlock & { view: Exclude<CoachSummaryBlock["view"], "map"> };
  botId: string;
}) {
  const { t } = useLingui();
  const { view, date } = block;
  const hydration = view === "hydration";
  const nutrition = view === "nutrition";
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const daily = useQuery({
    ...queries.coach.today.queryOptions({ input: { botId, date } }),
    enabled: nutrition || hydration,
  });
  const meals = useQuery({
    ...queries.coach.entries.queryOptions({
      input: { botId, kind: "meal", from: date, through: date },
    }),
    enabled: nutrition,
  });
  const preview = nutrition && meals.data ? coachMealPreview(meals.data.entries, date) : [];
  const weekly = useQuery({
    ...queries.coach.progress.queryOptions({ input: { botId, through: date } }),
    enabled: view === "training",
  });
  if (view !== "training" && !nutrition && !hydration) {
    const metric = view === "health" ? undefined : view;
    return (
      <div className="grid w-full max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-body-sm font-medium">
            {metric ? coachHealthMetricLabel(metric) : t`Health & steps`}
          </p>
          <time className="text-caption text-muted-foreground" dateTime={date}>
            {date}
          </time>
        </div>
        <CoachUnitsProvider botId={botId}>
          <CoachChatHealth botId={botId} date={date} metric={metric} />
        </CoachUnitsProvider>
      </div>
    );
  }
  const result = nutrition || hydration ? daily : weekly;
  const totals = weekly.data ? coachTrainingTotals(weekly.data) : null;
  return (
    <div className="grid w-full max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-body-sm font-medium">
          {hydration ? t`Water` : nutrition ? t`Meals` : t`Training progress`}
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
          {hydration ? (
            <span className="text-body-lg tabular-nums">
              {daily.data?.waterMl ? t`${daily.data.waterMl} mL` : t`No water logged`}
            </span>
          ) : nutrition && daily.data ? (
            <>
              {meals.error ? (
                <p className="text-body-sm text-muted-foreground">{t`Couldn’t load meals`}</p>
              ) : meals.isPending ? (
                <Spinner aria-label={t`Loading…`} />
              ) : (
                preview.map((meal) => (
                  <div key={meal.id} className="min-w-0 text-body-sm wrap-anywhere">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{meal.title}</span>
                      {meal.time && (
                        <time className="shrink-0 text-caption text-muted-foreground">
                          {meal.time}
                        </time>
                      )}
                    </div>
                    {meal.detail && <p className="text-muted-foreground">{meal.detail}</p>}
                  </div>
                ))
              )}
              {daily.data.unreadableMeals ? (
                <p className="text-body-sm text-muted-foreground">{t`Some meals are unavailable.`}</p>
              ) : null}
              <span className="text-body-lg tabular-nums">
                {daily.data.knownItems
                  ? t`${Math.round(daily.data.kcal)} kcal`
                  : daily.data.meals || daily.data.unreadableMeals
                    ? t`No calories recorded`
                    : t`No meals logged`}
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
            {hydration
              ? t`View water`
              : nutrition
                ? daily.data && daily.data.meals > preview.length
                  ? t`View all meals`
                  : t`View meals`
                : t`View 7 days`}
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
