import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachItemTotals } from "@rakazo/core";
import { SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../../../components/Notice";
import { useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { useMealSourceLabel } from "./coach-meal-source";

/** The meals behind a day's food total, by time eaten, each opening its entry. */
export function CoachDayMeals({
  botId,
  date,
  onOpen,
}: {
  botId: string;
  date: string;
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
  const meals = (list.data?.entries ?? [])
    .flatMap((record) => (record.entry.kind === "meal" ? [{ record, meal: record.entry }] : []))
    .sort(
      (a, b) =>
        (a.meal.time ?? "99:99").localeCompare(b.meal.time ?? "99:99") ||
        a.meal.name.localeCompare(b.meal.name),
    );
  if (list.isSuccess && !meals.length) return null;
  return (
    <section className="grid gap-2">
      <SectionHeading>{t`Meals`}</SectionHeading>
      {list.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {list.error ? <Notice tone="error">{errorText(list.error)}</Notice> : null}
      <ul className="grid gap-2">
        {meals.map(({ record, meal }) => {
          const { value, missing } = coachItemTotals(meal.items).kcal;
          const estimated = meal.source === "text_estimate" || meal.source === "photo_estimate";
          const kcal = value === null ? null : Math.round(value);
          return (
            <li key={record.id}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 rounded-lg border border-border p-3 text-start hover:bg-muted"
                onClick={() => onOpen(record)}
              >
                <span className="min-w-0">
                  <span className="block font-medium">
                    {meal.time ? (
                      <time className="me-2 text-muted-foreground tabular-nums">{meal.time}</time>
                    ) : null}
                    {meal.name}
                  </span>
                  <span className="block text-body-sm text-muted-foreground">
                    {sourceLabel(meal)}
                  </span>
                </span>
                <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
                  {kcal === null
                    ? t`Calories unknown`
                    : missing
                      ? t`${kcal} kcal, some unknown`
                      : estimated
                        ? t`≈ ${kcal} kcal`
                        : t`${kcal} kcal`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
