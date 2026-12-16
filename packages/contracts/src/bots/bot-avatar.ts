import * as z from "zod";

/** Matches the eight shipped mascot shapes in `@rakazo/core`. */
export const BOT_AVATAR_SHAPE_COUNT = 8;

export const ROBOT_AVATAR_SHAPE_COUNT = 12;

/**
 * 256x256 webp data URLs from Avatar Studio stay well under this. Cap writes so
 * a pasted raw photo cannot bloat every bot list payload.
 */
export const BOT_AVATAR_VALUE_MAX_LENGTH = 200_000;

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SHAPE_SUFFIX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})::shape_\d+$/;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

// Old numbered shapes map through this fixed list, even as the picker grows.
const LEGACY_TASKILO_BOT_TYPES = [
  "bookmark",
  "cap",
  "fold",
  "antenna",
  "tabs",
  "shield",
  "square",
  "loop",
  "buddy",
  "badge",
] as const;
export const TASKILO_BOT_TYPES = [...LEGACY_TASKILO_BOT_TYPES, "comet", "relay"] as const;
export type ClassicTaskiloType = (typeof TASKILO_BOT_TYPES)[number];

export const ECHO_ACCESSORIES = [
  "none",
  "glasses",
  "headphones",
  "headband",
  "ears",
  "shades",
  "crown",
  "antenna",
  "bow",
  "graduate",
  "cap",
  "hearts",
] as const;
export const ECHO_PERSONALITIES = ["friendly", "curious", "playful"] as const;
export const ECHO_STYLES = ["flat", "3d"] as const;
export type EchoLook = {
  style: (typeof ECHO_STYLES)[number];
  accessory: (typeof ECHO_ACCESSORIES)[number];
  personality: (typeof ECHO_PERSONALITIES)[number];
};
export type EchoType =
  `echo-${EchoLook["style"]}-${EchoLook["accessory"]}-${EchoLook["personality"]}`;
export type TaskiloBotType = ClassicTaskiloType | EchoType;

export const DEFAULT_ECHO: EchoLook = { style: "flat", accessory: "none", personality: "friendly" };

export function echoType(look: Partial<EchoLook> = {}): EchoType {
  const { style, accessory, personality } = { ...DEFAULT_ECHO, ...look };
  return `echo-${style}-${accessory}-${personality}`;
}

export function parseEchoType(value: string | null | undefined): EchoLook | undefined {
  if (!value?.startsWith("echo-")) return;
  const parts = value.split("-");
  if (parts.length !== 4) return;
  const style = ECHO_STYLES.find((v) => v === parts[1]);
  const accessory = ECHO_ACCESSORIES.find((v) => v === parts[2]);
  const personality = ECHO_PERSONALITIES.find((v) => v === parts[3]);
  if (style && accessory && personality) return { style, accessory, personality };
}

const TASKILO_BOT_VALUE = /^(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)::taskilo_([a-z0-9-]{1,40})$/;

function parseTaskiloBotValue(raw: string) {
  const match = TASKILO_BOT_VALUE.exec(raw);
  if (!match) return undefined;
  const echo = parseEchoType(match[2]);
  const type = echo ? echoType(echo) : TASKILO_BOT_TYPES.find((type) => type === match[2]);
  return type ? { kind: "taskilo" as const, color: match[1]!, type } : undefined;
}

export const TASKILO_COMPANION_IDS = [
  "cloud",
  "sprout",
  "ember",
  "luna",
  "sunny",
  "pebble",
  "mochi",
  "ripple",
  "bleuy",
  "forti",
  "oyama",
  "boxi",
  "kilo",
  "sora",
  "miko",
  "nori",
] as const;
export type TaskiloCompanionId = (typeof TASKILO_COMPANION_IDS)[number];

const TASKILO_COMPANION_VALUES = new Set<string>(
  TASKILO_COMPANION_IDS.map((id) => `companion:${id}`),
);

export type ParsedBotAvatar =
  | { kind: "image"; imageUrl: string }
  | { kind: "companion"; companionId: TaskiloCompanionId }
  | { kind: "taskilo"; color: string; type: TaskiloBotType }
  | { kind: "shape"; color: string; shapeIndex: number }
  | { kind: "color"; color: string }
  | { kind: "other"; raw: string };

