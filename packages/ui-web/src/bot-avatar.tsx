import type {
  AvatarStyle,
  BotAvatarSet,
  BotColorDef,
  TaskiloBotType,
  TaskiloCompanionId,
} from "@rakazo/contracts";
import { BOT_COLOR_LIST, BOT_COLORS, parseBotAvatarValue } from "@rakazo/contracts";
import type { AvatarEyes, LogoAvatarActivity, LogoAvatarReplyBeat } from "@rakazo/core";
import {
  avatarEyeRects,
  avatarIdentitySeed,
  avatarPhaseMs,
  avatarSharedTimeMs,
  botEyeTone,
  DEFAULT_BOT_AVATAR_COLOR,
  isRunWorking,
  ORGANIC_AVATAR_EYES,
  ORGANIC_AVATAR_VIEWBOX,
  organicAvatarEyeTilt,
  organicAvatarPath,
  resolvePersonaColorDef,
  robotAvatarColor,
  SHIPPED_BOT_AVATAR_CENTER,
  SHIPPED_BOT_AVATAR_EYES,
  SHIPPED_BOT_AVATAR_SHAPE_KEYS,
  SHIPPED_BOT_AVATAR_SHAPES,
  SHIPPED_BOT_AVATAR_VIEWBOX,
  SUPERBOT_AVATAR_SHAPE_KEYS,
  shippedBotAvatarShapePath,
  shippedHash,
  superbotAvatarSource,
  taskiloBotAvatarSource,
} from "@rakazo/core";
import type { TaskiloMascotState } from "@taskilo/brand";
import { botCompanionId } from "@taskilo/brand";
import type { CSSProperties } from "react";

