import type { CoachRoutePoint } from "@rakazo/contracts";
import { coachRouteDrawing } from "@rakazo/core";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Circle, Polyline } from "react-native-svg";
import { useMobileTokens } from "../../../lib/native/native";
import { MapTools } from "./map-tools";

type DrawingProps = { points: readonly CoachRoutePoint[]; width: number; height: number };
export const RouteDrawing = memo(function RouteDrawing({ points, width, height }: DrawingProps) {
  const tokens = useMobileTokens();
  const paths = useMemo(() => coachRouteDrawing(points, width, height), [points, width, height]);
  const end = paths.at(-1)?.at(-1);
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {paths.map((segment, index) =>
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
            stroke={tokens.brand}
            strokeWidth={4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ),
      )}
      {end ? (
        <Circle
          cx={end.x}
          cy={end.y}
          r={6}
          fill={tokens.foreground}
          stroke={tokens.card}
          strokeWidth={2}
        />
      ) : null}
    </Svg>
  );
});

export const ZoomableRoute = memo(function ZoomableRoute({ points, width, height }: DrawingProps) {
  const scale = useSharedValue(1);
  const start = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const gesture = Gesture.Simultaneous(
    Gesture.Pinch()
      .onStart(() => {
        start.value = scale.value;
      })
      .onUpdate((e) => {
        scale.value = Math.min(12, Math.max(0.5, start.value * e.scale));
      }),
    Gesture.Pan()
      .averageTouches(true)
      .onChange((e) => {
        x.value += e.changeX;
        y.value += e.changeY;
      }),
  );
  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));
  return (
    <View style={{ flex: 1, overflow: "hidden" }}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={{ flex: 1, justifyContent: "center" }}>
          <Animated.View style={transform}>
            <RouteDrawing points={points} width={width} height={height} />
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <MapTools
        zoom={(step) => {
          scale.value = withTiming(Math.min(12, Math.max(0.5, scale.value * 2 ** step)));
        }}
        fit={() => {
          scale.value = withTiming(1);
          x.value = withTiming(0);
          y.value = withTiming(0);
        }}
      />
    </View>
  );
});
