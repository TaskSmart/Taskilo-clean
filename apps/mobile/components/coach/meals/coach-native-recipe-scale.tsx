import { useLingui } from "@lingui/react/macro";
import type { CoachPayload } from "@rakazo/contracts";
import { scaleCoachRecipe } from "@rakazo/core";
import { useState } from "react";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachNumber } from "../coach-native-fields";

type Recipe = Extract<CoachPayload, { kind: "recipe" }>;

/** Resizes the recipe being edited to another number of servings; saving stays with the editor. */
export function NativeRecipeScale({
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
      <SettingsGroup>
        <SettingsRow
          title={t`Scale recipe`}
          disabled={!recipe.servings}
          onPress={() => setServings(recipe.servings)}
        />
      </SettingsGroup>
    );
  const valid = servings !== null && servings >= 0.25 && servings <= 100;
  return (
    <>
      <CoachNumber label={t`Servings to make`} value={servings} onChange={setServings} />
      <SettingsGroup>
        <SettingsRow
          title={t`Scale`}
          tinted
          disabled={!valid}
          onPress={() => {
            if (valid) onScale(scaleCoachRecipe(recipe, servings));
            setServings(undefined);
          }}
        />
        <SettingsRow title={t`Cancel`} onPress={() => setServings(undefined)} />
      </SettingsGroup>
    </>
  );
}
