import { useLingui } from "@lingui/react/macro";
import type { CoachMeal } from "@rakazo/core";
import { coachSubstituteFood, coachSubstituteName } from "@rakazo/core";
import { useState } from "react";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachField } from "../coach-native-fields";
import { NativeFoodSearch } from "../coach-native-food";

type Item = CoachMeal["items"][number];

/** Replaces one ingredient with a saved food, scaled to its amount, or with a typed name. */
export function NativeItemSubstitute({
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
    <>
      <NativeFoodSearch
        botId={botId}
        onAdd={(foodId, food) => onSwap(coachSubstituteFood(item, foodId, food))}
      />
      <CoachField
        label={t`Or another ingredient`}
        maxLength={120}
        value={name}
        onChangeText={setName}
      />
      <SettingsGroup>
        <SettingsRow
          title={t`Swap ${item.name}`}
          tinted
          disabled={!name.trim()}
          onPress={() => onSwap(coachSubstituteName(item, name))}
        />
        <SettingsRow title={t`Cancel`} onPress={onCancel} />
      </SettingsGroup>
    </>
  );
}
