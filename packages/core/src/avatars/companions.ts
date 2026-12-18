import type { BotAvatarSet, TaskiloCompanionId } from "@rakazo/contracts";
import { parseBotAvatarValue, TASKILO_COMPANION_IDS } from "@rakazo/contracts";

export {
  TASKILO_PET_LAYER_IDS,
  TASKILO_PET_PRESETS,
  type TaskiloPetAntennaTip,
  type TaskiloPetAppearance,
  type TaskiloPetAppearanceOverride,
  type TaskiloPetLayerId,
  type TaskiloPetPalette,
  type TaskiloPetSilhouette,
  taskiloPetAppearance,
  taskiloPetDataUrl,
  taskiloPetSvg,
} from "./pets.js";

export type { TaskiloCompanionId };
export { TASKILO_COMPANION_IDS };

export type TaskiloCompanionMotion = {
  blinkPeriodSeconds: number;
  idleLift: number;
  idleTilt: number;
  successLift: number;
  curiousGaze: boolean;
};

export const TASKILO_MASCOT_STATE_IDS = [
  "idle",
  "working",
  "listening",
  "speaking",
  "celebrating",
] as const;
export type TaskiloMascotState = (typeof TASKILO_MASCOT_STATE_IDS)[number];
export type TaskiloMascotTheme = "light" | "dark";
export type TaskiloMascotClassId = "originals" | "dojo";

export const TASKILO_MASCOT_CLASSES = [
  {
    id: "originals",
    name: "Taskilo Originals",
    description: "Clean Taskilo logo companions in distinct role colors",
    vectorMasters: true,
    states: TASKILO_MASCOT_STATE_IDS,
  },
  {
    id: "dojo",
    name: "Taskilo Dojo",
    description: "Clean Taskilo logo companions in focused role colors",
    vectorMasters: true,
    states: TASKILO_MASCOT_STATE_IDS,
  },
] as const satisfies readonly {
  id: TaskiloMascotClassId;
  name: string;
  description: string;
  vectorMasters: boolean;
  states: readonly TaskiloMascotState[];
}[];

/** @deprecated Use `TaskiloMascotClassId`. */
export type TaskiloCompanionCollectionId = TaskiloMascotClassId;
/** @deprecated Use `TASKILO_MASCOT_CLASSES`. */
export const TASKILO_COMPANION_COLLECTIONS = TASKILO_MASCOT_CLASSES;

export const TASKILO_MASCOT_STATES = [
  { id: "idle", label: "Ready", loops: true, motion: "blink" },
  { id: "working", label: "Working", loops: true, motion: "still" },
  { id: "listening", label: "Listening", loops: true, motion: "attention" },
  { id: "speaking", label: "Speaking", loops: true, motion: "pulse" },
  { id: "celebrating", label: "Celebrating", loops: false, motion: "lift" },
] as const satisfies readonly {
  id: TaskiloMascotState;
  label: string;
  loops: boolean;
  motion: "still" | "blink" | "attention" | "pulse" | "lift";
}[];

export const TASKILO_DOJO_DESIGN_SYSTEM = {
  version: 1,
  canvas: 256,
  safeArea: 24,
  bodyRatio: 0.62,
  eyeRatio: 0.15,
  belt: {
    color: "#151519",
    construction: "T-knot",
  },
  themes: {
    light: { gi: "#F7F4EE", outline: "#172033", shadow: "#1720331F" },
    dark: { gi: "#D9DCE3", outline: "#172033", shadow: "#00000052" },
  },
  states: TASKILO_MASCOT_STATES,
} as const;

export type TaskiloCompanion = {
  id: TaskiloCompanionId;
  mascotClass: TaskiloMascotClassId;
  name: string;
  description: string;
  color: string;
  png: string;
  webp: string;
  /** Vertical face adjustment relative to the companion canvas. */
  faceOffsetPercent: number;
  motion: TaskiloCompanionMotion;
};

export const DEFAULT_TASKILO_COMPANION_ID: TaskiloCompanionId = "cloud";

/** Companion art is used for saved companions. */
export function botCompanionId(
  value: string,
  avatarSet?: BotAvatarSet | null,
): TaskiloCompanionId | undefined {
  if (avatarSet === "organic") return undefined;
  const avatar = parseBotAvatarValue(value);
  return avatar.kind === "companion" ? avatar.companionId : undefined;
}

