import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { getLiveVoiceMediaHost, subscribeLiveVoiceMedia } from "../../lib/calls/live-voice-media";

export function LiveVoiceMediaHost() {
  const host = useSyncExternalStore(subscribeLiveVoiceMedia, getLiveVoiceMediaHost);
  if (!host) return null;
  const failed = () => host.receive({ kind: "failed" });
  return (
    <View
      style={styles.hidden}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <WebView
        ref={(view) => {
          host.send = view ? (command) => view.postMessage(JSON.stringify(command)) : undefined;
        }}
        source={{ uri: host.url }}
        originWhitelist={[new URL(host.url).origin]}
        onShouldStartLoadWithRequest={({ url }) => url === host.url}
        onMessage={({ nativeEvent }) => {
          if (nativeEvent.url !== host.url) return;
          try {
            host.receive(JSON.parse(nativeEvent.data));
          } catch {
            failed();
          }
        }}
        onError={failed}
        onHttpError={failed}
        onRenderProcessGone={failed}
        onContentProcessDidTerminate={failed}
        mediaCapturePermissionGrantType="grantIfSameHostElseDeny"
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowFileAccess={false}
        domStorageEnabled={false}
        mixedContentMode="never"
        setSupportMultipleWindows={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        cacheEnabled={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
