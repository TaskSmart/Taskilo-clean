import { useLingui } from "@lingui/react/macro";
import type { CoachRoutePoint } from "@rakazo/contracts";
import { requireOptionalNativeModule } from "expo-modules-core";
import { lazy, Suspense, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMobileTokens } from "../../lib/native/native";
import { GlassIconButton } from "../native/glass-icon-button";
import { NativeActionButton } from "../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { androidStreetMapEnabled } from "./location/map-enabled";
import { RouteDrawing, ZoomableRoute } from "./running/route-drawing";

const StreetMap = lazy(() => import("./location/street-map"));
const NativeMap = lazy(() => import("./coach-route-map"));
type Recording = {
  time: string;
  distance: string;
  speed: string;
  pace: string;
  active: boolean;
  pending: boolean;
  error?: string;
  change: () => void;
  finish: () => void;
};
type Props = { points: readonly CoachRoutePoint[]; live?: Recording };

function RunPanel({ live }: { live: Recording }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <ScrollView
      style={{ flexGrow: 0, maxHeight: "45%" }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12, gap: 14 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10 }}>
        {[
          [t`Time`, live.time],
          [t`Distance`, live.distance],
          [t`Speed`, live.speed],
          [t`Average pace`, live.pace],
        ].map(([label, value]) => (
          <View
            key={label}
            accessible
            style={{ flexGrow: 1, flexBasis: "25%", minWidth: 140, paddingHorizontal: 4 }}
          >
            <Text style={{ fontSize: 14, color: tokens.mutedForeground }}>{label}</Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                fontSize: 25,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
                color: tokens.foreground,
              }}
            >
              {value}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <NativeActionButton
            label={live.active ? t`Pause` : t`Resume`}
            disabled={live.pending}
            onPress={live.change}
            fill
          />
        </View>
        <View style={{ flex: 1 }}>
          <NativeActionButton
            prominence="secondary"
            label={t`Finish`}
            disabled={live.pending}
            onPress={live.finish}
            fill
          />
        </View>
      </View>
      {live.error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {live.error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

export function CoachRoutePreview({ points, live }: Props) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const nativeMap =
    androidStreetMapEnabled() ||
    (Platform.OS === "ios" && Boolean(requireOptionalNativeModule("ExpoMaps")));
  const label = nativeMap ? t`Full-screen map` : t`Full-screen route`;
  const close = () => setOpen(false);
  if (!points.length && !live) return null;
  return (
    <>
      <SettingsGroup>
        {points.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => setOpen(true)}
            style={{ backgroundColor: tokens.muted }}
          >
            <RouteDrawing points={points} width={320} height={180} />
          </Pressable>
        ) : null}
        <SettingsRow title={label} onPress={() => setOpen(true)} />
      </SettingsGroup>
      {open ? (
        <Modal presentationStyle="fullScreen" animationType="slide" onRequestClose={close}>
          <GestureHandlerRootView style={{ flex: 1, backgroundColor: tokens.card }}>
            <SafeAreaView style={{ flex: 1 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                }}
              >
                <GlassIconButton
                  accessibilityLabel={t`Close`}
                  ios="xmark"
                  android="close"
                  onPress={close}
                  size={44}
                />
                <Text
                  style={{
                    flex: 1,
                    textAlign: "center",
                    marginRight: 44,
                    fontWeight: "600",
                    fontSize: 17,
                    color: tokens.foreground,
                  }}
                >
                  {live ? (live.active ? t`Recording` : t`Paused`) : t`Recorded route`}
                </Text>
              </View>
              <View
                onLayout={({
                  nativeEvent: {
                    layout: { width, height },
                  },
                }) => setSize({ width, height })}
                style={{ flex: 1, backgroundColor: tokens.muted, justifyContent: "center" }}
              >
                {!points.length ? (
                  <Text style={{ textAlign: "center", color: tokens.foreground }}>
                    {live?.active ? t`Waiting for GPS…` : t`No GPS points`}
                  </Text>
                ) : size.width > 0 && size.height > 0 ? (
                  nativeMap ? (
                    <Suspense fallback={<ActivityIndicator />}>
                      {androidStreetMapEnabled() ? (
                        <StreetMap points={points} {...size} live={!!live} />
                      ) : (
                        <NativeMap points={points} {...size} live={!!live} />
                      )}
                    </Suspense>
                  ) : (
                    <ZoomableRoute points={points} {...size} />
                  )
                ) : null}
              </View>
              {live ? <RunPanel live={live} /> : null}
            </SafeAreaView>
          </GestureHandlerRootView>
        </Modal>
      ) : null}
    </>
  );
}
