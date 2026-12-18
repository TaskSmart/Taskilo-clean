import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../../lib/query/query";

/** The owner's recipes that use pantry stock, soonest-expiring first. */
export function CoachPantryRecipes({
  botId,
  date,
  onOpen,
}: {
  botId: string;
  date: string;
  onOpen: (recipe: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const matches = useQuery(queries.coach.pantryRecipes.queryOptions({ input: { botId, date } }));
  const recipes = matches.data?.recipes ?? [];
  if (!recipes.length) return null;
  return (
    <section className="grid gap-2">
      <SectionHeading>{t`Cook from your pantry`}</SectionHeading>
      {recipes.map(({ recipe, inPantry, ingredients, expiringSoon }) =>
        recipe.entry.kind === "recipe" ? (
          <button
            key={recipe.id}
            type="button"
            className="grid gap-1 rounded-lg border border-border p-3 text-start hover:bg-muted"
            onClick={() => onOpen(recipe)}
          >
            <span className="truncate font-medium">{recipe.entry.name}</span>
            <span className="flex gap-3 text-body-sm tabular-nums">
              <span className="text-muted-foreground">{t`${inPantry} of ${ingredients} in stock`}</span>
              {expiringSoon ? <span className="text-muted-foreground">{t`Use soon`}</span> : null}
            </span>
          </button>
        ) : null,
      )}
    </section>
  );
}
