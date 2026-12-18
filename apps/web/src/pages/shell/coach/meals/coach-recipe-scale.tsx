import { useLingui } from "@lingui/react/macro";
import type { CoachPayload } from "@rakazo/contracts";
import { scaleCoachRecipe } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { CoachNumberField } from "../coach-fields";

type Recipe = Extract<CoachPayload, { kind: "recipe" }>;

/** Resizes the recipe being edited to another number of servings; saving stays with the editor. */
export function CoachRecipeScale({
  recipe,
  onScale,
}: {
  recipe: Recipe;
  onScale: (recipe: Recipe) => void;
}) {
  const { t } = useLingui();
  const [servings, setServings] = useState<number | null>();
  if (servings === undefined)
    return (
      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!recipe.servings}
          onClick={() => setServings(recipe.servings)}
        >
          {t`Scale recipe`}
        </Button>
      </div>
    );
  const valid = servings !== null && servings >= 0.25 && servings <= 100;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <CoachNumberField
        label={t`Servings to make`}
        min={0.25}
        value={servings}
        onChange={setServings}
      />
      <Button
        type="button"
        disabled={!valid}
        onClick={() => {
          if (valid) onScale(scaleCoachRecipe(recipe, servings));
          setServings(undefined);
        }}
      >
        {t`Scale`}
      </Button>
      <Button type="button" variant="ghost" onClick={() => setServings(undefined)}>
        {t`Cancel`}
      </Button>
    </div>
  );
}
