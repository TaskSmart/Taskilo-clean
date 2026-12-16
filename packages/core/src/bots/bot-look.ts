import type { BotAvatarSet, TaskiloBotType } from "@rakazo/contracts";
import { BOT_COLOR_LIST, BOT_COLORS, echoType, parseBotAvatarValue } from "@rakazo/contracts";
import { DEFAULT_BOT_AVATAR_COLOR, resolvePersonaColorDef } from "../avatars/bot-avatar-colors.js";
import { taskiloCompanion } from "../avatars/companions.js";
import { SUPERBOT_AVATAR_SHAPE_KEYS } from "../avatars/superbot-avatar.js";
import { TASKILO_BOT_GREEN } from "../avatars/taskilo-bot-avatar.js";
import { newClientId } from "../primitives/client-id.js";

export const TASKILO_BOT_COLOR_LIST = [
  { id: "taskilo-green", name: "Taskilo Green", hex: TASKILO_BOT_GREEN },
  ...BOT_COLOR_LIST,
];

export function botLookWithTaskiloType(
  color = TASKILO_BOT_GREEN,
  type: TaskiloBotType = echoType(),
): string {
  return `${color}::taskilo_${type}`;
}

/** Representative avatars shown beside the account's style picker. */
export const BOT_STYLE_PREVIEWS = {
  organic: [
    botLookWithShape(DEFAULT_BOT_AVATAR_COLOR, SUPERBOT_AVATAR_SHAPE_KEYS.indexOf("waddle")),
    botLookWithShape(
      resolvePersonaColorDef("preview", "green").hex,
      SUPERBOT_AVATAR_SHAPE_KEYS.indexOf("onigiri"),
    ),
    botLookWithShape(
      resolvePersonaColorDef("preview", "orange").hex,
      SUPERBOT_AVATAR_SHAPE_KEYS.indexOf("heart"),
    ),
  ],
  rakazo: [
    botLookWithTaskiloType(),
    botLookWithTaskiloType(
      resolvePersonaColorDef("preview", "violet").hex,
      echoType({ accessory: "headphones" }),
    ),
    botLookWithTaskiloType(
      resolvePersonaColorDef("preview", "blue").hex,
      echoType({ accessory: "glasses" }),
    ),
  ],
} satisfies Record<BotAvatarSet, readonly string[]>;

/** The reserved id keeps the default shape stable from preview to chat. */
export interface NewBotLook {
  id: string;
  color: string;
}

export function newBotLook(): NewBotLook {
  return {
    id: `c${newClientId().replaceAll("-", "").slice(0, 24)}`,
    color: BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)]!,
  };
}

/** What a look picker shows as chosen for a stored avatar value. */
export interface BotLookState {
  photo: boolean;
  shapeIndex: number | null;
  taskiloType: TaskiloBotType | null;
  /** The palette color; a bot saved with a color's earlier, deeper value still selects it. */
  color: string;
  /** Neither a photo nor a studio shape: the bot's own body. */
  defaultLook: boolean;
}

export function botLookState(value: string, avatarSet?: BotAvatarSet): BotLookState {
  const parsed = parseBotAvatarValue(value, avatarSet);
  const photo = parsed.kind === "image";
  const shapeIndex = parsed.kind === "shape" ? parsed.shapeIndex : null;
  const taskiloType = parsed.kind === "taskilo" ? parsed.type : null;
  const stored =
    parsed.kind === "companion"
      ? taskiloCompanion(parsed.companionId).color
      : "color" in parsed
        ? parsed.color
        : DEFAULT_BOT_AVATAR_COLOR;
  return {
    photo,
    shapeIndex,
    taskiloType,
    color: resolvePersonaColorDef("preview", stored).hex,
    defaultLook: !photo && shapeIndex === null && taskiloType === null,
  };
}

export function botLookWithShape(color: string, shapeIndex: number): string {
  return `${color}::shape_${shapeIndex}`;
}

/** Keeps a chosen shape when the color changes; a photo is replaced by the color. */
export function botLookWithColor(value: string, color: string, avatarSet?: BotAvatarSet): string {
  const parsed = parseBotAvatarValue(value, avatarSet === "rakazo" ? avatarSet : undefined);
  if (parsed.kind === "taskilo" || avatarSet === "rakazo") {
    return botLookWithTaskiloType(color, parsed.kind === "taskilo" ? parsed.type : undefined);
  }
  if (parsed.kind !== "shape") return color;
  // Preserve the stored index so switching styles later still draws the same shape.
  const suffix = /::shape_\d+$/.exec(value)?.[0];
  return suffix ? `${color}${suffix}` : botLookWithShape(color, parsed.shapeIndex);
}
