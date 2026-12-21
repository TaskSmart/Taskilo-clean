import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { useState } from "react";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { useMobileTokens } from "../../../lib/native/native";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeSymbol } from "../../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachNumber } from "../coach-native-fields";

type Need = RpcOutput<"coach/nutrition/recipesShopping">["items"][number];

/** Builds shopping list items from chosen recipes, less what the pantry and the list already hold. */
export function NativeTripRecipes({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [open, setOpen] = useState(false);
  const [servings, setServings] = useState(new Map<string, number | null>());
  const [needs, setNeeds] = useState<Need[]>();
  const [toggled, setToggled] = useState(new Set<number>());
  const [added, setAdded] = useState<number>();
  const recipes = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "recipe" }), {
    enabled: open,
  });
  const check = useSave({
    save: (_: undefined, send) =>
      send("coach/nutrition/recipesShopping", {
        botId,
        date,
        recipes: [...servings].map(([id, count]) => ({
          id,
          ...(count ? { servings: count } : {}),
        })),
      }),
    onSaved: (result) => {
      setToggled(new Set());
      setNeeds(result.items);
    },
  });
  const add = useSave({
    save: (items: Need[], send) =>
      send("coach/nutrition/addShopping", {
        botId,
        date,
        items: items.map(({ name, quantity, unit }) => ({ name, quantity, unit })),
      }),
    onSaved: (result) => {
      refreshCoachReads();
      setAdded(result.added);
      setNeeds(undefined);
      setServings(new Map());
      setOpen(false);
    },
  });
  const checkmark = (checked: boolean) =>
    checked ? (
      <NativeSymbol ios="checkmark" android="checkmark" color={tokens.primary} size={17} />
    ) : null;
  if (!open)
    return (
      <SettingsGroup
        footer={added === undefined ? undefined : t`Added ${added} items to your shopping list.`}
      >
        <SettingsRow title={t`Shop for recipes`} chevron="right" onPress={() => setOpen(true)} />
      </SettingsGroup>
    );
  if (needs) {
    const chosen = needs.filter(
      (need, index) => need.have !== "list" && (need.have === "pantry") === toggled.has(index),
    );
    return (
      <SettingsGroup
        label={t`Shop for recipes`}
        footer={add.error ? errorText(add.error) : undefined}
      >
        {needs.map((need, index) => {
          const checked = chosen.includes(need);
          return (
            <SettingsRow
              key={`${need.name}-${need.unit}`}
              title={need.name}
              detail={
                need.have === "pantry"
                  ? t`In pantry`
                  : need.have === "list"
                    ? t`On your list`
                    : [need.quantity, need.unit].filter((part) => part !== "").join(" ")
              }
              disabled={need.have === "list"}
              accessibilityRole="checkbox"
              accessibilityState={{ checked, disabled: need.have === "list" }}
              onPress={() => {
                const next = new Set(toggled);
                if (next.has(index)) next.delete(index);
                else next.add(index);
                setToggled(next);
              }}
              trailing={checkmark(checked)}
            />
          );
        })}
        <SettingsRow
          title={t`Add ${chosen.length} items`}
          tinted
          disabled={!chosen.length || add.pending}
          onPress={() => add.run(chosen)}
        />
        <SettingsRow title={t`Back`} onPress={() => setNeeds(undefined)} />
      </SettingsGroup>
    );
  }
  const choices = (recipes.data?.entries ?? []).flatMap((record) =>
    record.entry.kind === "recipe" ? [{ id: record.id, entry: record.entry }] : [],
  );
  return (
    <>
      <SettingsGroup
        label={t`Shop for recipes`}
        footer={check.error ? errorText(check.error) : undefined}
      >
        {recipes.isPending ? <SettingsRow title={t`Loading…`} /> : null}
        {recipes.isSuccess && !choices.length ? <SettingsRow title={t`No recipes yet`} /> : null}
        {choices.map((recipe) => {
          const checked = servings.has(recipe.id);
          return (
            <SettingsRow
              key={recipe.id}
              title={recipe.entry.name}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              onPress={() => {
                const next = new Map(servings);
                if (checked) next.delete(recipe.id);
                else next.set(recipe.id, recipe.entry.servings);
                setServings(next);
              }}
              trailing={checkmark(checked)}
            />
          );
        })}
      </SettingsGroup>
      {choices
        .filter((recipe) => servings.has(recipe.id))
        .map((recipe) => (
          <CoachNumber
            key={recipe.id}
            label={t`Servings of ${recipe.entry.name}`}
            value={servings.get(recipe.id) ?? null}
            onChange={(count) => setServings(new Map(servings).set(recipe.id, count))}
          />
        ))}
      <SettingsGroup>
        <SettingsRow
          title={t`Check pantry`}
          tinted
          disabled={!servings.size || check.pending}
          onPress={() => check.run(undefined)}
        />
        <SettingsRow title={t`Cancel`} onPress={() => setOpen(false)} />
      </SettingsGroup>
    </>
  );
}
