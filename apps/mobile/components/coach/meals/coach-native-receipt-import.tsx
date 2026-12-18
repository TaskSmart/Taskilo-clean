import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { ensureAiDataConsent } from "@rakazo/core";
import { errorText } from "../../../lib/api/user-error";
import { useSave } from "../../../lib/query/query";
import { promptAiConsent } from "../../../lib/settings/ai-consent";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { mealPhoto } from "../coach-native-meal";

/** Reads a receipt or shopping photo into a draft trip. The user reviews it before anything is saved. */
export function NativeReceiptImport({
  botId,
  onRead,
  onCancel,
}: {
  botId: string;
  onRead: (read: RpcOutput<"coach/nutrition/readReceipt">) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const read = useSave({
    save: async (source: "camera" | "library", send) => {
      const photo = await mealPhoto(source);
      if (photo === null) return null;
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => send("aiConsent/status", { botId, uses: ["model"] }),
        allow: (input) => send("aiConsent/allow", input),
        prompt: promptAiConsent,
      });
      return send("coach/nutrition/readReceipt", { botId, photo }, { timeoutMs: 50_000 });
    },
    onSaved: (result) => {
      if (result) onRead(result);
    },
  });
  return (
    <SettingsGroup footer={read.error ? errorText(read.error) : undefined}>
      <SettingsRow
        title={read.pending ? t`Reading…` : t`Take photo`}
        disabled={read.pending}
        onPress={() => read.run("camera")}
      />
      <SettingsRow
        title={t`Choose photo`}
        disabled={read.pending}
        onPress={() => read.run("library")}
      />
      <SettingsRow title={t`Cancel`} disabled={read.pending} onPress={onCancel} />
    </SettingsGroup>
  );
}
