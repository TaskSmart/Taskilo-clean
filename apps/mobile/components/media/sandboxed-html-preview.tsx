import { withSandboxedArtifactCsp } from "@rakazo/core";
import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

/**
 * Renders bot-authored HTML in a WebView that cannot reach the app's session:
 * a fresh `source.html` load has no cookies/local storage from the rest of
 * the app, `domStorageEnabled`/file access/shared cookies are explicitly off,
 * and navigation is limited to the preview document itself. The CSP meta tag
 * (the same policy as the web viewer) blocks outbound network requests.
 */
function isPreviewDocument(url: string): boolean {
  return url === "about:blank" || url === "about:blank/";
}

export function SandboxedHtmlPreview({
  html,
  appShell = false,
  background = "white",
  scrollEnabled = true,
  onMessage,
}: {
  html: string;
  /** Only the shared, host-authored MCP shell may bypass the artifact policy. */
  appShell?: boolean;
  background?: string;
  scrollEnabled?: boolean;
  onMessage?: (data: string, reply: (message: object) => void) => void;
}) {
  const webview = useRef<WebView<object>>(null);
  return (
    <View style={styles.container}>
      <WebView
        ref={webview}
        source={{ html: appShell ? html : withSandboxedArtifactCsp(html), baseUrl: "about:blank" }}
        scrollEnabled={scrollEnabled}
        injectedJavaScriptBeforeContentLoaded={
          onMessage && !appShell
            ? `window.addEventListener("message", function(event) { if (event.source !== window) return; try { window.ReactNativeWebView.postMessage(JSON.stringify(event.data)); } catch (_) {} }); true;`
            : undefined
        }
        allowsLinkPreview={false}
        originWhitelist={appShell ? ["*"] : undefined}
        onMessage={
          onMessage
            ? (event) =>
                onMessage(event.nativeEvent.data, (message) => {
                  const encoded = JSON.stringify(message).replace(/</g, "\\u003c");
                  webview.current?.injectJavaScript(`window.postMessage(${encoded}, "*"); true;`);
                })
            : undefined
        }
        style={[styles.webview, { backgroundColor: background }]}
        javaScriptEnabled
        domStorageEnabled={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        mixedContentMode="never"
        cacheEnabled={false}
        onShouldStartLoadWithRequest={({ url }) =>
          isPreviewDocument(url) || (appShell && url === "about:srcdoc")
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  // The default is not a theme color: HTML written for a white page leaves its own text dark,
  // so the canvas has to be white in dark mode too.
  webview: { flex: 1 },
});
