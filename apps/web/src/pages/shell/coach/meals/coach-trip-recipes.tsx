import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { Button, Checkbox, Label, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachNumberField } from "../coach-fields";

type Need = RpcOutput<"coach/nutrition/recipesShopping">["items"][number];

/** Builds shopping list items from chosen recipes, less what the pantry and the list already hold. */
export function CoachTripRecipes({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const [servings, setServings] = useState(new Map<string, number | null>());
  const [needs, setNeeds] = useState<Need[]>();
  const [toggled, setToggled] = useState(new Set<number>());
  const [added, setAdded] = useState<number>();
  const recipes = useQuery({
    ...queries.coach.entries.queryOptions({ input: { botId, kind: "recipe" } }),
    enabled: open,
  });
  const check = useSave({
    save: (_, rpc) =>
      rpc.coach.nutrition.recipesShopping({
        botId,
        date,
        recipes: [...servings].map(([recipeId, count]) => ({
          id: recipeId,
          ...(count ? { servings: count } : {}),
        })),
      }),
    onSaved: (result) => {
      setToggled(new Set());
      setNeeds(result.items);
    },
  });
  const add = useSave({
    save: (items: Need[], rpc) =>
      rpc.coach.nutrition.addShopping({
        botId,
        date,
        items: items.map(({ name, quantity, unit }) => ({ name, quantity, unit })),
      }),
    stale: [queries.coach.entries.key(), queries.coach.recipeShopping.key()],
    onSaved: (result) => {
      setAdded(result.added);
      setNeeds(undefined);
      setServings(new Map());
      setOpen(false);
    },
  });
  if (!open)
    return (
      <div className="grid justify-items-start gap-1">
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          {t`Shop for recipes`}
        </Button>
        {added !== undefined ? (
          <p role="status" className="text-body-sm text-muted-foreground">
            {t`Added ${added} items to your shopping list.`}
          </p>
        ) : null}
      </div>
    );
  const choices = (recipes.data?.entries ?? []).flatMap((record) =>
    record.entry.kind === "recipe" ? [{ id: record.id, entry: record.entry }] : [],
  );
  const chosen = (needs ?? []).filter(
    (need, index) => need.have !== "list" && (need.have === "pantry") === toggled.has(index),
  );
  return (
    <fieldset className="grid gap-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-label font-medium">{t`Shop for recipes`}</legend>
      {recipes.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {recipes.isSuccess && !choices.length ? (
        <p className="text-body-sm text-muted-foreground">{t`No recipes yet.`}</p>
      ) : null}
      {!needs
        ? choices.map((recipe) => {
            const checked = servings.has(recipe.id);
            return (
              <div key={recipe.id} className="grid gap-2">
                <div className="flex items-center gap-2 text-body-sm">
                  <Checkbox
                    id={`${id}-${recipe.id}`}
                    checked={checked}
                    onCheckedChange={() => {
                      const next = new Map(servings);
                      if (checked) next.delete(recipe.id);
                      else next.set(recipe.id, recipe.entry.servings);
                      setServings(next);
                    }}
                  />
                  <Label htmlFor={`${id}-${recipe.id}`}>{recipe.entry.name}</Label>
                </div>
                {checked ? (
                  <CoachNumberField
                    label={t`Servings to cook`}
                    min={0.25}
                    value={servings.get(recipe.id) ?? null}
                    onChange={(count) => setServings(new Map(servings).set(recipe.id, count))}
                  />
                ) : null}
              </div>
            );
          })
        : needs.map((need, index) => (
            <div key={`${need.name}-${need.unit}`} className="flex items-center gap-2 text-body-sm">
              <Checkbox
                id={`${id}-need-${index}`}
                checked={chosen.includes(need)}
                disabled={need.have === "list"}
                onCheckedChange={() => {
                  const next = new Set(toggled);
                  if (next.has(index)) next.delete(index);
                  else next.add(index);
                  setToggled(next);
                }}
              />
              <Label htmlFor={`${id}-need-${index}`} className="flex-1">
                {need.name}
                <span className="ms-2 text-muted-foreground tabular-nums">
                  {[need.quantity, need.unit].filter((part) => part !== "").join(" ")}
                </span>
              </Label>
              {need.have ? (
                <span className="text-muted-foreground">
                  {need.have === "pantry" ? t`In pantry` : t`On your list`}
                </span>
              ) : null}
            </div>
          ))}
      {check.error ? <Notice tone="error">{errorText(check.error)}</Notice> : null}
      {add.error ? <Notice tone="error">{errorText(add.error)}</Notice> : null}
      <div className="flex gap-2">
        {!needs ? (
          <Button
            type="button"
            disabled={!servings.size || check.pending}
            onClick={() => check.run(undefined)}
          >
            {t`Check pantry`}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={!chosen.length || add.pending}
            onClick={() => add.run(chosen)}
          >
            {t`Add ${chosen.length} items`}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => (needs ? setNeeds(undefined) : setOpen(false))}
        >
          {needs ? t`Back` : t`Cancel`}
        </Button>
      </div>
    </fieldset>
  );
}
