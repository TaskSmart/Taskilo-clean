import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { TASKILO_BOT_GREEN } from "@rakazo/core";
import {
  launchEyeColor,
  launchEyesViewBox,
  taskiloBubblePath,
  taskiloEyesPath,
} from "@taskilo/brand";
import { createContext, useContext, useEffect, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { ActivityIndicator, Platform, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useResolvedAppearance } from "../../lib/native/native";

export const LaunchReady = createContext<(() => void) | undefined>(undefined);
// Start at the exact native splash width, including Android's smaller safe area.
const launchSize = Platform.OS === "android" ? 172 : 208;
// The silhouette occupies y=10…96 in the 100-unit drawing. Keep the tail
// inside the measured space and leave clearance for a small hop.
export function useWelcomeGeometry(panelHeight: number) {
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const available = Math.max(0, panelHeight - top);
  const size = Math.min(width * 0.96, available / 0.9, 500);
  return { size, center: top + available / 2 - size * 0.03 };
}
const travel = 900;

export function useWelcomeLaunch(loading: boolean, welcome: boolean) {
  const reduced = useReducedMotion();
  const onReady = useContext(LaunchReady);
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  // Never cover an alternate sign-in form or replay the launch when returning from it.
  const skip = !loading && (!welcome || reduced);
  useEffect(() => {
    if (skip) {
      setFinished(true);
      onReady?.();
    }
  }, [skip, onReady]);
  // A detached or unmeasurable screen must also release the cover.
  useTimeout(
    () => setFinished(true),
    !finished && !loading ? (panelHeight === null ? 750 : travel + 32) : null,
  );
  const show = loading || (!finished && !skip);
  return {
    launch: show ? (
      <WelcomeLaunch loading={loading} panelHeight={loading ? null : panelHeight} />
    ) : null,
    onMarkLayout: show
      ? (event: LayoutChangeEvent) => {
          const height = event.nativeEvent.layout.height;
          if (height > 0) setPanelHeight(height);
        }
      : undefined,
  };
}

// Shrink the native face into the space left by the actual sign-in choices.
function WelcomeLaunch({ loading, panelHeight }: { loading: boolean; panelHeight: number | null }) {
  const { t } = useLingui();
  const onReady = useContext(LaunchReady);
  const { width, height } = useWindowDimensions();
  const { size, center } = useWelcomeGeometry(panelHeight ?? height);
  const scheme = useResolvedAppearance();
  const [slow, setSlow] = useState(false);
  useTimeout(() => setSlow(true), loading ? 900 : null);
  const progress = useSharedValue(0);
  useEffect(() => {
    if (panelHeight === null) return;
    progress.value = withTiming(1, {
      duration: travel,
      easing: Easing.bezier(0.26, 0, 0.24, 1),
    });
  }, [panelHeight, progress]);
  // The splash is a close-up. Pull the outline back independently so the
  // eyes start at their native size and land exactly on the living mark.
  const startSize = Math.max(width, height) * 1.9;
  const drawingSize = Math.min(width, 500);
  const body = useAnimatedStyle(() => ({
    transform: [
      { translateY: (center - height / 2) * progress.value },
      { scale: (startSize + (size - startSize) * progress.value) / drawingSize },
    ],
  }));
  const eyes = useAnimatedStyle(() => ({
    transform: [
      { translateX: -size * 0.006 * progress.value },
      { translateY: (center - height / 2 - size * 0.025) * progress.value },
      { scale: 1 + ((size * 0.4) / launchSize - 1) * progress.value },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        width: "100%",
        height,
        overflow: "hidden",
        zIndex: 1,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View
        style={[{ position: "absolute", width: drawingSize, height: drawingSize }, body]}
      >
        <Svg width="100%" height="100%" viewBox="0 0 100 100">
          <Path fill={TASKILO_BOT_GREEN} d={taskiloBubblePath} />
        </Svg>
      </Animated.View>
      <Animated.View
        onLayout={onReady}
        accessible={false}
        style={[{ width: launchSize, height: launchSize }, eyes]}
      >
        <Svg width="100%" height="100%" viewBox={launchEyesViewBox}>
          <Path fill={launchEyeColor[scheme]} d={taskiloEyesPath()} />
        </Svg>
      </Animated.View>
      {loading && slow ? (
        <ActivityIndicator
          style={{ position: "absolute", top: height / 2 + launchSize / 2 + 28 }}
          color={launchEyeColor[scheme]}
          accessibilityLabel={t`Loading…`}
        />
      ) : null}
    </Animated.View>
  );
}
