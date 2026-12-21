import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachDayMeals, coachServingKcal } from "@rakazo/core";
import { Button, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle } from "lucide-react";
import { Notice } from "../../../../components/Notice";
import { useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { useMealSourceLabel } from "./coach-meal-source";

/** The meals behind a day's food total, by time eaten, each opening its entry. */
export function CoachDayMeals({
  botId,
  date,
  onOpen,
  onLog,
}: {
  botId: string;
  date: string;
  onLog: (record: CoachEntry) => void;
  onOpen: (record: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const sourceLabel = useMealSourceLabel();
  const list = useQuery(
    queries.coach.entries.queryOptions({
      input: { botId, kind: "meal", from: date, through: date },
    }),
  );
  const menu = useQuery(
    queries.coach.entries.queryOptions({
      input: { botId, kind: "planned_meal", from: date, through: date },
    }),
  );
  const { planned, logged } = coachDayMeals(list.data?.entries ?? [], menu.data?.entries ?? []);
  const energy = (meal: (typeof logged)[number]["meal"]) => {
    const estimate = coachServingKcal(meal.items);
    if (!estimate) return t`Calories unknown`;
    const { kcal, missing } = estimate;
    return missing
      ? t`${kcal} kcal, some unknown`
      : meal.source === "text_estimate" || meal.source === "photo_estimate"
        ? t`≈ ${kcal} kcal`
        : t`${kcal} kcal`;
  };
  const problem = list.error ?? menu.error;
  const loading = list.isPending || menu.isPending;
  const empty = !loading && !problem && !planned.length && !logged.length;
  const label = t`Meals`;
  return (
    <section className="grid gap-2">
      <SectionHeading>{label}</SectionHeading>
      {loading ? <Spinner aria-label={t`Loading…`} /> : null}
      {problem ? <Notice tone="error">{errorText(problem)}</Notice> : null}
      {empty ? (
        <p className="rounded-xl border border-border p-4 text-body-sm text-muted-foreground">{t`No meals planned or logged`}</p>
      ) : null}
      {planned.length || logged.length ? (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {planned.map(({ record, plan, meal }) => (
            <li key={record.id} className="flex items-center gap-2 pe-3">
              <button
                type="button"
                onClick={() => onOpen(record)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-start hover:bg-muted"
              >
                <Circle className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 break-words font-medium">
                  {meal.name}
                  <span className="block font-normal text-body-sm text-muted-foreground">
                    {[plan.prepared ? t`Cooked` : t`Planned`, energy(meal)].join(", ")}
                  </span>
                </span>
              </button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={t`Review and log ${meal.name}`}
                onClick={() => onLog(record)}
              >{t`Log`}</Button>
            </li>
          ))}
          {logged.map(({ record, meal }) => (
            <li key={record.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl p-3 text-start hover:bg-muted"
                onClick={() => onOpen(record)}
              >
                <CheckCircle2 className="size-4 shrink-0 text-success" />
                <span className="min-w-0 flex-1 break-words font-medium">
                  {meal.name}
                  <span className="block font-normal text-body-sm text-muted-foreground">
                    {[meal.time, sourceLabel(meal)].filter(Boolean).join(", ")}
                  </span>
                </span>
                <span className="text-end text-body-sm text-muted-foreground tabular-nums">
                  {energy(meal)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
