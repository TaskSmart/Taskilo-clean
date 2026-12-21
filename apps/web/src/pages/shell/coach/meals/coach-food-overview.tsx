import { useLingui } from "@lingui/react/macro";
import { coachFoodSummary, coachMealForReview, coachMenuDate } from "@rakazo/core";
import { Button, Checkbox, SectionHeading } from "@rakazo/ui-web";
import { CoachRecipeShopping } from "../coach-recipe-shopping";
import { CoachTemplateSave } from "./coach-template-save";
export function CoachFoodOverview({
  botId,
  id,
  date,
  entry,
  onLogMeal,
  onSchedule,
  onEdit,
}: {
  onEdit: () => void;
  botId: string;
  id: string;
  date: string;
  entry: Parameters<typeof coachFoodSummary>[0];
  onLogMeal?: (entry: ReturnType<typeof coachMealForReview>) => void;
  onSchedule?: () => void;
}) {
  const { t, i18n } = useLingui();
  const { kcal, protein, carbs, fat } = coachFoodSummary(entry);
  const recipe = entry.kind === "recipe" ? entry : undefined;
  const info =
    entry.kind === "meal"
      ? [coachMenuDate(date, i18n.locale), entry.time].filter(Boolean).join(", ")
      : entry.kind === "food"
        ? entry.portion
        : recipe
          ? recipe.servings === 1
            ? t`1 serving`
            : t`${recipe.servings} servings`
          : undefined;
  const estimated =
    entry.kind === "meal" &&
    (entry.source === "photo_estimate" || entry.source === "text_estimate");
  const energy = !kcal
    ? t`Calories unknown`
    : kcal.missing
      ? t`${kcal.kcal} kcal, some unknown`
      : estimated
        ? t`≈ ${kcal.kcal} kcal`
        : t`${kcal.kcal} kcal`;
  const logLabel =
    entry.kind === "meal"
      ? t`Log again`
      : entry.kind === "recipe"
        ? t`Log one serving`
        : t`Log this food`;
  const nutrition = recipe ? t`Per serving` : t`Nutrition`;
  const macros = [
    protein === null ? null : t`Protein ${protein} g`,
    carbs === null ? null : t`Carbs ${carbs} g`,
    fat === null ? null : t`Fat ${fat} g`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-heading2">{entry.name}</h3>
          {info ? <p className="text-body-sm text-muted-foreground">{info}</p> : null}
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={onEdit}>{t`Edit`}</Button>
      </div>
      <section className="grid gap-1 rounded-xl border border-border bg-card p-4">
        <SectionHeading>{nutrition}</SectionHeading>
        <p className="font-medium tabular-nums">{energy}</p>
        {macros ? <p className="text-body-sm text-muted-foreground">{macros}</p> : null}
      </section>
      {onLogMeal ? (
        <Button type="button" onClick={() => onLogMeal(coachMealForReview(id, entry))}>
          {logLabel}
        </Button>
      ) : null}
      {recipe && onSchedule ? (
        <Button type="button" variant="secondary" onClick={onSchedule}>{t`Plan a meal`}</Button>
      ) : null}
      {entry.kind !== "food" ? (
        <section className="grid gap-2">
          <SectionHeading>
            {recipe
              ? recipe.servings === 1
                ? t`Ingredients for 1 serving`
                : t`Ingredients for ${recipe.servings} servings`
              : t`Foods`}
          </SectionHeading>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {entry.items.map((item, index) => (
              <li key={index} className="flex items-center justify-between gap-3 p-3">
                {recipe ? <Checkbox key={item.name + item.portion} aria-label={item.name} /> : null}
                <div className="min-w-0 flex-1 break-words">
                  {item.name}
                  <div className="text-body-sm text-muted-foreground">{item.portion}</div>
                </div>
                {recipe || item.kcal === null ? null : (
                  <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">{t`${Math.round(item.kcal)} kcal`}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {recipe?.instructions ? (
        <section className="grid gap-2">
          <SectionHeading>{t`Instructions`}</SectionHeading>
          <p className="whitespace-pre-wrap break-words">{recipe.instructions}</p>
        </section>
      ) : null}
      {recipe ? <CoachRecipeShopping botId={botId} recipeId={id} /> : null}
      {recipe || entry.kind === "meal" ? <CoachTemplateSave botId={botId} sourceId={id} /> : null}
    </div>
  );
}
