import { parseBotAvatarValue } from "@rakazo/contracts";
import { avatarIdentitySeed } from "./avatar-shape.js";
import {
  contrastRatio,
  DEFAULT_BOT_AVATAR_COLOR,
  resolvePersonaColorDef,
} from "./bot-avatar-colors.js";
import { taskiloCompanion } from "./companions.js";
import type { LogoAvatarActivity } from "./logo-avatar-activity.js";
import { seededLogoAvatarColor } from "./logo-avatar-traits.js";

// Robot artwork adapted from Superbot by David Ondrej (MIT). See NOTICE.
const DARK = "#141414";
const rect = (x: number, y: number, w: number, h: number, rx: number, f: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${f}"/>`;
const circ = (cx: number, cy: number, r: number, f: string) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${f}"/>`;
const ell = (cx: number, cy: number, rx: number, ry: number, f: string, rot = 0) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${f}" transform="rotate(${rot} ${cx} ${cy})"/>`;
const path = (d: string, f: string, round = 0) =>
  `<path d="${d}" fill="${f}"${round ? ` stroke="${f}" stroke-width="${round}" stroke-linejoin="round"` : ""}/>`;
const tilt = (deg: number, s: string) => `<g transform="rotate(${deg} 24 24)">${s}</g>`;
const nub = (x: number, y: number, h: number, f: string) =>
  rect(x - 1.3, y - h, 2.6, h + 2, 1.3, f) + circ(x, y - h, 3, f);
const visor =
  (ink: string, activity?: LogoAvatarActivity) => (x: number, y: number, w: number, h: number) => {
    const s = h / 12;
    const g = w * 0.22;
    const eyeX = activity === "thinking" ? 1.3 * s : 0;
    const eyeY = activity === "thinking" ? -1.1 * s : 0;
    const eyeHeight = activity === "waiting" ? 2.8 * s : 5.8 * s;
    const eye = (ex: number) =>
      rect(ex - 1.5 * s + eyeX, y - eyeHeight / 2 + eyeY, 3 * s, eyeHeight, 1.5 * s, ink);
    return rect(x - w / 2, y - h / 2, w, h, h / 2, DARK) + eye(x - g) + eye(x + g);
  };
const GEAR = `${Array.from({ length: 97 }, (_, i) => {
  const a = (i / 96) * Math.PI * 2;
  const r = 18.5 + 2.6 * Math.cos(8 * a);
  return `${i ? "L" : "M"}${(24 + r * Math.sin(a)).toFixed(2)} ${(24 - r * Math.cos(a)).toFixed(2)}`;
}).join("")}Z`;

// Shape indices are saved with bots. Keep this order stable.
const SHAPES: Record<string, (color: string, face: ReturnType<typeof visor>) => string> = {
  waddle: (k, f) =>
    nub(24, 9, 3, k) +
    ell(16.5, 41, 5.5, 3, k) +
    ell(31.5, 41, 5.5, 3, k) +
    circ(24, 24, 16.5, k) +
    f(24, 24, 23, 12),
  drop: (k, f) =>
    path("M24 6c9 0 15 12 17 22 2 10-6 15-17 15S5 38 7 28C9 18 15 6 24 6z", k) + f(24, 27, 22, 12),
  cloud: (k, f) =>
    nub(26, 12, 6, k) +
    circ(15, 27, 10, k) +
    circ(26, 22, 12, k) +
    circ(35, 29, 9, k) +
    rect(5, 27, 38, 15, 7.5, k) +
    f(24, 30, 22, 11),
  bean: (k, f) => nub(20, 9, 5, k) + ell(24, 26, 20, 14, k, -12) + f(24, 26, 23, 12),
  onigiri: (k, f) => path("M24 9L41 38H7Z", k, 12) + f(24, 30, 20, 11),
  peanut: (k, f) =>
    nub(24, 11, 4, k) +
    circ(15, 26, 12, k) +
    circ(33, 26, 12, k) +
    rect(15, 17, 18, 18, 0, k) +
    f(24, 25, 26, 12),
  pebble: (k, f) =>
    path("M9 16C13 8 30 4 38 11s7 22-3 29-26 5-29-7c-1-6 1-13 3-17z", k) + f(25, 25, 23, 12),
  square: (k, f) => tilt(12, nub(24, 9, 4, k) + rect(8, 9, 32, 32, 12, k) + f(24, 25, 22, 12)),
  jelly: (k, f) => tilt(18, ell(24, 25, 13.5, 19, k) + f(24, 22, 19, 11)),
  gem: (k, f) => path("M24 7L40.5 18.5L34.5 40H13.5L7.5 18.5Z", k, 9) + f(24, 26, 22, 12),
  gear: (k, f) => path(GEAR, k) + f(24, 24, 24, 12),
  heart: (k, f) =>
    path("M24 42L7 25A9.5 9.5 0 0 1 24 13A9.5 9.5 0 0 1 41 25Z", k, 6) + f(24, 25, 22, 11),
};

export const SUPERBOT_AVATAR_SHAPE_KEYS = Object.keys(SHAPES);
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function robotAvatarColor(value: string, identity: string): string {
  if (!value) return seededLogoAvatarColor(identity);
  const avatar = parseBotAvatarValue(value);
  if (avatar.kind === "companion") return taskiloCompanion(avatar.companionId).color;
  return resolvePersonaColorDef(identity, "color" in avatar ? avatar.color : value).hex;
}

export function superbotAvatarSvg(
  color: string,
  identity: string,
  shapeIndex?: number,
  activity?: LogoAvatarActivity,
): string {
  const fill = HEX_COLOR.test(color) ? color : DEFAULT_BOT_AVATAR_COLOR;
  const index = shapeIndex ?? avatarIdentitySeed(identity) % SUPERBOT_AVATAR_SHAPE_KEYS.length;
  const key = SUPERBOT_AVATAR_SHAPE_KEYS[index];
  const draw = SHAPES[key ?? "waddle"]!;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 48 48">${draw(fill, visor(contrastRatio(fill, DARK) < 3 ? "#FFF" : fill, activity))}</svg>`;
}

export function superbotAvatarSource(
  color: string,
  identity: string,
  shapeIndex?: number,
  activity?: LogoAvatarActivity,
): string {
  return `data:image/svg+xml,${encodeURIComponent(superbotAvatarSvg(color, identity, shapeIndex, activity))}`;
}
