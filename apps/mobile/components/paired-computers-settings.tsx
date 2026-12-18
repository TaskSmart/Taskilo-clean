import type { UserDeviceSummary } from "@rakazo/contracts";
import type { UserDevicesController } from "@rakazo/core";
import { useFocusEffect } from "expo-router";
import { useCallback, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../lib/api-request-owner";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { createMobileUserDevices } from "../lib/user-devices";
import { NativeActionButton } from "./native/native-action-button";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";

export function PairedComputersSettings({ userId }: { userId?: string }) {
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  return userId ? <FocusedComputers key={`${owner}:${userId}`} owner={owner} /> : null;
}
function FocusedComputers({ owner }: { owner: string }) {
  const [controller, setController] = useState<UserDevicesController | null>(null);
  useFocusEffect(
    useCallback(() => {
      const next = createMobileUserDevices(owner);
      setController(next);
      void next.load();
      return () => {
        next.dispose();
        setController(null);
      };
    }, [owner]),
  );
  return controller ? <ComputerList controller={controller} /> : null;
}
function ComputerList({ controller }: { controller: UserDevicesController }) {
  const { t } = useI18n(),
    tokens = useMobileTokens();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const disabled = state.pending || state.reload || !state.loaded;
  function confirm(device: UserDeviceSummary) {
    if (!controller.current() || disabled) return;
    Alert.alert(t("Remove computer?"), `${device.name}\n${t("This computer will lose access.")}`, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: () => {
          if (controller.current()) void controller.remove(device.deviceId);
        },
      },
    ]);
  }
  return (
    <SettingsGroup label={t("Your computers")}>
      {state.pending && !state.loaded ? (
        <View style={{ padding: 16 }}>
          <ActivityIndicator />
        </View>
      ) : null}
      {state.error ? (
        <View style={{ padding: 16 }}>
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {state.error === "remove_failed"
              ? t("Could not remove computer")
              : t("Could not load computers")}
          </Text>
        </View>
      ) : null}
      {state.loaded && !state.devices.length ? (
        <SettingsRow title={t("No paired computers")} />
      ) : null}
      {state.devices.map((device) => (
        <SettingsRow
          key={device.deviceId}
          title={device.name}
          detail={device.connected ? t("Connected") : t("Offline")}
          trailing={
            <NativeActionButton
              label={t("Remove")}
              prominence="quiet"
              disabled={disabled}
              onPress={() => confirm(device)}
            />
          }
        />
      ))}
      <SettingsRow
        title={t("Reload")}
        accessibilityRole="button"
        disabled={state.pending}
        onPress={() => void controller.load()}
      />
    </SettingsGroup>
  );
}
