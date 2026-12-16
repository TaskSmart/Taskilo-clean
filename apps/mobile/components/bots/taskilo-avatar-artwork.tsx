import type { TaskiloBotType } from "@rakazo/contracts";
import type { LogoAvatarActivity, LogoAvatarReplyBeat, LogoAvatarTraits } from "@rakazo/core";
import {
  avatarSharedTimeMs,
  TASKILO_BOT_EDGE_TRANSFORM,
  TASKILO_BOT_LIGHTING,
  TASKILO_BOT_VIEWBOX_SIZE,
  TASKILO_REPLY_BEAT_MS,
  taskiloAvatarFaceFrame,
  taskiloBotArtwork,
  taskiloReplyBodyLift,
  taskiloReplyBodyMatrix,
  taskiloReplyMouth,
} from "@rakazo/core";
import { useEffect, useId } from "react";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop } from "react-native-svg";

const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedG = Animated.createAnimatedComponent(G);

export function TaskiloAvatarArtwork({
  activity,
  color,
  milliseconds,
  replyBeat,
  traits,
  type,
}: {
  activity: LogoAvatarActivity;
  color: string;
  milliseconds: SharedValue<number>;
  replyBeat?: LogoAvatarReplyBeat;
  traits: LogoAvatarTraits;
  type: TaskiloBotType;
}) {
  const jumping = activity === "idle" && type.startsWith("echo-") && replyBeat?.completed;
  const replying = activity === "writing" && !replyBeat?.completed ? replyBeat : undefined;
  const beat = jumping ? replyBeat : replying;
  const art = taskiloBotArtwork(color, type, activity, Boolean(replying));
  const bodyFill = `taskilo-body-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const elapsed = useSharedValue(TASKILO_REPLY_BEAT_MS);
  useEffect(() => {
    if (!beat) {
      elapsed.value = TASKILO_REPLY_BEAT_MS;
      return;
    }
    const age = Math.max(0, avatarSharedTimeMs() - beat.startedAt);
    if (age >= TASKILO_REPLY_BEAT_MS) {
      elapsed.value = TASKILO_REPLY_BEAT_MS;
      return;
    }
    elapsed.value = age;
    elapsed.value = withTiming(TASKILO_REPLY_BEAT_MS, {
      duration: TASKILO_REPLY_BEAT_MS - age,
      easing: Easing.linear,
    });
    return () => cancelAnimation(elapsed);
  }, [elapsed, beat]);
  const { eyeHeight, mouthPivotY } = art;
  const frame = useDerivedValue(() =>
    taskiloAvatarFaceFrame(activity, traits, milliseconds.value, false),
  );
  const eyeAnimation = useAnimatedProps(() => ({ ry: eyeHeight * frame.value.blink }));
  const gazeAnimation = useAnimatedProps(() => ({
    opacity: 1,
    matrix: [1, 0, 0, 1, frame.value.gaze, 0],
  }));
  const bodyAnimation = useAnimatedProps(() => ({
    opacity: 1,
    matrix: taskiloReplyBodyMatrix(beat ? taskiloReplyBodyLift(elapsed.value, jumping) : 0),
  }));
  const mouthAnimation = useAnimatedProps(() => {
    const scale = replying ? taskiloReplyMouth(elapsed.value) : 1;
    return { opacity: 1, matrix: [1, 0, 0, scale, 0, mouthPivotY * (1 - scale)] };
  });
  const surface = art.flatFill ?? `url(#${bodyFill})`;
  const Gradient = art.rounded ? RadialGradient : LinearGradient;
  const lighting = art.rounded ? { cx: "35%", cy: "24%", r: "80%" } : TASKILO_BOT_LIGHTING;
  return (
    <AnimatedG animatedProps={bodyAnimation}>
      <G transform={`translate(4 4) scale(${92 / TASKILO_BOT_VIEWBOX_SIZE})`}>
        <Defs>
          {!art.flatFill && (
            <Gradient id={bodyFill} {...lighting}>
              {art.bodyStops.map(({ offset, color }) => (
                <Stop key={offset} offset={offset} stopColor={color} />
              ))}
            </Gradient>
          )}
        </Defs>
        {!art.accessory && (
          <Path d={art.body} fill={art.bodyEdge} transform={TASKILO_BOT_EDGE_TRANSFORM} />
        )}
        <Path
          d={art.body}
          fill={surface}
          stroke={art.outlineInk}
          strokeOpacity={0.18}
          strokeWidth={0.65}
          strokeLinejoin="round"
        />
        {art.accessory?.shell && (
          <Path
            d={art.accessory.shell}
            fill={surface}
            stroke={art.outlineInk}
            strokeOpacity={0.18}
            strokeWidth={0.65}
          />
        )}
        {art.fold && <Path d={art.fold} fill={art.outlineInk} opacity={0.24} />}
        {art.facePlate && <Path d={art.facePlate} fill={art.paper} />}
        <AnimatedG animatedProps={gazeAnimation}>
          {art.eyes.map(([x, y]) => (
            <AnimatedEllipse
              animatedProps={eyeAnimation}
              key={x}
              cx={x}
              cy={y}
              rx={2.1}
              ry={eyeHeight}
              fill={art.faceInk}
            />
          ))}
        </AnimatedG>
        {art.accessory?.solid && <Path d={art.accessory.solid} fill={art.faceInk} />}
        {art.accessory?.detail && (
          <Path
            d={art.accessory.detail}
            fill="none"
            stroke={art.faceInk}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        <AnimatedG animatedProps={mouthAnimation}>
          <Path
            d={art.mouth}
            fill={art.open ? art.faceInk : "none"}
            stroke={art.open ? undefined : art.faceInk}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
        </AnimatedG>
      </G>
    </AnimatedG>
  );
}
