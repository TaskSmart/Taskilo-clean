import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachPayload } from "@rakazo/contracts";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { useSave } from "../../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";

const NOT_RATED = "none";

export type CoachCardioRecord = Omit<CoachEntry, "entry"> & {
  entry: Extract<CoachPayload, { kind: "cardio" }>;
};

/** How hard a completed run felt, saved on its cardio record. Imported cardio is read-only. */
export function CoachNativeRunEffort({
  botId,
  cardio,
}: {
  botId: string;
  cardio: CoachCardioRecord;
}) {
  const { t } = useLingui();
  const save = useSave({
    save: (effort: number | null, send) =>
      send("coach/save", {
        botId,
        id: cardio.id,
        date: cardio.date,
        expectedRevision: cardio.revision,
        entry: { ...cardio.entry, effort },
      }),
    onSaved: refreshCoachReads,
  });
  const effort = cardio.entry.effort ?? null;
  if (cardio.entry.source)
    return effort ? (
      <SettingsGroup>
        <SettingsRow title={t`Effort`} value={t`${effort} of 10`} />
      </SettingsGroup>
    ) : null;
  return (
    <SettingsGroup footer={save.error?.message}>
      <MenuPicker
        label={t`How hard was it?`}
        value={effort ? String(effort) : NOT_RATED}
        disabled={save.pending}
        choices={[
          { key: NOT_RATED, label: t`Not rated` },
          ...Array.from({ length: 10 }, (_, index) => {
            const value = index + 1;
            return {
              key: String(value),
              label: value === 1 ? t`1, easy` : value === 10 ? t`10, all out` : String(value),
            };
          }),
        ]}
        onChange={(key) => save.run(key === NOT_RATED ? null : Number(key))}
      />
    </SettingsGroup>
  );
}
