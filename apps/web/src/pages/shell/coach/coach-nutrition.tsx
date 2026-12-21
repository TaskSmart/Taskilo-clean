import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachKind, CoachPayload, RpcOutput } from "@rakazo/contracts";
import { Button, Input, Progress, SectionHeading } from "@rakazo/ui-web";
import {
  Archive,
  Bookmark,
  BookOpen,
  CalendarDays,
  LayoutTemplate,
  List,
  Receipt,
  ShoppingCart,
  Target,
} from "lucide-react";
import { CoachNumberField } from "./coach-fields";
import { CoachLinks } from "./coach-links";
import { CoachDayMeals } from "./meals/coach-day-meals";
import { ShoppingReminder } from "./meals/coach-shopping-reminder";
import { CoachWeek } from "./meals/coach-week";

export function CoachNutrition({
  summary,
  onLog,
  onWater,
  onSetTarget,
  onOpen,
  day,
}: {
  summary: RpcOutput<"coach/today"> | undefined;
  /** The day the total covers, so each meal behind it can be opened. */
  day?: {
    botId: string;
    date: string;
    onEdit: (record: CoachEntry) => void;
    onLog: (record: CoachEntry) => void;
    onDate: (date: string) => void;
  };
  onLog: (estimate: boolean) => void;
  onWater: () => void;
  onSetTarget: () => void;
  onOpen: (kind: CoachKind) => void;
}) {
  const { t } = useLingui();
  const macros = summary?.macros;
  const target = summary?.target;
  const grams = (amount: number) => t`${Math.round(amount * 10) / 10} g`;
  const macroRows = [
    { label: t`Protein`, eaten: macros?.protein ?? null, target: target?.protein ?? null },
    { label: t`Carbs`, eaten: macros?.carbs ?? null, target: target?.carbs ?? null },
    { label: t`Fat`, eaten: macros?.fat ?? null, target: target?.fat ?? null },
  ];
  return (
    <div className="grid gap-4">
      {day ? <CoachWeek {...day} /> : null}
      <section className="grid gap-2 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading>{t`Food calories`}</SectionHeading>
          {day ? (
            <div>
              <Input
                size="sm"
                type="date"
                aria-label={t`Day`}
                value={day.date}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  if (next) day.onDate(next);
                }}
              />
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <p className="text-heading2 tabular-nums">
            {summary?.knownItems
              ? t`${summary.includesEstimates ? "≈ " : ""}${Math.round(summary.kcal)} kcal`
              : "—"}
          </p>
          {target?.kcal != null ? (
            <p className="text-body-sm text-muted-foreground tabular-nums">{t`Target ${target.kcal} kcal`}</p>
          ) : null}
        </div>
        {target?.kcal && summary?.knownItems ? (
          <Progress
            aria-label={t`Food calories`}
            value={Math.min(100, (100 * summary.kcal) / target.kcal)}
          />
        ) : null}
        {summary?.unknownItems ? (
          <p className="text-body-sm text-muted-foreground">{t`${plural(summary.unknownItems, { one: "Calories are missing for # food item.", other: "Calories are missing for # food items." })}`}</p>
        ) : null}
        {macroRows.some((row) => row.eaten !== null || row.target !== null) ? (
          <>
            <dl className="grid grid-cols-3 gap-2 pt-2 text-body-sm">
              {macroRows.map((row) => (
                <div key={row.label}>
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="tabular-nums">
                    {row.eaten === null ? "—" : grams(row.eaten)}
                    {row.target === null ? null : (
                      <span className="text-muted-foreground">{t` of ${grams(row.target)}`}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {macros?.partial || macros?.includesEstimates ? (
              <p className="text-body-sm text-muted-foreground">
                {macros.partial && macros.includesEstimates
                  ? t`Macro totals include estimates and have missing values.`
                  : macros.partial
                    ? t`Some macro values are missing.`
                    : t`Macro totals include estimates.`}
              </p>
            ) : null}
          </>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
          <div>
            <SectionHeading>{t`Water`}</SectionHeading>
            <span className="tabular-nums">
              {summary?.waterMl != null ? t`${summary.waterMl} ml` : "—"}
            </span>
            {target?.waterMl != null ? (
              <span className="text-body-sm text-muted-foreground">{t` of ${target.waterMl} ml`}</span>
            ) : null}
          </div>
          <Button variant="secondary" size="sm" onClick={onWater}>{t`Log water`}</Button>
        </div>
      </section>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onLog(true)}>{t`Estimate from text or photo`}</Button>
        <Button variant="secondary" onClick={() => onLog(false)}>{t`Enter manually`}</Button>
      </div>
      {day ? (
        <CoachDayMeals botId={day.botId} date={day.date} onOpen={day.onEdit} onLog={day.onLog} />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="grid gap-2">
          <SectionHeading>{t`Plan & cook`}</SectionHeading>
          <CoachLinks
            links={[
              { label: t`Meal plan`, icon: CalendarDays, onClick: () => onOpen("planned_meal") },
              { label: t`Recipes`, icon: BookOpen, onClick: () => onOpen("recipe") },
              {
                label: t`Meal templates`,
                icon: LayoutTemplate,
                onClick: () => onOpen("meal_template"),
              },
            ]}
          />
        </section>
        <section className="grid gap-2">
          <SectionHeading>{t`Food diary`}</SectionHeading>
          <CoachLinks
            links={[
              { label: t`Food entries`, icon: List, onClick: () => onOpen("meal") },
              { label: t`Saved foods`, icon: Bookmark, onClick: () => onOpen("food") },
              {
                label: t`Daily targets`,
                icon: Target,
                onClick: () => (target ? onOpen("nutrition_target") : onSetTarget()),
              },
            ]}
          />
        </section>
      </div>
      <details>
        <summary className="cursor-pointer font-medium text-body-sm">{t`Groceries`}</summary>
        <div className="pt-2">
          <CoachLinks
            links={[
              {
                label: t`Shopping list`,
                icon: ShoppingCart,
                onClick: () => onOpen("shopping_item"),
              },
              { label: t`Pantry`, icon: Archive, onClick: () => onOpen("pantry_item") },
              { label: t`Shopping trips`, icon: Receipt, onClick: () => onOpen("shopping_trip") },
            ]}
          />
        </div>
        {day ? <ShoppingReminder botId={day.botId} /> : null}
      </details>
    </div>
  );
}

export function CoachTargetFields({
  target,
  change,
}: {
  target: Extract<CoachPayload, { kind: "nutrition_target" }>;
  change: (target: Extract<CoachPayload, { kind: "nutrition_target" }>) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <CoachNumberField
        label={t`Calories per day (kcal)`}
        step={1}
        value={target.kcal}
        onChange={(kcal) => change({ ...target, kcal: kcal === null ? null : Math.round(kcal) })}
      />
      <CoachNumberField
        label={t`Protein (g)`}
        value={target.protein}
        onChange={(protein) => change({ ...target, protein })}
      />
      <CoachNumberField
        label={t`Carbohydrates (g)`}
        value={target.carbs}
        onChange={(carbs) => change({ ...target, carbs })}
      />
      <CoachNumberField
        label={t`Fat (g)`}
        value={target.fat}
        onChange={(fat) => change({ ...target, fat })}
      />
      <CoachNumberField
        label={t`Water per day (ml)`}
        step={1}
        value={target.waterMl ?? null}
        onChange={(waterMl) =>
          change({ ...target, waterMl: waterMl === null ? null : Math.round(waterMl) })
        }
      />
    </div>
  );
}
