import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachShoppingToggle } from "@rakazo/core";
import { Button, Checkbox, Label } from "@rakazo/ui-web";
import { useId } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";

export function CoachShoppingRow({
  botId,
  record,
  onEdit,
}: {
  botId: string;
  record: CoachEntry;
  onEdit: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const toggle = useSave({
    save: (item: CoachEntry, rpc) => rpc.coach.save(coachShoppingToggle(botId, item)),
    stale: [
      queries.coach.entries.key(),
      queries.coach.entry.key(),
      queries.coach.recipeShopping.key(),
    ],
  });
  const { entry } = record;
  if (entry.kind !== "shopping_item") return null;
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center gap-3">
        <Checkbox
          id={id}
          checked={entry.purchased}
          disabled={toggle.pending}
          onCheckedChange={() => toggle.run(record)}
        />
        <Label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
          <span
            className={
              entry.purchased ? "break-words text-muted-foreground line-through" : "break-words"
            }
          >
            {entry.name}
          </span>
        </Label>
        <span className="text-body-sm text-muted-foreground tabular-nums">
          {[entry.quantity, entry.unit].join(" ").trim()}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={toggle.pending}
          onClick={onEdit}
          aria-label={t`Edit ${entry.name}`}
        >{t`Edit`}</Button>
      </div>
      {toggle.error ? <Notice tone="error">{toggle.error.message}</Notice> : null}
    </div>
  );
}
