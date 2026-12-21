import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import {
  MAX_PAIRED_DEVICE_NAME_LENGTH,
  PHONE_PAIRING_SUCCESS_MS,
  parsePhonePairingParams,
  parsePhonePairingUrl,
} from "@rakazo/contracts";
import Constants from "expo-constants";
import { Stack, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { CommonActions } from "expo-router/react-navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CodeScanner } from "../../components/native/code-scanner";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import { cancelHeaderOptions } from "../../components/native/sheet-header";
import { apiBaseWarning, displaySavedServer, isManagedDistribution } from "../../lib/api/endpoint";
import { errorText } from "../../lib/api/user-error";
import { pairedSessionStack, pairingBlockedByEditor } from "../../lib/auth/auth-routing";
import { pairWithDesktopServer } from "../../lib/auth/phone-pairing";
import { CallKeyboardContext } from "../../lib/calls/call-keyboard-context";
import { hasIncomingShare } from "../../lib/composer/incoming-share";
import { useSideInsets } from "../../lib/layout/side-insets";
import { announceToScreenReader } from "../../lib/native/announce";
import { useMobileTokens } from "../../lib/native/native";
import { useSave } from "../../lib/query/query";
import { confirmUnsentSendLoss } from "../../lib/thread/send/unsent-send-warning";

function singleParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function defaultPhoneDeviceName(): string {
  const name = Constants.deviceName?.trim();
  if (Platform.OS === "ios") {
    const fallback = Platform.isPad ? "iPad" : "iPhone";
    return name && name !== fallback ? name : Constants.platform?.ios?.model?.trim() || fallback;
  }
  if (Platform.OS === "android") {
    const { Brand, Model } = Platform.constants;
    if (name && name !== Model && name !== "Android") return name;
    const brand = Brand?.trim();
    if (brand && Model && !Model.toLowerCase().startsWith(brand.toLowerCase()))
      return `${brand[0]?.toUpperCase()}${brand.slice(1)} ${Model}`;
    return Model || "Android";
  }
  return name || "Phone";
}

export default function PairScreen() {
  const call = useContext(CallKeyboardContext);
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ server?: string | string[]; code?: string | string[] }>();
  const linkServer = singleParam(params.server);
  const linkCode = singleParam(params.code);
  const fromLink = Boolean(linkServer || linkCode);

  const [suggestedName] = useState(() =>
    defaultPhoneDeviceName().slice(0, MAX_PAIRED_DEVICE_NAME_LENGTH),
  );
  const [deviceName, setDeviceName] = useState(suggestedName);
  const [connected, setConnected] = useState(false);
  const [pastedLink, setPastedLink] = useState("");
  const [scannedLink, setScannedLink] = useState("");
  const [manual, setManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  const pairingAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pairingAbort.current?.abort();
    };
  }, []);

  function close() {
    if (!active.current) return;
    active.current = false;
    pairingAbort.current?.abort();
    if (router.canGoBack()) router.back();
    else router.replace("/sign-in");
  }

  function fail(message: string) {
    setError(message);
    announceToScreenReader(message);
  }

  const parsed = fromLink
    ? parsePhonePairingParams(linkServer, linkCode)
    : scannedLink || pastedLink.trim()
      ? parsePhonePairingUrl(scannedLink || pastedLink)
      : null;
  const parsedReasonError =
    parsed && !parsed.ok
      ? parsed.reason === "insecure-http"
        ? t`Public servers need https://. HTTP only works on your local network.`
        : parsed.reason === "invalid-code"
          ? t`This pairing code is invalid. Create a new one on your computer.`
          : t`That doesn’t look like a Taskilo pairing link.`
      : null;

  const connect = useSave({
    save: async (target: { server: string; code: string }) => {
      setError(null);
      const current = navigation.getState();
      if (!current) return false;
      if (pairingBlockedByEditor(current)) {
        fail(t`Cancel pairing, finish your edits, then open the pairing link again.`);
        return false;
      }
      if (!(await confirmUnsentSendLoss("server-switch"))) {
        return false;
      }
      if (!active.current) return false;
      const controller = new AbortController();
      pairingAbort.current = controller;
      try {
        await pairWithDesktopServer({
          server: target.server,
          code: target.code,
          deviceName: deviceName.trim() || suggestedName,
          signal: controller.signal,
        });
      } catch (err) {
        if (active.current) fail(errorText(err, t`Could not pair with that computer`));
        return;
      } finally {
        if (pairingAbort.current === controller) pairingAbort.current = null;
      }
      if (!active.current) return;
      setConnected(true);
      announceToScreenReader(t`Connection established`);
    },
  });
  useTimeout(
    () => {
      if (!active.current) return;
      const stack = navigation.getState();
      if (!stack) return;
      navigation.dispatch({
        ...CommonActions.reset(pairedSessionStack(stack, hasIncomingShare())),
        target: stack.key,
      });
    },
    connected ? PHONE_PAIRING_SUCCESS_MS : null,
  );
  const busy = connect.pending;

  if (connected)
    return (
      <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: tokens.background }}>
        <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            paddingHorizontal: 24,
          }}
        >
          <NativeSymbol
            ios="checkmark.circle.fill"
            android="checkmark-circle"
            size={64}
            color={tokens.success}
          />
          <Text
            accessibilityRole="header"
            style={{
              color: tokens.foreground,
              fontSize: 22,
              fontWeight: "600",
              textAlign: "center",
            }}
          >{t`Connection established`}</Text>
          <Text style={{ color: tokens.mutedForeground, fontSize: 16, textAlign: "center" }}>
            {deviceName.trim() || suggestedName}
          </Text>
        </View>
      </SafeAreaView>
    );

  const isPlainHttp = parsed?.ok ? parsed.server.startsWith("http://") : false;
  const blockedAddress = parsed?.ok ? apiBaseWarning(parsed.server) : null;

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: tokens.background }}>
      <Stack.Screen
        options={{
          title: t`Pair with computer`,
          ...cancelHeaderOptions(t`Cancel`, close),
        }}
      />
      <KeyboardAvoidingView
        enabled={!call}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          style={sideInsets}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingHorizontal: 24,
            paddingTop: 16,
            paddingBottom: 24,
            gap: 16,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {!fromLink && !scannedLink ? (
            <>
              <Text style={{ color: tokens.mutedForeground, fontSize: 15, lineHeight: 21 }}>
                {t`On your computer, open Settings → Mobile Connect and choose Connect a phone.`}
              </Text>
              {!manual ? (
                <>
                  <CodeScanner
                    title={t`Scan QR code`}
                    types={["qr"]}
                    fallback={t`Paste the pairing link or allow camera access in Settings.`}
                    accept={(data) => data}
                    onCode={(data) => {
                      if (!parsePhonePairingUrl(data).ok) {
                        fail(t`Scan the QR code shown in Taskilo on your computer.`);
                        return;
                      }
                      setError(null);
                      setScannedLink(data);
                    }}
                  />
                  <NativeActionButton
                    prominence="plain"
                    label={t`Paste pairing link`}
                    onPress={() => {
                      setError(null);
                      setManual(true);
                    }}
                  />
                  {!isManagedDistribution() ? (
                    <NativeActionButton
                      prominence="plain"
                      label={t`Use a custom server`}
                      onPress={() => router.replace("/server")}
                    />
                  ) : null}
                </>
              ) : (
                <TextInput
                  testID="pairing-link-input"
                  accessibilityLabel={t`Pairing link`}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect={false}
                  editable={!busy}
                  onChangeText={(value) => {
                    setPastedLink(value);
                    setError(null);
                  }}
                  placeholder="taskilo://pair?…"
                  placeholderTextColor={tokens.mutedForeground}
                  returnKeyType="done"
                  style={{
                    backgroundColor: tokens.muted,
                    borderRadius: 13,
                    padding: 16,
                    color: tokens.foreground,
                    fontSize: 16,
                  }}
                  secureTextEntry
                  value={pastedLink}
                />
              )}
            </>
          ) : null}

          {parsed?.ok ? (
            <View
              style={{
                backgroundColor: tokens.muted,
                borderRadius: 13,
                padding: 16,
                gap: 6,
              }}
            >
              <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
                {isPlainHttp ? t`Local network (HTTP)` : t`Encrypted connection (HTTPS)`}
              </Text>
              <Text
                testID="pairing-server-address"
                selectable
                style={{ color: tokens.foreground, fontSize: 16, fontWeight: "500" }}
              >
                {displaySavedServer(parsed.server)}
              </Text>
              {!blockedAddress ? (
                <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginTop: 4 }}>
                  {isPlainHttp
                    ? t`Works while this phone is on the same Wi-Fi network as your computer.`
                    : t`Only connect if you opened this code on your own computer.`}
                </Text>
              ) : null}
            </View>
          ) : null}

          {(blockedAddress ?? error ?? parsedReasonError) ? (
            <Text accessibilityRole="alert" style={{ color: tokens.destructive, fontSize: 14 }}>
              {blockedAddress
                ? t`This app requires HTTPS. Create a new code using an HTTPS address on your computer.`
                : (error ?? parsedReasonError)}
            </Text>
          ) : null}

          {parsed?.ok && !blockedAddress ? (
            <>
              <View style={{ gap: 6 }}>
                <Text
                  style={{ color: tokens.mutedForeground, fontSize: 13 }}
                >{t`Device name`}</Text>
                <TextInput
                  accessibilityLabel={t`Device name`}
                  autoCorrect={false}
                  editable={!busy}
                  maxLength={MAX_PAIRED_DEVICE_NAME_LENGTH}
                  onChangeText={setDeviceName}
                  placeholder={suggestedName}
                  returnKeyType="done"
                  selectTextOnFocus
                  style={{
                    backgroundColor: tokens.muted,
                    borderRadius: 13,
                    padding: 16,
                    color: tokens.foreground,
                    fontSize: 16,
                  }}
                  value={deviceName}
                />
              </View>
              <NativeActionButton
                disabled={busy}
                label={busy ? t`Connecting…` : t`Connect`}
                onPress={() => {
                  if (parsed?.ok) connect.run({ server: parsed.server, code: parsed.code });
                }}
              />
            </>
          ) : null}
          {!fromLink && (manual || scannedLink) ? (
            <NativeActionButton
              disabled={busy}
              prominence="plain"
              label={t`Back to scanner`}
              onPress={() => {
                setManual(false);
                setPastedLink("");
                setScannedLink("");
                setError(null);
              }}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
