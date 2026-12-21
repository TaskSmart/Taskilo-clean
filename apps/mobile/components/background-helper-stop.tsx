import { Alert } from "react-native";
import { errorText } from "../lib/api/user-error";
import type { MobileArtifactTarget } from "../lib/artifacts/artifact-open";
import { useI18n } from "../lib/i18n/i18n";
import { useSave } from "../lib/query/query";
import { useThreadReadOnly } from "../lib/thread/thread-read-only";
import { NativeActionButton } from "./native/native-action-button";

export function BackgroundHelperStop({
  target,
  messageId,
}: {
  target: MobileArtifactTarget;
  messageId: string;
}) {
  const { t } = useI18n();
  const readOnly = useThreadReadOnly();
  const stop = useSave({
    save: (_, send) => send("threads/stop", { ...target, helperMessageId: messageId }),
    onFailed: (cause) => Alert.alert(t("Failed to stop work"), errorText(cause)),
  });
  if (readOnly) return null;
  return (
    <NativeActionButton
      label={t("Stop")}
      prominence="plain"
      busy={stop.pending}
      onPress={() => stop.run()}
    />
  );
}
