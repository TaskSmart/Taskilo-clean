import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { coachShoppingToggle } from "@rakazo/core";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { useMobileTokens } from "../../../lib/native/native";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeSymbol } from "../../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

export function NativeShoppingChecklist({ botId, onAdd }: { botId: string; onAdd: () => void }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const items = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "shopping_item" }));
  const toggle = useSave({
    save: (record: CoachEntry, send) => send("coach/save", coachShoppingToggle(botId, record)),
    onSaved: () => refreshCoachReads(),
  });
  const error = toggle.error ?? items.error;
  return (
    <SettingsGroup label={t`Checklist`} footer={error ? errorText(error) : undefined}>
      <SettingsRow tinted title={t`Add item`} onPress={onAdd} chevron="right" />
      {items.isPending ? <SettingsRow title={t`Loading…`} /> : null}
      {items.data?.entries.map((record) => {
        const { entry } = record;
        if (entry.kind !== "shopping_item") return null;
        return (
          <SettingsRow
            key={record.id}
            title={entry.name}
            value={[entry.quantity, entry.unit].join(" ").trim()}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: entry.purchased }}
            dimmed={entry.purchased}
            leading={
              <NativeSymbol
                ios={entry.purchased ? "checkmark.circle.fill" : "circle"}
                android={entry.purchased ? "checkmark-circle" : "ellipse-outline"}
                color={entry.purchased ? tokens.foreground : tokens.mutedForeground}
              />
            }
            disabled={toggle.pending}
            onPress={() => toggle.run(record)}
          />
        );
      })}
    </SettingsGroup>
  );
}