import { memo, useId, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

import { useAvatarStyle } from "./avatar-style.js";

import { useBotAvatarActivity } from "./bot-avatar-activity.js";

import { useAvatarMotionVisibility } from "./hooks/use-avatar-motion-visibility.js";

import { syncAvatarAnimations } from "./lib/sync-avatar-animations.js";

import { cn } from "./lib/utils.js";
import { LogoAvatar } from "./logo-avatar.js";
import { TASKILO_MARK_URL, TaskiloCompanionAvatar } from "./taskilo-companion.js";

import "./styles.css";

export type { BotColorDef as GrokColorDef, BotColorDef };
export {
  BOT_COLOR_LIST as GROK_COLOR_LIST,
  BOT_COLOR_LIST,
  BOT_COLORS as GROK_BOT_COLORS,
  BOT_COLORS,
  DEFAULT_BOT_AVATAR_COLOR as DEFAULT_GROK_BOT_COLOR,
  DEFAULT_BOT_AVATAR_COLOR,
  resolvePersonaColorDef,
};

export const BOT_SHAPES = SHIPPED_BOT_AVATAR_SHAPES;

export const SHIPPED_SHAPE_KEYS = SHIPPED_BOT_AVATAR_SHAPE_KEYS;

const VIEWBOX = SHIPPED_BOT_AVATAR_VIEWBOX;

export const BOT_MASCOT_SHAPES = SHIPPED_SHAPE_KEYS.map(
  (k) => BOT_SHAPES[k] ?? FALLBACK_SHAPE_PATH,
);

const FALLBACK_SHAPE_PATH = BOT_SHAPES.hex ?? "";

export function parseBotAvatar(
  rawColor: string,
  _identity?: string,
  avatarSet?: BotAvatarSet,
): {
  color: string;
  shapeIndex?: number;
  companionId?: TaskiloCompanionId;
  taskiloType?: TaskiloBotType;
  isImage: boolean;
  imageUrl?: string;
} {
  const parsed = parseBotAvatarValue(rawColor, avatarSet);
  switch (parsed.kind) {
    case "image":
      return { color: DEFAULT_BOT_AVATAR_COLOR, isImage: true, imageUrl: parsed.imageUrl };
    case "companion":
      return { color: DEFAULT_BOT_AVATAR_COLOR, isImage: false, companionId: parsed.companionId };
    case "shape":
      return { color: parsed.color, isImage: false, shapeIndex: parsed.shapeIndex };
    case "taskilo":
      return { color: parsed.color, isImage: false, taskiloType: parsed.type };
    case "color":
    case "other":
      return {
        color: parsed.kind === "color" ? parsed.color : parsed.raw || DEFAULT_BOT_AVATAR_COLOR,
        isImage: false,
      };
  }
}

const AVATAR_HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function defaultBotAvatarValue(rawColor: string): string {
  const parsed = parseBotAvatar(rawColor);
  if (rawColor && !parsed.isImage && AVATAR_HEX.test(parsed.color)) return parsed.color;
  return DEFAULT_BOT_AVATAR_COLOR;
}

export interface BotAvatarProps {
  avatarSet?: BotAvatarSet;
  activity?: LogoAvatarActivity;
  previewReplyBeat?: LogoAvatarReplyBeat;
  color: string;
  size?: number;
  status?: string;
  identity?: string;
  className?: string;
  variant?: AvatarStyle;
  mascotState?: TaskiloMascotState;
}

export const BotAvatar = memo(function BotAvatar({
  color,
  avatarSet,
  activity,
  previewReplyBeat,
  size = 36,
  status,
  identity = "",
  className,
  variant,
  mascotState,
}: BotAvatarProps) {
  const preferredVariant = useAvatarStyle();
  const gradientId = useId().replace(/[^a-zA-Z0-9-_]/g, "");
  const isWorking = isRunWorking(status);
  const parsed = useMemo(
    () => parseBotAvatar(color, identity, avatarSet),
    [color, identity, avatarSet],
  );
  const effectiveId = identity || parsed.color || "agent";
  const colorDef = useMemo(
    () => resolvePersonaColorDef(effectiveId, parsed.color),
    [effectiveId, parsed.color],
  );
  const companionId = botCompanionId(color, avatarSet);
  if (companionId)
    return (
      <TaskiloCompanionAvatar
        companionId={companionId}
        size={size}
        state={mascotState ?? (isWorking ? "working" : "idle")}
        className={className}
      />
    );
  if (parsed.isImage && parsed.imageUrl) {
    return (
      <div
        className={cn("rakazo-bot-avatar relative shrink-0 select-none", className)}
        data-working={isWorking}
        style={{ width: size, height: size }}
      >
        <div className="rakazo-bot-avatar-picture relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
          <img src={parsed.imageUrl} alt="" className="h-full w-full object-cover" />
        </div>
        {isWorking ? (
          <svg
            className="rakazo-bot-avatar-ring rakazo-bot-avatar-ring-working absolute pointer-events-none"
            style={{
              inset: -4,
              width: size + 8,
              height: size + 8,
            }}
            viewBox="0 0 48 48"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="24"
              cy="24"
              r="22"
              className="stroke-status-working"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray="45 80"
            />
          </svg>
        ) : null}
      </div>
    );
  }

  if (avatarSet !== undefined || parsed.taskiloType) {
    const robotIdentity = identity || color || "agent";
    return (
      <BotRobotAvatar
        key={robotIdentity}
        shapeIndex={parsed.shapeIndex}
        taskiloType={parsed.taskiloType}
        color={robotAvatarColor(color, robotIdentity)}
        identity={robotIdentity}
        size={size}
        activity={activity}
        previewReplyBeat={parsed.taskiloType ? previewReplyBeat : undefined}
        status={status}
        className={className}
      />
    );
  }
  if (
    parsed.shapeIndex === undefined &&
    avatarSet === undefined &&
    (variant ?? preferredVariant) === "robot"
  )
    return (
      <RobotAvatar
        colorDef={colorDef}
        size={size}
        isWorking={isWorking}
        className={className}
        identity={effectiveId}
        gradientId={gradientId}
      />
    );
  if (parsed.shapeIndex === undefined) {
    return (
      <OrganicAvatar
        color={colorDef.hex}
        identity={effectiveId}
        size={size}
        isWorking={isWorking}
        className={className}
      />
    );
  }
  return (
    <MascotAvatar
      color={colorDef.hex}
      seed={avatarIdentitySeed(effectiveId)}
      body={shippedBotAvatarShapePath(parsed.shapeIndex)}
      viewBox={VIEWBOX}
      eyes={SHIPPED_BOT_AVATAR_EYES}
      size={size}
      isWorking={isWorking}
      className={cn("rakazo-shape-avatar", className)}
    />
  );
});

function BotRobotAvatar({
  shapeIndex,
  taskiloType,
  color,
  identity,
  size,
  activity,
  previewReplyBeat,
  status,
  className,
}: {
  shapeIndex?: number;
  taskiloType?: TaskiloBotType;
  color: string;
  identity: string;
  size: number;
  activity?: LogoAvatarActivity;
  previewReplyBeat?: LogoAvatarReplyBeat;
  status?: string;
  className?: string;
}) {
  const live = useBotAvatarActivity(
    activity === undefined ? identity : undefined,
    status,
    Boolean(taskiloType),
  );
  return (
    <LogoAvatar
      robot={{ identity, shapeIndex, taskiloType }}
      avatarValue={color}
      size={size}
      identity={identity}
      activity={previewReplyBeat ? "writing" : (activity ?? live.activity)}
      replyBeat={previewReplyBeat ?? live.replyBeat}
      className={className}
    />
  );
}

function OrganicAvatar({
  color,
  identity,
  className,
  ...props
}: {
  color: string;
  identity?: string;
  size: number;
  isWorking: boolean;
  className?: string;
}) {
  const seed = avatarIdentitySeed(identity || color || DEFAULT_BOT_AVATAR_COLOR);
  return (
    <MascotAvatar
      {...props}
      color={color}
      seed={seed}
      body={organicAvatarPath(seed)}
      morph={organicAvatarPath(seed, 0.42)}
      viewBox={ORGANIC_AVATAR_VIEWBOX}
      eyes={ORGANIC_AVATAR_EYES}
      eyeTilt={organicAvatarEyeTilt(seed)}
      className={cn("rakazo-organic-avatar", className)}
    />
  );
}

/** A body with bar eyes that moves while its bot works; the seed picks the motion. */
function MascotAvatar({
  color,
  seed,
  body,
  morph,
  viewBox,
  eyes,
  eyeTilt = 0,
  size,
  isWorking,
  className,
}: {
  color: string;
  seed: number;
  body: string;
  morph?: string;
  viewBox: string;
  eyes: AvatarEyes;
  eyeTilt?: number;
  size: number;
  isWorking: boolean;
  className?: string;
}) {
  const reducedMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    reducedMotionSnapshot,
    () => false,
  );
  const { ref, visible } = useAvatarMotionVisibility(!reducedMotion);
  const morphMs = 4800 + (seed % 24) * 100;
  // The CSS loops take their timing from the shape family alone; this offset keeps two
  // different bots of one family from moving in unison while copies of one bot still match.
  const phaseMs = avatarPhaseMs(seed);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    // Every copy of a bot's avatar moves together, however long each has been on screen.
    syncAvatarAnimations(svg, phaseMs);
    // jsdom has no SMIL clock, so these are optional.
    if (!visible) {
      svg.pauseAnimations?.();
      return;
    }
    svg.unpauseAnimations?.();
    svg.setCurrentTime?.(((avatarSharedTimeMs() + phaseMs) % morphMs) / 1000);
  }, [ref, visible, isWorking, reducedMotion, morphMs, phaseMs]);
  const eyeOrigin = `${(eyes.leftCx + eyes.rightCx) / 2}px ${eyes.cy}px`;
  const unit = viewBoxWidth(viewBox) / viewBoxWidth(ORGANIC_AVATAR_VIEWBOX);
  return (
    <svg
      ref={ref}
      viewBox={viewBox}
      aria-hidden="true"
      className={cn("rakazo-mascot-avatar overflow-visible select-none", className)}
      data-working={isWorking}
      data-paused={!visible}
      data-shape-family={seed % 10}
      data-eye-pattern={seed % 4}
      // Inline size so a parent's icon sizing (Button sizes bare SVGs) cannot shrink it.
      style={
        {
          width: size,
          height: size,
          flex: "none",
          "--rakazo-mascot-unit": `${unit}px`,
        } as CSSProperties
      }
    >
      {(["idle", "working"] as const).map((mode) => (
        <path
          key={mode}
          className={`rakazo-mascot-avatar-body rakazo-mascot-avatar-body-${mode}`}
          d={body}
          fill={color}
          style={
            {
              "--rakazo-mascot-path": `path("${body}")`,
              filter:
                mode === "working"
                  ? `drop-shadow(0 0 ${Math.round(size * 0.16 * unit)}px ${color})`
                  : "drop-shadow(0 calc(2 * var(--rakazo-mascot-unit)) calc(3 * var(--rakazo-mascot-unit)) rgba(0,0,0,.34))",
            } as CSSProperties
          }
        >
          {/* Only a working body morphs, on the svg clock the effect above sets. */}
          {morph && !reducedMotion && mode === "working" && isWorking ? (
            <animate
              attributeName="d"
              values={`${body};${morph};${body}`}
              dur={`${morphMs}ms`}
              repeatCount="indefinite"
            />
          ) : null}
        </path>
      ))}
      <g transform={`rotate(${eyeTilt})`}>
        {(["idle", "working"] as const).map((mode) => (
          <g
            key={mode}
            className={`rakazo-mascot-avatar-eyes rakazo-mascot-avatar-eyes-${mode} ${eyeFill(color)}`}
            style={{ transformOrigin: eyeOrigin }}
          >
            <BarEyes eyes={eyes} />
          </g>
        ))}
      </g>
    </svg>
  );
}

