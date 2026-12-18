import { useLingui } from "@lingui/react/macro";
import type { CoachPlanReview, RpcOutput } from "@rakazo/contracts";
import { useState } from "react";
import { errorText } from "../../lib/api/user-error";
import { useSave } from "../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachField } from "./coach-native-fields";

type Imported = RpcOutput<"coach/training/importProgram">;

/** Reads a pasted program into a plan the owner reviews; nothing is saved until they do. */
export function NativeProgramImport({
  botId,
  onReview,
}: {
  botId: string;
  onReview: (draft: CoachPlanReview) => void;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const [imported, setImported] = useState<Imported>();
  const read = useSave({
    save: (_, send) => send("coach/training/importProgram", { botId, text }),
    onSaved: (result: Imported) =>
      result.skipped.length ? setImported(result) : onReview(result.plan),
  });
  const footer = read.error
    ? errorText(read.error)
    : imported
      ? [t`These lines were left out:`, ...imported.skipped].join("\n")
      : undefined;
  return (
    <>
      <CoachField
        label={t`Import a program`}
        placeholder={t`Program text`}
        multiline
        maxLength={20_000}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setImported(undefined);
        }}
      />
      <SettingsGroup footer={footer}>
        {imported ? (
          <SettingsRow
            title={t`Review plan`}
            chevron="right"
            onPress={() => onReview(imported.plan)}
          />
        ) : (
          <SettingsRow
            title={read.pending ? t`Reading…` : t`Read program`}
            disabled={!text.trim() || read.pending}
            onPress={() => read.run()}
          />
        )}
      </SettingsGroup>
    </>
  );
}
