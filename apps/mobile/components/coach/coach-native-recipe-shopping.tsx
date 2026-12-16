import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { useMobileTokens } from "../../lib/native/native";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

/** Reviews a saved recipe's ingredients against the pantry and list before adding them. */
export function NativeRecipeShopping({ botId, recipeId }: { botId: string; recipeId: string }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [open, setOpen] = useState(false);
  // Ingredients turned away from their default: in, unless the pantry has them or the list does.
  const [toggled, setToggled] = useState(new Set<string>());
  const [added, setAdded] = useState<number>();
  const items = useScreenQuery(rpcQuery("coach/recipeShopping", { botId, recipeId }), {
    enabled: open,
  });
  const add = useSave({
    save: (names: string[], send) => send("coach/addRecipeShopping", { botId, recipeId, names }),
    onSaved: (result) => {
      setAdded(result.added);
      setOpen(false);
    },
  });
  if (!open)
    return (
      <SettingsGroup
        footer={added === undefined ? undefined : t`Added ${added} items to your shopping list.`}
      >
        <SettingsRow
          title={t`Add to shopping list`}
          chevron="right"
          onPress={() => setOpen(true)}
        />
      </SettingsGroup>
    );
  const rows = items.data?.items ?? [];
  const chosen = rows.filter(
    (item) =>
      item.have !== "list" &&
      (item.have === "pantry" ? toggled.has(item.name) : !toggled.has(item.name)),
  );
  const toggle = (name: string) => {
    const next = new Set(toggled);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setToggled(next);
  };
  return (
    <SettingsGroup label={t`Add to shopping list`} footer={add.error?.message}>
      {items.isPending ? <SettingsRow title={t`Loading…`} /> : null}
      {items.error ? <SettingsRow title={items.error.message} /> : null}
      {rows.map((item) => {
        const checked = chosen.includes(item);
        return (
          <SettingsRow
            key={item.name}
            title={item.name}
            detail={
              item.have === "pantry"
                ? t`In pantry`
                : item.have === "list"
                  ? t`On your list`
                  : [item.quantity, item.unit].filter((part) => part !== "").join(" ")
            }
            disabled={item.have === "list"}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: item.have === "list" }}
            onPress={() => toggle(item.name)}
            trailing={
              checked ? (
                <NativeSymbol
                  ios="checkmark"
                  android="checkmark"
                  color={tokens.primary}
                  size={17}
                />
              ) : null
            }
          />
        );
      })}
      <SettingsRow
        title={t`Add ${chosen.length} items`}
        tinted
        disabled={!chosen.length || add.pending}
        onPress={() => add.run(chosen.map((item) => item.name))}
      />
      <SettingsRow title={t`Cancel`} onPress={() => setOpen(false)} />
    </SettingsGroup>
  );
}
