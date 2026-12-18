import { useLingui } from "@lingui/react/macro";
import type { CoachRoutePoint } from "@rakazo/contracts";
import { coachRouteDrawing, coachRouteSegments } from "@rakazo/core";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo-modules-core";
import { lazy, Suspense, useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";
import { useMobileTokens } from "../../lib/native/native";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

const NativeMap = lazy(() => import("./coach-route-map"));
const width = 320;
const height = 180;

export function CoachRoutePreview({ points }: { points: readonly CoachRoutePoint[] }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [map, setMap] = useState(false);
  const nativeMap =
    (Platform.OS === "ios" ||
      (Platform.OS === "android" && Constants.expoConfig?.extra?.coachNativeMap === true)) &&
    Boolean(requireOptionalNativeModule("ExpoMaps"));
  if (!points.length) return null;
  const drawing = (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t`Recorded route`}
      style={{ backgroundColor: tokens.muted }}
    >
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {coachRouteDrawing(points, width, height).map((segment, index) =>
          segment.length === 1 ? (
            <Circle
              key={index}
              cx={segment[0]?.x}
              cy={segment[0]?.y}
              r={3}
              fill={tokens.foreground}
            />
          ) : (
            <Polyline
              key={index}
              points={segment.map(({ x, y }) => `${x},${y}`).join(" ")}
              fill="none"
              stroke={tokens.foreground}
              strokeWidth={3}
              strokeLinejoin="round"
            />
          ),
        )}
      </Svg>
    </View>
  );
  return (
    <SettingsGroup>
      {map ? (
        <Suspense fallback={drawing}>
          <NativeMap segments={coachRouteSegments(points)} color={tokens.foreground} />
        </Suspense>
      ) : (
        drawing
      )}
      {nativeMap ? (
        <SettingsRow
          title={map ? t`Show route only` : t`Show on map`}
          onPress={() => setMap(!map)}
        />
      ) : null}
    </SettingsGroup>
  );
}
