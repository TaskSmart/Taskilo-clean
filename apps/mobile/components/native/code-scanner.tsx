import { useLingui } from "@lingui/react/macro";
import type { BarcodeScanningResult, BarcodeType, CameraView } from "expo-camera";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useIsFocused } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Modal, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMobileTokens } from "../../lib/native/native";
import { useAppActive } from "../../lib/platform/app-foreground";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

export function CodeScanner({
  title,
  types,
  fallback,
  accept,
  onCode,
}: {
  title: string;
  types: BarcodeType[];
  fallback: string;
  accept: (data: string) => string | null | undefined;
  onCode: (code: string) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const active = useAppActive();
  const focused = useIsFocused();
  const [Preview, setPreview] = useState<typeof CameraView>();
  const opening = useRef(false);
  const accepting = useRef(false);
  function close() {
    accepting.current = false;
    setPreview(undefined);
  }
  function unavailable() {
    close();
    Alert.alert(t`Camera unavailable`, fallback);
  }
  async function open() {
    if (opening.current) return;
    opening.current = true;
    try {
      // Metro can report a missing native module as fatal even inside a guarded import.
      if (!requireOptionalNativeModule("ExpoCamera")) return unavailable();
      const { Camera, CameraView } = await import("expo-camera");
      // isAvailableAsync is web-only. Native cameras report failures through onMountError.
      const status = await Camera.getCameraPermissionsAsync();
      const permission =
        status.granted || !status.canAskAgain
          ? status
          : await Camera.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t`Camera access is off`, fallback);
        return;
      }
      accepting.current = true;
      setPreview(() => CameraView);
    } catch {
      unavailable();
    } finally {
      opening.current = false;
    }
  }
  function scanned({ data }: BarcodeScanningResult) {
    if (!accepting.current || !active || !focused) return;
    const code = accept(data);
    if (!code) return;
    close();
    onCode(code);
  }
  return (
    <>
      <SettingsGroup>
        <SettingsRow title={title} onPress={open} />
      </SettingsGroup>
      {Preview && focused ? (
        <Modal presentationStyle="pageSheet" animationType="slide" onRequestClose={close}>
          <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
            <View style={{ flex: 1 }}>
              {active ? (
                <Preview
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{
                    barcodeTypes: types,
                  }}
                  onBarcodeScanned={scanned}
                  onMountError={unavailable}
                />
              ) : null}
            </View>
            <SettingsGroup>
              <SettingsRow title={t`Cancel`} onPress={close} />
            </SettingsGroup>
          </SafeAreaView>
        </Modal>
      ) : null}
    </>
  );
}