function viewBoxWidth(viewBox: string): number {
  return Number(viewBox.split(" ")[2]);
}

function BarEyes({ eyes }: { eyes: AvatarEyes }) {
  return avatarEyeRects(eyes).map((rect) => <rect key={rect.x} {...rect} />);
}

/** Eyes are cut-outs in the page color unless the body is nearly white or black. */
function eyeFill(bodyHex: string): string {
  const tone = botEyeTone(bodyHex);
  if (tone === "dark") return "fill-foreground dark:fill-background";
  if (tone === "light") return "fill-background dark:fill-foreground";
  return "fill-background";
}

const reducedMotionMedia = "(prefers-reduced-motion: reduce)";

function reducedMotionSnapshot(): boolean {
  return window.matchMedia(reducedMotionMedia).matches;
}

function subscribeToReducedMotion(onChange: () => void): () => void {
  const media = window.matchMedia(reducedMotionMedia);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function BotShapePreview({
  avatarSet,
  shapeIndex,
  taskiloType,
  identity,
  label,
  color,
  selected,
  onClick,
}: {
  avatarSet?: BotAvatarSet;
  /** Omit the shape to preview the body assigned to this identity. */
  shapeIndex?: number;
  taskiloType?: TaskiloBotType;
  identity?: string;
  label?: string;
  color: string;
  selected?: boolean;
  onClick?: () => void;
}) {
  const keys = avatarSet === undefined ? SHIPPED_SHAPE_KEYS : SUPERBOT_AVATAR_SHAPE_KEYS;
  const key = shapeIndex === undefined ? undefined : keys[shapeIndex % keys.length];
  const colorDef = resolvePersonaColorDef("preview", color);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? key}
      aria-pressed={selected ?? false}
      className={cn(
        "relative flex size-11 items-center justify-center rounded-xl transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
        selected
          ? "ring-2 ring-primary ring-offset-2 ring-offset-popover bg-white/10"
          : "hover:bg-white/5",
      )}
    >
      {taskiloType ? (
        <img src={taskiloBotAvatarSource(colorDef.hex, taskiloType)} alt="" className="size-10" />
      ) : avatarSet !== undefined ? (
        <img
          src={superbotAvatarSource(colorDef.hex, identity ?? color, shapeIndex)}
          alt=""
          className="size-8"
        />
      ) : shapeIndex === undefined ? (
        <BotAvatar color={color} identity={identity} size={32} />
      ) : (
        <svg viewBox={VIEWBOX} className="size-8 overflow-visible" aria-hidden="true">
          <path d={shippedBotAvatarShapePath(shapeIndex)} fill={colorDef.hex} />
          <g className={eyeFill(colorDef.hex)}>
            <BarEyes eyes={SHIPPED_BOT_AVATAR_EYES} />
          </g>
        </svg>
      )}
    </button>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <img src={TASKILO_MARK_URL} alt="" className="size-11" />
      <span className="font-[Aeonik,ui-sans-serif] text-heading1 tracking-tight text-foreground">
        Taskilo
      </span>
    </div>
  );
}

