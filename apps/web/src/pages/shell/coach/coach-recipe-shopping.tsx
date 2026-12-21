import { useLingui } from "@lingui/react/macro";
import { Button, Checkbox, Label, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

/** Reviews a saved recipe's ingredients against the pantry and list before adding them. */
export function CoachRecipeShopping({ botId, recipeId }: { botId: string; recipeId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  // Ingredients turned away from their default: in, unless the pantry has them or the list does.
  const [toggled, setToggled] = useState(new Set<string>());
  const [added, setAdded] = useState<number>();
  const items = useQuery({
    ...queries.coach.recipeShopping.queryOptions({ input: { botId, recipeId } }),
    enabled: open,
  });
  const add = useSave({
    save: (names: string[], rpc) => rpc.coach.addRecipeShopping({ botId, recipeId, names }),
    stale: [queries.coach.recipeShopping.key(), queries.coach.entries.key()],
    onSaved: (result) => {
      setAdded(result.added);
      setOpen(false);
    },
  });
  if (!open)
    return (
      <div className="grid justify-items-start gap-1">
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          {t`Add to shopping list`}
        </Button>
        {added !== undefined ? (
          <p role="status" className="text-body-sm text-muted-foreground">
            {t`Added ${added} items to your shopping list.`}
          </p>
        ) : null}
      </div>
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
    <fieldset className="grid gap-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-label font-medium">{t`Add to shopping list`}</legend>
      {items.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {items.error ? <Notice tone="error">{items.error.message}</Notice> : null}
      {rows.map((item) => {
        const id = `${recipeId}-${item.name}`;
        const checked = chosen.includes(item);
        return (
          <div key={item.name} className="flex items-center gap-2 text-body-sm">
            <Checkbox
              id={id}
              checked={checked}
              disabled={item.have === "list"}
              onCheckedChange={() => toggle(item.name)}
            />
            <Label htmlFor={id} className="flex-1">
              {item.name}
              <span className="ms-2 text-muted-foreground tabular-nums">
                {[item.quantity, item.unit].filter((part) => part !== "").join(" ")}
              </span>
            </Label>
            {item.have ? (
              <span className="text-muted-foreground">
                {item.have === "pantry" ? t`In pantry` : t`On your list`}
              </span>
            ) : null}
          </div>
        );
      })}
      {add.error ? <Notice tone="error">{add.error.message}</Notice> : null}
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={!chosen.length || add.pending}
          onClick={() => add.run(chosen.map((item) => item.name))}
        >
          {t`Add ${chosen.length} items`}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          {t`Cancel`}
        </Button>
      </div>
    </fieldset>
  );
}
