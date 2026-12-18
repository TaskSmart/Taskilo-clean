import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

/** The owner's recipes that use pantry stock, soonest-expiring first. */
export function NativePantryRecipes({
  botId,
  date,
  onOpen,
}: {
  botId: string;
  date: string;
  onOpen: (recipe: CoachEntry) => void;
}) {
  const { t } = useLingui();
  const matches = useScreenQuery(rpcQuery("coach/pantryRecipes", { botId, date }));
  const recipes = matches.data?.recipes ?? [];
  if (!recipes.length) return null;
  return (
    <SettingsGroup label={t`Cook from your pantry`}>
      {recipes.map(({ recipe, inPantry, ingredients, expiringSoon }) =>
        recipe.entry.kind === "recipe" ? (
          <SettingsRow
            key={recipe.id}
            title={recipe.entry.name}
            detail={expiringSoon ? t`Use soon` : undefined}
            value={t`${inPantry} of ${ingredients} in stock`}
            chevron="right"
            onPress={() => onOpen(recipe)}
          />
        ) : null,
      )}
    </SettingsGroup>
  );
}
