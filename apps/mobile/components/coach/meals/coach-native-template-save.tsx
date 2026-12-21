import { useLingui } from "@lingui/react/macro";
import { coachDate, newClientId } from "@rakazo/core";
import { useState } from "react";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { useSave } from "../../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

/** Keeps a saved meal, or one serving of a saved recipe, as a template to log again. */
export function NativeTemplateSave({ botId, sourceId }: { botId: string; sourceId: string }) {
  const { t } = useLingui();
  // One id per attempt, so a retried save after a lost answer keeps one template.
  const [id] = useState(newClientId);
  const [saved, setSaved] = useState(false);
  const save = useSave({
    save: (_, send) =>
      send("coach/nutrition/saveTemplate", { botId, id, date: coachDate(), sourceId }),
    onSaved: () => {
      refreshCoachReads();
      setSaved(true);
    },
  });
  return (
    <SettingsGroup footer={save.error ? errorText(save.error) : undefined}>
      <SettingsRow
        title={saved ? t`Saved as a meal template` : t`Save as template`}
        disabled={saved || save.pending}
        onPress={() => save.run()}
      />
    </SettingsGroup>
  );
}
