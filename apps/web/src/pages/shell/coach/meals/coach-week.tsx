import { useLingui } from "@lingui/react/macro";
import { coachDate, coachDiaryWeek, coachNutritionReport } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChartColumn, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useSpaceQueries } from "../../../../lib/query/query";

type Props = { botId: string; date: string; onDate: (date: string) => void };

export function CoachWeek({ botId, date, onDate }: Props) {
  const { t, i18n } = useLingui();
  const [show, setShow] = useState(false);
  const week = coachDiaryWeek(date, i18n.locale);
  const today = coachDate();
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t`Previous week`}
          onClick={() => onDate(week.previous)}
        >
          <ChevronLeft />
        </Button>
        {week.days.map((d) => (
          <Button
            key={d.date}
            className="flex-1 min-w-0 px-0 tabular-nums"
            aria-label={d.full}
            aria-pressed={date === d.date}
            variant={date === d.date ? "default" : "ghost"}
            onClick={() => onDate(d.date)}
          >
            <span className="hidden sm:inline">{d.label}</span>
            {d.number}
          </Button>
        ))}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t`Next week`}
          onClick={() => onDate(week.next)}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <Button size="sm" variant="ghost" aria-expanded={show} onClick={() => setShow(!show)}>
          <ChartColumn />
          {t`Weekly report`}
        </Button>
        {date !== today ? (
          <Button size="sm" variant="ghost" onClick={() => onDate(today)}>{t`Today`}</Button>
        ) : null}
      </div>
      {show ? <Report botId={botId} through={week.through} /> : null}
    </div>
  );
}
function Report({ botId, through }: { botId: string; through: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data, error } = useQuery(
    queries.coach.progress.queryOptions({ input: { botId, through, days: 7 } }),
  );
  if (error) return <p role="alert">{t`Weekly report unavailable`}</p>;
  if (!data) return <Spinner />;
  const report = coachNutritionReport(data.days);
  const rows = [
    [t`Food calories`, report.kcal, "kcal"],
    [t`Protein`, report.protein, "g"],
    [t`Carbs`, report.carbs, "g"],
    [t`Fat`, report.fat, "g"],
    [t`Water`, report.water, "ml"],
  ] as const;
  const notes = [
    report.estimated ? t`Includes estimates.` : null,
    report.partial ? t`Some values are missing.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="rounded-xl border border-border p-3 text-body-sm">
      <table className="w-full text-end tabular-nums">
        <thead className="text-muted-foreground">
          <tr>
            <th />
            <th className="text-end">{t`Days logged`}</th>
            <th className="text-end">{t`Total`}</th>
            <th className="text-end">{t`Daily average`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, metric, unit]) => (
            <tr key={name}>
              <th className="text-start font-medium py-1">{name}</th>
              <td>{metric.days}</td>
              <td>{metric.total === null ? "—" : metric.total + " " + unit}</td>
              <td>{metric.average === null ? "—" : metric.average + " " + unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {notes ? <p className="text-muted-foreground">{notes}</p> : null}
    </div>
  );
}