export const TASKILO_COMPANIONS = [
  {
    id: "cloud",
    mascotClass: "originals",
    name: "Cloud",
    description: "A curious little cloud",
    color: "#75B9EC",
    png: "cloud.png",
    webp: "cloud.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "sprout",
    mascotClass: "originals",
    name: "Sprout",
    description: "Your cheerful little sprout",
    color: "#6BCCA9",
    png: "sprout.png",
    webp: "sprout.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "ember",
    mascotClass: "originals",
    name: "Ember",
    description: "A bright little spark",
    color: "#F1A064",
    png: "ember.png",
    webp: "ember.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "luna",
    mascotClass: "originals",
    name: "Luna",
    description: "A gentle moonlit bunny",
    color: "#BAA0E5",
    png: "luna.png",
    webp: "luna.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "sunny",
    mascotClass: "originals",
    name: "Sunny",
    description: "Your little ray of sunshine",
    color: "#E7C365",
    png: "sunny.png",
    webp: "sunny.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "pebble",
    mascotClass: "originals",
    name: "Pebble",
    description: "A cool little explorer",
    color: "#91A5BB",
    png: "pebble.png",
    webp: "pebble.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "mochi",
    mascotClass: "originals",
    name: "Mochi",
    description: "A sweet little daydreamer",
    color: "#EAA6BD",
    png: "mochi.png",
    webp: "mochi.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "ripple",
    mascotClass: "originals",
    name: "Ripple",
    description: "A playful splash of energy",
    color: "#69CDD5",
    png: "ripple.png",
    webp: "ripple.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.7,
      idleLift: 1.5,
      idleTilt: 1.8,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "bleuy",
    mascotClass: "originals",
    name: "Bleuy",
    description: "Curious, playful and a little cheeky",
    color: "#5894ED",
    png: "bleuy.png",
    webp: "bleuy.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.3,
      idleLift: 2.3,
      idleTilt: 3,
      successLift: 4,
      curiousGaze: true,
    },
  },
  {
    id: "forti",
    mascotClass: "originals",
    name: "Forti",
    description: "Calm focus and big encouragement",
    color: "#5CB489",
    png: "forti.png",
    webp: "forti.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 5.2,
      idleLift: 0.8,
      idleTilt: 0.65,
      successLift: 4.5,
      curiousGaze: false,
    },
  },
  {
    id: "oyama",
    mascotClass: "originals",
    name: "Oyama",
    description: "Quiet strength and a black belt",
    color: "#D6BD94",
    png: "oyama.png",
    webp: "oyama.webp",
    faceOffsetPercent: -8.7,
    motion: {
      blinkPeriodSeconds: 5.7,
      idleLift: 0.6,
      idleTilt: 0.45,
      successLift: 2,
      curiousGaze: false,
    },
  },
  {
    id: "boxi",
    mascotClass: "originals",
    name: "Boxi",
    description: "Big gloves and bright energy",
    color: "#DE8B5A",
    png: "boxi.png",
    webp: "boxi.webp",
    faceOffsetPercent: 0,
    motion: {
      blinkPeriodSeconds: 4.1,
      idleLift: 2.5,
      idleTilt: 2.6,
      successLift: 4,
      curiousGaze: false,
    },
  },
  {
    id: "kilo",
    mascotClass: "dojo",
    name: "Kilo",
    description: "Confident leadership with a black-belt focus",
    color: "#2474F5",
    png: "kilo.png",
    webp: "kilo.webp",
    faceOffsetPercent: -6,
    motion: {
      blinkPeriodSeconds: 5.1,
      idleLift: 0.7,
      idleTilt: 0.5,
      successLift: 3,
      curiousGaze: false,
    },
  },
  {
    id: "sora",
    mascotClass: "dojo",
    name: "Sora",
    description: "Quick ideas and optimistic momentum",
    color: "#31C8EF",
    png: "sora.png",
    webp: "sora.webp",
    faceOffsetPercent: -6,
    motion: {
      blinkPeriodSeconds: 4.4,
      idleLift: 1.2,
      idleTilt: 1.3,
      successLift: 3.4,
      curiousGaze: true,
    },
  },
  {
    id: "miko",
    mascotClass: "dojo",
    name: "Miko",
    description: "Creative courage with a gentle touch",
    color: "#FF6D7C",
    png: "miko.png",
    webp: "miko.webp",
    faceOffsetPercent: -6,
    motion: {
      blinkPeriodSeconds: 4.9,
      idleLift: 0.8,
      idleTilt: 0.8,
      successLift: 3.2,
      curiousGaze: false,
    },
  },
  {
    id: "nori",
    mascotClass: "dojo",
    name: "Nori",
    description: "Strategic, observant and composed",
    color: "#6C32E8",
    png: "nori.png",
    webp: "nori.webp",
    faceOffsetPercent: -6,
    motion: {
      blinkPeriodSeconds: 5.5,
      idleLift: 0.55,
      idleTilt: 0.45,
      successLift: 2.8,
      curiousGaze: false,
    },
  },
] as const satisfies readonly TaskiloCompanion[];

export function isTaskiloCompanionId(
  value: string | null | undefined,
): value is TaskiloCompanionId {
  return TASKILO_COMPANION_IDS.some((id) => id === value);
}

export function resolveTaskiloCompanionId(value: string | null | undefined): TaskiloCompanionId {
  return isTaskiloCompanionId(value) ? value : DEFAULT_TASKILO_COMPANION_ID;
}

export function taskiloCompanion(id: string | null | undefined): TaskiloCompanion {
  const resolved = resolveTaskiloCompanionId(id);
  const companion = TASKILO_COMPANIONS.find((candidate) => candidate.id === resolved);
  if (!companion) throw new Error(`Missing Taskilo companion metadata for ${resolved}`);
  return companion;
}
