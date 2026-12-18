import { useLingui } from "@lingui/react/macro";
import type { CoachMeal } from "@rakazo/core";
import { coachSubstituteFood, coachSubstituteName } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { CoachTextField } from "../coach-fields";
import { CoachFoodSearch } from "../coach-food-search";

type Item = CoachMeal["items"][number];

/** Replaces one ingredient with a saved food, scaled to its amount, or with a typed name. */
export function CoachItemSubstitute({
  botId,
  item,
  onSwap,
  onCancel,
}: {
  botId: string;
  item: Item;
  onSwap: (item: Item) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const [name, setName] = useState("");
  return (
    <fieldset className="grid gap-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-label font-medium">{t`Swap ${item.name}`}</legend>
      <CoachFoodSearch
        botId={botId}
        onAdd={(foodId, food) => onSwap(coachSubstituteFood(item, foodId, food))}
      />
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <CoachTextField
            label={t`Or another ingredient`}
            value={name}
            maxLength={120}
            onChange={setName}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={!name.trim()}
          onClick={() => onSwap(coachSubstituteName(item, name))}
        >
          {t`Swap`}
        </Button>
      </div>
      <Button type="button" variant="ghost" className="justify-self-start" onClick={onCancel}>
        {t`Cancel`}
      </Button>
    </fieldset>
  );
}
