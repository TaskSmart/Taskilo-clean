import { useLingui } from "@lingui/react/macro";
import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { authHeaders } from "../lib/api/api";
import { currentSessionGeneration } from "../lib/api/session";
import { useMobileTokens } from "../lib/native/native";
import { useAppForeground } from "../lib/platform/app-foreground";
import { frontDeskUrl } from "../lib/platform/front-desk";

export default function FrontDesk() {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const uri = frontDeskUrl();
  if (!uri || !focused || !foreground) return null;
  return <DeskWebView key={uri} uri={uri} />;
}

function DeskWebView({ uri }: { uri: string }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [authorization, setAuthorization] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const generation = currentSessionGeneration();
    const prepare = async () => {
      try {
        const headers = await authHeaders(null);
        if (!live) return;
        if (
          !headers.authorization ||
          generation !== currentSessionGeneration() ||
          uri !== frontDeskUrl()
        ) {
          setFailed(true);
          return;
        }
        setAuthorization(headers.authorization);
      } catch {
        if (live) setFailed(true);
      }
    };
    void prepare();
    return () => {
      live = false;
    };
  }, [uri]);

  return (
    <SafeAreaView
      edges={["bottom"]}
      style={[styles.screen, { backgroundColor: tokens.background }]}
    >
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.message, { color: tokens.foreground }]}>
          {t`Could not open Front Desk. Go back and try again.`}
        </Text>
      ) : authorization ? (
        <WebView
          source={{ uri, headers: { Authorization: authorization } }}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(request) => request.url === uri}
          onError={() => setFailed(true)}
          onHttpError={(event) => {
            if (event.nativeEvent.url === uri) setFailed(true);
          }}
          onContentProcessDidTerminate={() => setFailed(true)}
          onRenderProcessGone={() => setFailed(true)}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          mediaCapturePermissionGrantType="prompt"
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          mixedContentMode="never"
          incognito={Platform.OS === "ios"}
          cacheEnabled={false}
          saveFormDataDisabled
          webviewDebuggingEnabled={false}
        />
      ) : (
        <ActivityIndicator accessibilityLabel={t`Opening Front Desk`} style={styles.message} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  message: { padding: 16, textAlign: "center" },
});
