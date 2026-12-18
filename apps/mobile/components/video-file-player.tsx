import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useState } from "react";
import { Text, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";

type Props = { uri: string; onLoadError: () => void; accessibilityLabel: string; style: object };
const NativeVideoView = requireOptionalNativeModule("TaskiloVideoView")
  ? requireNativeView<Props>("TaskiloVideoView")
  : null;

/** Local authenticated cache only; older binaries retain the existing share/download actions. */
export function VideoFilePlayer({ uri, name }: { uri: string; name: string }) {
  return <VideoDocument key={uri} uri={uri} name={name} />;
}

function VideoDocument({ uri, name }: { uri: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();
  const tokens = useMobileTokens();
  return !failed && NativeVideoView && uri.startsWith("file:///") ? (
    <NativeVideoView
      uri={uri}
      accessibilityLabel={name}
      onLoadError={() => setFailed(true)}
      style={{ flex: 1 }}
    />
  ) : (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ color: tokens.destructive }}>{t("Could not play that clip.")}</Text>
    </View>
  );
}
