import { useLingui } from "@lingui/react/macro";
import { coachBarcodeDigits } from "@rakazo/core";
import type { BarcodeScanningResult, CameraView } from "expo-camera";
import { useIsFocused } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Modal, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMobileTokens } from "../../lib/native/native";
import { useAppActive } from "../../lib/platform/app-foreground";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

export function ScanFoodBarcode({ onCode }: { onCode: (code: string) => void }) {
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
    Alert.alert(t`Camera unavailable`, t`Type or paste the barcode instead.`);
  }
  async function open() {
    if (opening.current) return;
    opening.current = true;
    try {
      // Older installed clients can still use the text field without the native scanner.
      const { Camera, CameraView } = await import("expo-camera");
      if (!(await CameraView.isAvailableAsync())) return unavailable();
      const status = await Camera.getCameraPermissionsAsync();
      const permission =
        status.granted || !status.canAskAgain
          ? status
          : await Camera.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          t`Camera access is off`,
          t`Type or paste the barcode, or allow camera access in Settings.`,
        );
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
    const digits = coachBarcodeDigits(data);
    if (!digits) return;
    close();
    onCode(digits);
  }
  return (
    <>
      <SettingsGroup>
        <SettingsRow title={t`Scan barcode`} onPress={open} />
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
                    barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "itf14"],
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