const VISOR_BORDER_PX = 1;

function robotFaceLayout(size: number) {
  const visorW = Math.round(size * 0.68);
  const visorH = Math.round(size * 0.44);
  const visorInnerW = Math.max(0, visorW - VISOR_BORDER_PX * 2);
  const visorInnerH = Math.max(0, visorH - VISOR_BORDER_PX * 2);
  const preferredEyeW = Math.max(4, Math.round(size * 0.14));
  const preferredEyeH = Math.max(7, Math.round(size * 0.22));
  const preferredEyeGap = Math.max(3, Math.round(size * 0.1));
  const preferredSpan = preferredEyeW * 2 + preferredEyeGap;
  const scale = Math.min(1, visorInnerW / preferredSpan, visorInnerH / preferredEyeH);
  const eyeW = Math.floor(preferredEyeW * scale);
  const eyeH = Math.floor(preferredEyeH * scale);
  const eyeGap = Math.floor(preferredEyeGap * scale);
  const eyeRadius = Math.max(2, Math.round(eyeW * 0.5));
  return { visorW, visorH, eyeW, eyeH, eyeGap, eyeRadius };
}

function RobotAvatar({
  colorDef,
  size,
  isWorking,
  className,
  identity,
  gradientId,
}: {
  colorDef: BotColorDef;
  size: number;
  isWorking: boolean;
  className?: string;
  identity: string;
  gradientId: string;
}) {
  const seed = avatarIdentitySeed(identity || colorDef.hex);
  const eyeVariant = seed % 4;
  const idleDuration = (4.2 + ((seed * 7) % 28) / 10).toFixed(2);
  const idleDelay = (-(((seed * 13) % 45) / 10)).toFixed(2);
  const { visorW, visorH, eyeW, eyeH, eyeGap, eyeRadius } = robotFaceLayout(size);
  const eyeGlow = `0 0 4px #fff, 0 0 8px #fff, 0 0 14px ${colorDef.hex}`;
  const idleEyeAnimation = {
    "--rakazo-eye-animation-name": `rakazo-eyes-idle-${eyeVariant}`,
    "--rakazo-eye-animation-duration": `${idleDuration}s`,
    "--rakazo-eye-animation-easing": "cubic-bezier(0.4, 0, 0.2, 1)",
    "--rakazo-eye-animation-delay": `${idleDelay}s`,
  } as CSSProperties;
  const workingEyeAnimation = {
    "--rakazo-eye-animation-name": "rakazo-eyes-working",
    "--rakazo-eye-animation-duration": "1.4s",
    "--rakazo-eye-animation-easing": "ease-in-out",
    "--rakazo-eye-animation-delay": "0s",
  } as CSSProperties;

  return (
    <div
      className={cn(
        "rakazo-bot-avatar relative inline-flex shrink-0 items-center justify-center rounded-full select-none",
        className,
      )}
      data-working={isWorking}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 26%, ${colorDef.hex}, ${colorDef.hex} 55%, ${colorDef.hex} 100%)`,
        boxShadow: isWorking
          ? `0 0 0 2px rgba(255,255,255,0.25), 0 0 ${Math.round(size * 0.45)}px ${colorDef.hex}`
          : `0 2px ${Math.max(4, Math.round(size * 0.15))}px rgba(0,0,0,0.4)`,
      }}
    >
      <svg
        className="rakazo-bot-avatar-ring pointer-events-none absolute"
        style={{
          inset: -4,
          width: size + 8,
          height: size + 8,
          filter: `drop-shadow(0 0 6px ${colorDef.hex}) drop-shadow(0 0 10px #ffffff)`,
        }}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="24"
          cy="24"
          r="22"
          stroke={`url(#${gradientId}-ring)`}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray="45 80"
        />
        <circle cx="43" cy="24" r="2.8" fill="#ffffff" />
        <defs>
          <linearGradient id={`${gradientId}-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="60%" stopColor={colorDef.hex} stopOpacity="0.9" />
            <stop offset="100%" stopColor={colorDef.hex} stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
      <div
        className="rakazo-bot-avatar-visor relative flex items-center justify-center overflow-hidden"
        style={{
          width: visorW,
          height: visorH,
          boxSizing: "border-box",
          borderRadius: Math.round(visorH * 0.52),
          background: "linear-gradient(180deg, #101014 0%, #030305 100%)",
          boxShadow: "inset 0 1.5px 3px rgba(0,0,0,0.95), 0 1px 1px rgba(255,255,255,0.18)",
          border: "1px solid rgba(255,255,255,0.14)",
        }}
      >
        {(["idle", "working"] as const).map((mode) => (
          <div
            key={mode}
            className={`rakazo-bot-avatar-eyes rakazo-bot-avatar-eyes-${mode} absolute inset-0 z-10 flex items-center justify-center`}
            style={{
              gap: eyeGap,
              ...(mode === "idle" ? idleEyeAnimation : workingEyeAnimation),
            }}
          >
            {[0, 1].map((eye) => (
              <span
                key={eye}
                className="block"
                style={{
                  width: eyeW,
                  height: eyeH,
                  borderRadius: eyeRadius,
                  backgroundColor: "#fff",
                  boxShadow: eyeGlow,
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function resolvePersonaShape(identity: string, explicitShape?: string | null): string {
  if (explicitShape) {
    const explicit = GROK_SHAPES[explicitShape];
    if (explicit) return explicit;
  }
  let hash = shippedHash(identity);
  hash = Math.imul(hash ^ (hash >>> 16), 73244475);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  const shapeIndex = ((hash ^ (hash >>> 16)) >>> 0) % SHIPPED_SHAPE_KEYS.length;
  const key = SHIPPED_SHAPE_KEYS[shapeIndex] ?? "hex";
  return GROK_SHAPES[key] ?? FALLBACK_SHAPE_PATH;
}

export function GrokShapePreview({
  shapeIndex,
  color,
  selected,
  onClick,
}: {
  shapeIndex: number;
  color: string;
  selected?: boolean;
  onClick?: () => void;
}) {
  const key = SHIPPED_SHAPE_KEYS[shapeIndex % SHIPPED_SHAPE_KEYS.length] ?? "hex";
  const path = shippedBotAvatarShapePath(shapeIndex);
  const colorDef = resolvePersonaColorDef("preview", color);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={key}
      aria-pressed={selected ?? false}
      className={cn(
        "relative flex size-11 items-center justify-center rounded-xl transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
        selected
          ? "ring-2 ring-primary ring-offset-2 ring-offset-popover bg-white/10"
          : "hover:bg-white/5",
      )}
    >
      <svg viewBox={VIEWBOX} className="size-8 overflow-visible" aria-hidden="true">
        <path d={path} fill={colorDef.hex} />
        <g fill={"var(--background)"}>
          <ellipse cx={CENTER - 29} cy={CENTER - 8} rx={10} ry={7} />
          <ellipse cx={CENTER + 29} cy={CENTER - 8} rx={10} ry={7} />
        </g>
      </svg>
    </button>
  );
}

const GROK_SHAPES = BOT_SHAPES;
const CENTER = SHIPPED_BOT_AVATAR_CENTER;
export const GROK_MASCOT_SHAPES = BOT_MASCOT_SHAPES;
