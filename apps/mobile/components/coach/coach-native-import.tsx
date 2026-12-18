import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachImportKind, CoachImportPreview } from "@rakazo/contracts";
import { COACH_IMPORT_MAX_BYTES } from "@rakazo/contracts";
import { coachHistoryFile } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useState } from "react";
import { ScrollView } from "react-native";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { useSave } from "../../lib/query/query";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "../settings/settings-group";

export function NativeCoachImport({ botId, onDone }: { botId: string; onDone: () => void }) {
  const { t } = useLingui();
  const [review, setReview] = useState<{ archive: string; preview: CoachImportPreview }>();
  const [selected, setSelected] = useState<CoachImportKind[]>([]);
  const [imported, setImported] = useState<number>();
  const names = { meal: t`Meals`, cardio: t`Cardio` };
  const kinds = ["meal", "cardio"] as const;
  useScreenHeader({ title: t`Import history`, action: { label: t`Overview`, onPress: onDone } });
  const preview = useSave({
    save: async (_action: undefined, send) => {
      const selected = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain", "application/octet-stream"],
        copyToCacheDirectory: true,
      });
      if (selected.canceled || !selected.assets[0]) return null;
      const file = new File(selected.assets[0].uri);
      let archive: string | null;
      try {
        if (file.size > COACH_IMPORT_MAX_BYTES)
          throw new Error(t`Choose a JSON export smaller than 5 MB.`);
        archive = coachHistoryFile(await file.text());
      } finally {
        await bestEffort(
          "remove temporary Coach activity export",
          Promise.resolve().then(() => file.delete()),
        );
      }
      if (!archive) throw new Error(t`Choose a complete activity export in JSON format.`);
      return { archive, preview: await send("coach/previewImport", { botId, archive }) };
    },
    onSaved: (review) => {
      if (!review) return;
      setReview(review);
      setImported(undefined);
      setSelected(kinds.filter((kind) => review.preview.counts[kind].ready > 0));
    },
  });
  const apply = useSave({
    save: (action: { archive: string; fingerprint: string; kinds: CoachImportKind[] }, send) =>
      send("coach/importHistory", { botId, ...action }),
    onSaved: ({ imported }) => {
      setReview(undefined);
      setImported(imported);
      refreshCoachReads();
    },
  });
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic">
      <SettingsGroup
        footer={
          preview.error?.message ??
          (imported === undefined && !review
            ? t`Import meals and cardio from your previous activity export.`
            : undefined)
        }
      >
        <SettingsRow
          title={preview.pending ? t`Reading export…` : t`Choose JSON export`}
          disabled={preview.pending || apply.pending}
          onPress={() => preview.run(undefined)}
        />
        {imported === undefined ? null : (
          <SettingsRow
            title={plural(imported, { one: "Imported # entry.", other: "Imported # entries." })}
          />
        )}
      </SettingsGroup>
      {review ? (
        <SettingsGroup footer={apply.error?.message}>
          {kinds.map((kind) => {
            const { ready, existing, skipped } = review.preview.counts[kind];
            return (
              <SettingsSwitch
                key={kind}
                label={names[kind]}
                detail={t`${ready} ready, ${existing} already saved, ${skipped} skipped`}
                value={selected.includes(kind)}
                disabled={!ready || preview.pending || apply.pending}
                onChange={(on) =>
                  setSelected(on ? [...selected, kind] : selected.filter((entry) => entry !== kind))
                }
              />
            );
          })}
          <SettingsRow
            title={apply.pending ? t`Importing…` : t`Import selected`}
            disabled={!selected.length || preview.pending || apply.pending}
            onPress={() =>
              apply.run({
                archive: review.archive,
                fingerprint: review.preview.fingerprint,
                kinds: selected,
              })
            }
          />
        </SettingsGroup>
      ) : null}
    </ScrollView>
  );
}
