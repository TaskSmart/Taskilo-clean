import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { newClientId } from "@rakazo/core";
import { useState } from "react";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { useSave } from "../../../lib/query/query";
import { SettingsGroup, SettingsInputRow, SettingsRow } from "../../settings/settings-group";

/** Keeps a recorded cardio route to run again. Shows nothing for cardio without a route. */
export function CoachNativeRouteSave({
  botId,
  cardio,
  onSaved,
}: {
  botId: string;
  cardio: CoachEntry;
  onSaved?: (routeId: string) => void;
}) {
  const { t } = useLingui();
  const [id] = useState(newClientId);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(cardio.entry.kind === "cardio" ? cardio.entry.name : "");
  const save = useSave({
    save: (routeName: string, send) =>
      send("coach/training/saveRoute", { botId, id, cardioId: cardio.id, name: routeName }),
    onSaved: () => {
      refreshCoachReads();
      onSaved?.(id);
    },
  });
  if (cardio.entry.kind !== "cardio" || !cardio.entry.route) return null;
  if (save.input && !save.pending && !save.error)
    return (
      <SettingsGroup>
        <SettingsRow title={t`Route saved`} />
      </SettingsGroup>
    );
  return (
    <SettingsGroup label={naming ? t`Route name` : undefined} footer={save.error?.message}>
      {naming ? (
        <SettingsInputRow
          accessibilityLabel={t`Route name`}
          value={name}
          maxLength={120}
          editable={!save.pending}
          onChangeText={setName}
        />
      ) : null}
      <SettingsRow
        title={save.pending ? t`Saving…` : t`Save route`}
        prominent={naming}
        disabled={save.pending || (naming && !name.trim())}
        onPress={() => (naming ? save.run(name.trim()) : setNaming(true))}
      />
    </SettingsGroup>
  );
}
