import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachKind, CoachPayload, RpcOutput } from "@rakazo/contracts";
import { Button, SectionHeading } from "@rakazo/ui-web";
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

export function CoachNutrition({
  summary,
  onLog,
  onSetTarget,
  onOpen,
  day,
}: {
  summary: RpcOutput<"coach/today"> | undefined;
  /** The day the total covers, so each meal behind it can be opened. */
  day?: { botId: string; date: string; onEdit: (record: CoachEntry) => void };
  onLog: (estimate: boolean) => void;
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
      <section className="grid gap-2 rounded-xl border border-border bg-card p-4">
        <SectionHeading>{t`Food calories`}</SectionHeading>
        <p className="text-heading2 tabular-nums">
          {summary?.knownItems
            ? t`${summary.includesEstimates ? "≈ " : ""}${Math.round(summary.kcal)} kcal`
            : "—"}
        </p>
        {target?.kcal != null ? (
          <p className="text-body-sm text-muted-foreground tabular-nums">
            {t`Target ${target.kcal} kcal`}
          </p>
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
      </section>
      {day ? <CoachDayMeals botId={day.botId} date={day.date} onOpen={day.onEdit} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onLog(true)}>{t`Estimate from text or photo`}</Button>
        <Button variant="secondary" onClick={() => onLog(false)}>{t`Enter manually`}</Button>
      </div>
      <CoachLinks
        links={[
          { label: t`Food entries`, icon: List, onClick: () => onOpen("meal") },
          { label: t`Saved foods`, icon: Bookmark, onClick: () => onOpen("food") },
          {
            label: t`Meal templates`,
            icon: LayoutTemplate,
            onClick: () => onOpen("meal_template"),
          },
          {
            label: t`Daily targets`,
            icon: Target,
            onClick: () => (target ? onOpen("nutrition_target") : onSetTarget()),
          },
          { label: t`Recipes`, icon: BookOpen, onClick: () => onOpen("recipe") },
          { label: t`Meal plan`, icon: CalendarDays, onClick: () => onOpen("planned_meal") },
          { label: t`Shopping list`, icon: ShoppingCart, onClick: () => onOpen("shopping_item") },
          { label: t`Pantry`, icon: Archive, onClick: () => onOpen("pantry_item") },
          { label: t`Shopping trips`, icon: Receipt, onClick: () => onOpen("shopping_trip") },
        ]}
      />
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
