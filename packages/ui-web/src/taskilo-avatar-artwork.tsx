import type { TaskiloBotType } from "@rakazo/contracts";
import type {
  LogoAvatarActivity,
  LogoAvatarReplyBeat,
  taskiloAvatarBodyMotion,
} from "@rakazo/core";
import {
  avatarSharedTimeMs,
  TASKILO_BOT_EDGE_TRANSFORM,
  TASKILO_BOT_LIGHTING,
  TASKILO_BOT_VIEWBOX_SIZE,
  TASKILO_COMPLETION_JUMP,
  TASKILO_REPLY_BEAT_MS,
  TASKILO_REPLY_BODY,
  TASKILO_REPLY_MOUTH,
  taskiloAvatarBodyMatrix,
  taskiloBotArtwork,
  taskiloReplyBodyMatrix,
} from "@rakazo/core";
import { useId, useLayoutEffect, useRef } from "react";

const easing = "cubic-bezier(0.45, 0, 0.25, 1)";
const liftFrames = (track: typeof TASKILO_REPLY_BODY | typeof TASKILO_COMPLETION_JUMP) =>
  track.map(([offset, lift]) => ({
    offset,
    easing,
    transform: `matrix(${taskiloReplyBodyMatrix(lift).join(",")})`,
  }));
const bodyFrames = liftFrames(TASKILO_REPLY_BODY);
const jumpFrames = liftFrames(TASKILO_COMPLETION_JUMP);
const mouthFrames = TASKILO_REPLY_MOUTH.map(([offset, scale]) => ({
  offset,
  easing,
  transform: `scaleY(${scale})`,
}));

export function TaskiloAvatarArtwork({
  activity,
  animate,
  bodyMotion,
  color,
  replyBeat,
  type,
}: {
  activity: LogoAvatarActivity;
  animate: boolean;
  bodyMotion: ReturnType<typeof taskiloAvatarBodyMotion>;
  color: string;
  replyBeat?: LogoAvatarReplyBeat;
  type: TaskiloBotType;
}) {
  const jumping = activity === "idle" && type.startsWith("echo-") && replyBeat?.completed;
  const replying = activity === "writing" && !replyBeat?.completed ? replyBeat : undefined;
  const beat = jumping ? replyBeat : replying;
  const art = taskiloBotArtwork(color, type, activity, Boolean(replying));
  const bodyFill = `taskilo-body-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const posture = useRef<SVGGElement>(null);
  const body = useRef<SVGGElement>(null);
  const mouth = useRef<SVGPathElement>(null);
  const { track, period, delay, side } = bodyMotion ?? {};
  useLayoutEffect(() => {
    if (!animate || !track || side === undefined || !posture.current?.animate) return;
    const movement = posture.current.animate(
      track.map(([offset, displacement, tiltDegrees]) => ({
        offset,
        easing,
        transform: `matrix(${taskiloAvatarBodyMatrix(displacement, tiltDegrees, side).join(",")})`,
      })),
      { duration: period, delay, iterations: Infinity, id: "taskilo-body" },
    );
    movement.currentTime = avatarSharedTimeMs();
    return () => movement.cancel();
  }, [animate, delay, period, side, track]);
  useLayoutEffect(() => {
    if (!beat || !animate || !body.current?.animate || !mouth.current?.animate) return;
    const elapsed = Math.max(0, avatarSharedTimeMs() - beat.startedAt);
    if (elapsed >= TASKILO_REPLY_BEAT_MS) return;
    const duration = TASKILO_REPLY_BEAT_MS;
    const movement = body.current.animate(jumping ? jumpFrames : bodyFrames, {
      duration,
      id: jumping ? "taskilo-completed" : "taskilo-reply-body",
    });
    const speech = jumping
      ? undefined
      : mouth.current.animate(mouthFrames, { duration, id: "taskilo-reply-mouth" });
    movement.currentTime = elapsed;
    if (speech) speech.currentTime = elapsed;
    return () => {
      movement.cancel();
      speech?.cancel();
    };
  }, [animate, beat, jumping]);
  const units = TASKILO_BOT_VIEWBOX_SIZE;
  const surface = art.flatFill ?? `url(#${bodyFill})`;
  const Gradient = art.rounded ? "radialGradient" : "linearGradient";
  const lighting = art.rounded ? { cx: "35%", cy: "24%", r: "80%" } : TASKILO_BOT_LIGHTING;
  return (
    <g ref={posture} className="taskilo-avatar-posture">
      <g ref={body} className="taskilo-avatar-reply-body">
        <svg x="4" y="4" width="92" height="92" viewBox={`0 0 ${units} ${units}`}>
          <defs>
            {!art.flatFill && (
              <Gradient id={bodyFill} {...lighting}>
                {art.bodyStops.map(({ offset, color }) => (
                  <stop key={offset} offset={offset} stopColor={color} />
                ))}
              </Gradient>
            )}
          </defs>
          {!art.accessory && (
            <path d={art.body} fill={art.bodyEdge} transform={TASKILO_BOT_EDGE_TRANSFORM} />
          )}
          <path
            d={art.body}
            fill={surface}
            stroke={art.outlineInk}
            strokeOpacity=".18"
            strokeWidth=".65"
            strokeLinejoin="round"
          />
          {art.accessory?.shell && (
            <path
              d={art.accessory.shell}
              fill={surface}
              stroke={art.outlineInk}
              strokeOpacity={0.18}
              strokeWidth={0.65}
            />
          )}
          {art.fold && <path d={art.fold} fill={art.outlineInk} opacity=".24" />}
          {art.facePlate && <path d={art.facePlate} fill={art.paper} />}
          <g className="taskilo-avatar-gaze">
            {art.eyes.map(([x, y]) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <ellipse
                  className="taskilo-avatar-eye"
                  rx="2.1"
                  ry={art.eyeHeight}
                  fill={art.faceInk}
                />
              </g>
            ))}
          </g>
          {art.accessory?.solid && <path d={art.accessory.solid} fill={art.faceInk} />}
          {art.accessory?.detail && (
            <path
              d={art.accessory.detail}
              fill="none"
              stroke={art.faceInk}
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          <path
            ref={mouth}
            className="taskilo-avatar-mouth"
            data-replying={Boolean(replying)}
            d={art.mouth}
            fill={art.open ? art.faceInk : "none"}
            stroke={art.open ? undefined : art.faceInk}
            strokeWidth="1.9"
            strokeLinecap="round"
            style={{
              transform: replying ? `scaleY(${TASKILO_REPLY_MOUTH[0][1]})` : undefined,
              transformOrigin: `0 ${art.mouthPivotY}px`,
            }}
          />
        </svg>
      </g>
    </g>
  );
}