export function parseBotAvatarValue(raw: string, avatarSet?: BotAvatarSet): ParsedBotAvatar {
  if (TASKILO_COMPANION_VALUES.has(raw)) {
    return { kind: "companion", companionId: raw.slice("companion:".length) as TaskiloCompanionId };
  }
  if (raw.startsWith("data:image/")) {
    return { kind: "image", imageUrl: raw };
  }
  const taskilo = parseTaskiloBotValue(raw);
  if (taskilo) {
    return avatarSet === "organic" ? { kind: "color", color: taskilo.color } : taskilo;
  }
  if (raw.includes("::shape_")) {
    const parts = raw.split("::shape_");
    const color = parts[0] || "#F97316";
    const rawShape = parts[1] ?? "0";
    const parsedShape = /^\d+$/.test(rawShape) ? Number(rawShape) : 0;
    const count = avatarSet === undefined ? BOT_AVATAR_SHAPE_COUNT : ROBOT_AVATAR_SHAPE_COUNT;
    const shapeIndex = Number.isSafeInteger(parsedShape) ? parsedShape % count : 0;
    if (avatarSet === "rakazo") {
      return {
        kind: "taskilo",
        color,
        type: LEGACY_TASKILO_BOT_TYPES[shapeIndex % LEGACY_TASKILO_BOT_TYPES.length]!,
      };
    }
    return { kind: "shape", color, shapeIndex };
  }
  if (HEX_COLOR.test(raw)) {
    return avatarSet === "rakazo"
      ? { kind: "taskilo", color: raw, type: TASKILO_BOT_TYPES[0] }
      : { kind: "color", color: raw };
  }
  return { kind: "other", raw };
}

/** True for values we persist on `bots.color`. */
export function isBotAvatarValue(raw: string): boolean {
  if (!raw || raw.length > BOT_AVATAR_VALUE_MAX_LENGTH) return false;
  return (
    TASKILO_COMPANION_VALUES.has(raw) ||
    parseTaskiloBotValue(raw) !== undefined ||
    HEX_COLOR.test(raw) ||
    SHAPE_SUFFIX.test(raw) ||
    DATA_IMAGE.test(raw)
  );
}

export const BotAvatarValueSchema = z
  .string()
  .min(1)
  .max(BOT_AVATAR_VALUE_MAX_LENGTH)
  .refine(isBotAvatarValue, { message: "Invalid bot avatar" });

/** Per-bot set. Missing values belong to the original renderer. */
export const BotAvatarSetSchema = z.enum(["organic", "rakazo"]);

export type BotAvatarSet = z.infer<typeof BotAvatarSetSchema>;

export const DEFAULT_NEW_BOT_AVATAR_SET: BotAvatarSet = "rakazo";

export function resolveBotAvatarSet(value?: string | null): BotAvatarSet {
  return value === "rakazo" ? "rakazo" : "organic";
}

export interface BotColorDef {
  id: string;
  name: string;
  /** The bot's one color: its avatar, name and bubble all start from it. */
  hex: string;
  /** Deeper value this color was stored as before; existing bots still resolve through it. */
  previousHex?: string;
}

/** The one bot palette: every picker offers it and the server assigns from it. */
export const BOT_COLOR_LIST: readonly BotColorDef[] = [
  { id: "white", name: "Staff White", hex: "#FFFFFF" },
  {
    id: "violet",
    name: "Executive Violet",
    hex: "#A97EFE",
    previousHex: "#8B5CF6",
  },
  {
    id: "green",
    name: "Emerald",
    hex: "#00C972",
    previousHex: "#10B981",
  },
  {
    id: "orange",
    name: "Forge Orange",
    hex: "#FF781C",
    previousHex: "#F97316",
  },
  {
    id: "cyan",
    name: "Cyber Cyan",
    hex: "#1CC3B0",
    previousHex: "#06B6D4",
  },
  {
    id: "blue",
    name: "Cobalt Blue",
    hex: "#2A92FE",
    previousHex: "#3B82F6",
  },
  {
    id: "yellow",
    name: "Amber Gold",
    hex: "#FFAF38",
    previousHex: "#EAB308",
  },
  {
    id: "brown",
    name: "Caramel Bronze",
    hex: "#A27952",
    previousHex: "#8D6E63",
  },
  {
    id: "red",
    name: "Crimson Red",
    hex: "#FF3E51",
    previousHex: "#EF4444",
  },
  {
    id: "magenta",
    name: "Neon Pink",
    hex: "#FF5EB1",
    previousHex: "#EC4899",
  },
  {
    id: "gray",
    name: "Slate Silver",
    hex: "#94A3B8",
    previousHex: "#64748B",
  },
];

export const BOT_COLORS: readonly string[] = BOT_COLOR_LIST.map((color) => color.hex);
