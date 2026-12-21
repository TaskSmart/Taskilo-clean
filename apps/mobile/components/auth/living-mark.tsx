import {
  AVATAR_LID_CLOSE,
  AVATAR_POKE_SECONDS,
  avatarPokeFrame,
  avatarRestingBlink,
  TASKILO_BOT_GREEN,
} from "@rakazo/core";
import {
  launchEyeColor,
  taskiloBubblePath,
  taskiloEyesPath,
  taskiloMarkPath,
} from "@taskilo/brand";
import { useIsFocused } from "expo-router";
import { useEffect } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useResolvedAppearance } from "../../lib/native/native";
import { useAppActive } from "../../lib/platform/app-foreground";

const Face = Animated.createAnimatedComponent(Path);
const cycle = 12;

// Look first, then follow with the tilt. Leave quiet stretches between gestures.
function glance(t: number) {
  "worklet";
  if (t <= 0 || t >= 1.35) return 0;
  const p = Math.min(1, t / 0.32, (1.35 - t) / 0.5);
  return p * p * (3 - 2 * p);
}

function gaze(t: number) {
  "worklet";
  return glance(t - 0.36) - glance(t - 4.5);
}

export function LivingMark({
  active,
  size,
  expanded,
}: {
  active: boolean;
  size: number;
  expanded: boolean;
}) {
  const scheme = useResolvedAppearance();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const foreground = useAppActive();
  const running = active && focused && foreground && !reduced;
  const seconds = useSharedValue(0);
  useEffect(() => {
    seconds.value = 0;
    if (!running) return;
    seconds.value = withRepeat(
      withTiming(cycle, { duration: cycle * 1000, easing: Easing.linear }),
      -1,
    );
    return () => cancelAnimation(seconds);
  }, [seconds, running]);

  const pose = useAnimatedStyle(() => {
    const t = seconds.value;
    const look = gaze(t);
    const tilt = glance(t - 0.52) - glance(t - 4.65);
    const hop = avatarPokeFrame("bounce", (t - 1.78) / AVATAR_POKE_SECONDS.bounce);
    const nod = avatarPokeFrame("nod", (t - 8.15) / AVATAR_POKE_SECONDS.nod);
    const lift = (1 - Math.cos((t * Math.PI) / 1.5)) * 0.003;
    const stretch = (hop.scaleY - 1 + nod.scaleY - 1) * 0.32;
    return {
      transform: [
        { translateX: size * look * 0.012 },
        {
          translateY: size * (hop.translateY * 0.18 + nod.translateY * 0.25 - lift),
        },
        { rotate: `${tilt * 4 - hop.translateY * 10}deg` },
        { scaleX: 1 - stretch * 0.45 },
        { scaleY: 1 + stretch },
      ],
    };
  });
  const face = useAnimatedProps(() => {
    const t = seconds.value;
    const blink =
      avatarRestingBlink(t - 0.16) +
      avatarRestingBlink(t - 2.14) +
      avatarRestingBlink(t - 8.22) +
      avatarRestingBlink(t - 10.64);
    const wink = avatarRestingBlink((t - 5.05) * 0.7);
    const open = 1 - AVATAR_LID_CLOSE * blink;
    return {
      d: taskiloEyesPath(open, open - AVATAR_LID_CLOSE * wink, gaze(t) * 2.4),
    };
  });

  return (
    <Animated.View pointerEvents="none" style={[{ width: "100%", height: "100%" }, pose]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        {expanded ? (
          <>
            <Path fill={TASKILO_BOT_GREEN} d={taskiloBubblePath} />
            <Face fill={launchEyeColor[scheme]} d={taskiloEyesPath()} animatedProps={face} />
          </>
        ) : (
          <Path fill={TASKILO_BOT_GREEN} fillRule="evenodd" d={taskiloMarkPath()} />
        )}
      </Svg>
    </Animated.View>
  );
}
