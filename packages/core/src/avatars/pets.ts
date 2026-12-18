import type { TaskiloCompanionId } from "@rakazo/contracts";
import { TASKILO_COMPANION_IDS } from "@rakazo/contracts";

export const TASKILO_PET_LAYER_IDS = [
  "ground-shadow",
  "ornament",
  "antenna-stems",
  "antenna-tips",
  "body",
  "body-accent",
  "t-face",
  "pupils",
] as const;

export type TaskiloPetLayerId = (typeof TASKILO_PET_LAYER_IDS)[number];
export type TaskiloPetAntennaTip = "round" | "diamond" | "leaf" | "flame" | "coin" | "square";
export type TaskiloPetSilhouette =
  | "plain"
  | "cloud-puffs"
  | "sprout-leaves"
  | "rocket-fins"
  | "moon-ring"
  | "sun-rays"
  | "stone-tabs"
  | "bow-loops"
  | "sensory-frills"
  | "message-wings"
  | "shield-shoulders"
  | "dojo-belt"
  | "boxing-gloves"
  | "crown-tabs"
  | "speed-wings"
  | "petals"
  | "orbit-dots";

export type TaskiloPetPalette = {
  body: string;
  accent: string;
  accentSoft: string;
  antenna: string;
  antennaTip: string;
  face: string;
  pupil: string;
  outline: string;
};

export type TaskiloPetAppearance = {
  palette: TaskiloPetPalette;
  antennaTip: TaskiloPetAntennaTip;
  silhouette: TaskiloPetSilhouette;
};

export type TaskiloPetAppearanceOverride = {
  palette?: Partial<TaskiloPetPalette>;
  antennaTip?: TaskiloPetAntennaTip;
  silhouette?: TaskiloPetSilhouette;
};

const basePalette = {
  antenna: "#14B8A6",
  face: "#FFFFFF",
  pupil: "#163B8F",
  outline: "#163B8F",
} as const;

function taskiloLogoAppearance(body: string): TaskiloPetAppearance {
  return {
    palette: {
      ...basePalette,
      body,
      accent: body,
      accentSoft: body,
      antennaTip: basePalette.antenna,
    },
    antennaTip: "round",
    silhouette: "plain",
  };
}

export const TASKILO_PET_PRESETS: Record<TaskiloCompanionId, TaskiloPetAppearance> = {
  cloud: taskiloLogoAppearance("#60A5FA"),
  sprout: taskiloLogoAppearance("#34D399"),
  ember: taskiloLogoAppearance("#F97316"),
  luna: taskiloLogoAppearance("#8B5CF6"),
  sunny: taskiloLogoAppearance("#F59E0B"),
  pebble: taskiloLogoAppearance("#64748B"),
  mochi: taskiloLogoAppearance("#EC4899"),
  ripple: taskiloLogoAppearance("#06B6D4"),
  bleuy: taskiloLogoAppearance("#2563EB"),
  forti: taskiloLogoAppearance("#059669"),
  oyama: taskiloLogoAppearance("#334155"),
  boxi: taskiloLogoAppearance("#EA580C"),
  kilo: taskiloLogoAppearance("#1D4ED8"),
  sora: taskiloLogoAppearance("#0EA5E9"),
  miko: taskiloLogoAppearance("#F43F5E"),
  nori: taskiloLogoAppearance("#7C3AED"),
};

export function taskiloPetAppearance(
  companionId: TaskiloCompanionId,
  override: TaskiloPetAppearanceOverride = {},
): TaskiloPetAppearance {
  const preset = TASKILO_PET_PRESETS[companionId];
  return {
    palette: { ...preset.palette, ...override.palette },
    antennaTip: override.antennaTip ?? preset.antennaTip,
    silhouette: override.silhouette ?? preset.silhouette,
  };
}

function antennaTips(style: TaskiloPetAntennaTip, color: string, accent: string): string {
  switch (style) {
    case "diamond":
      return `<path d="m34 3 10 10-10 10-10-10Z" fill="${color}"/><path d="m94 3 10 10-10 10-10-10Z" fill="${color}"/>`;
    case "leaf":
      return `<path d="M23 15C24 4 34 1 43 4c-1 10-8 17-19 16Z" fill="${color}"/><path d="M85 4c10-3 19 1 20 11l-1 5c-11 1-18-6-19-16Z" fill="${color}"/>`;
    case "flame":
      return `<path d="M24 17C22 9 31 6 34-3c8 9 12 16 4 23Z" fill="${color}"/><path d="M84 17c-2-8 7-11 10-20 8 9 12 16 4 23Z" fill="${color}"/>`;
    case "coin":
      return `<circle cx="34" cy="13" r="10" fill="${color}"/><circle cx="34" cy="13" r="4" fill="${accent}"/><circle cx="94" cy="13" r="10" fill="${color}"/><circle cx="94" cy="13" r="4" fill="${accent}"/>`;
    case "square":
      return `<rect x="25" y="4" width="18" height="18" rx="4" fill="${color}"/><rect x="85" y="4" width="18" height="18" rx="4" fill="${color}"/>`;
    default:
      return `<g fill="${color}"><circle cx="34" cy="15" r="8" opacity=".16"/><circle cx="94" cy="15" r="8" opacity=".16"/><circle cx="34" cy="13" r="8"/><circle cx="94" cy="13" r="8"/></g><g fill="#FFFFFF" opacity=".18"><circle cx="31" cy="10" r="2.5"/><circle cx="91" cy="10" r="2.5"/></g>`;
  }
}

function ornament(
  style: TaskiloPetSilhouette,
  accent: string,
  soft: string,
  outline: string,
): string {
  switch (style) {
    case "plain":
      return "";
    case "cloud-puffs":
      return `<g fill="${soft}"><circle cx="10" cy="64" r="9"/><circle cx="7" cy="78" r="7"/><circle cx="118" cy="64" r="9"/><circle cx="121" cy="78" r="7"/></g>`;
    case "sprout-leaves":
      return `<path d="M17 60C5 55 1 45 4 37c12 1 19 9 18 21ZM111 60c12-5 16-15 13-23-12 1-19 9-18 21Z" fill="${soft}"/>`;
    case "rocket-fins":
      return `<path d="M18 63 2 78l18 8-2-11-9 2 9-7ZM110 63l16 15-18 8 2-11 9 2-9-7Z" fill="${soft}"/>`;
    case "moon-ring":
      return `<path d="M14 38C-2 49-2 84 18 96 6 73 8 55 26 39Z" fill="${soft}"/><circle cx="111" cy="39" r="6" fill="${accent}"/>`;
    case "sun-rays":
      return `<g fill="${soft}"><path d="m16 44-14-5 11 13ZM112 44l14-5-11 13ZM17 87 4 94l16 1ZM111 87l13 7-16 1Z"/></g>`;
    case "stone-tabs":
      return `<path d="m17 52-14 8 4 18 12 4 2-18ZM111 52l14 8-4 18-12 4-2-18Z" fill="${soft}" stroke="${outline}" stroke-width="2"/>`;
    case "bow-loops":
      return `<path d="M19 42C5 30 0 48 17 53l9-4ZM109 42c14-12 19 6 2 11l-9-4Z" fill="${soft}"/>`;
    case "sensory-frills":
      return `<g fill="${soft}" stroke="${outline}" stroke-width="2"><circle cx="8" cy="58" r="6"/><circle cx="4" cy="73" r="6"/><circle cx="10" cy="88" r="6"/><circle cx="120" cy="58" r="6"/><circle cx="124" cy="73" r="6"/><circle cx="118" cy="88" r="6"/></g>`;
    case "message-wings":
      return `<path d="M18 58 2 69l16 14V71L8 69l10-4ZM110 58l16 11-16 14V71l10-2-10-4Z" fill="${soft}" stroke="${accent}" stroke-width="2"/>`;
    case "shield-shoulders":
      return `<path d="M18 55 4 62l5 22 11-8ZM110 55l14 7-5 22-11-8Z" fill="${soft}"/>`;
    case "dojo-belt":
      return `<path d="M13 86h102v15H13Z" fill="${accent}"/><path d="m55 90 9 8 9-8 8 8-17 13-17-13Z" fill="${outline}"/>`;
    case "boxing-gloves":
      return `<path d="M18 62C3 55-2 70 7 82c4 5 10 3 14-2ZM110 62c15-7 20 8 11 20-4 5-10 3-14-2Z" fill="${soft}" stroke="${accent}" stroke-width="2"/>`;
    case "crown-tabs":
      return `<path d="m28 33 7-17 10 11 19-18 19 18 10-11 7 17Z" fill="${soft}"/>`;
    case "speed-wings":
      return `<path d="M18 57 0 64l17 5L1 78l18 2ZM110 57l18 7-17 5 16 9-18 2Z" fill="${soft}"/>`;
    case "petals":
      return `<g fill="${soft}"><ellipse cx="8" cy="55" rx="7" ry="12" transform="rotate(-35 8 55)"/><ellipse cx="7" cy="78" rx="7" ry="12" transform="rotate(35 7 78)"/><ellipse cx="120" cy="55" rx="7" ry="12" transform="rotate(35 120 55)"/><ellipse cx="121" cy="78" rx="7" ry="12" transform="rotate(-35 121 78)"/></g>`;
    case "orbit-dots":
      return `<path d="M5 64c9-24 109-24 118 0" fill="none" stroke="${soft}" stroke-width="5" stroke-linecap="round"/><circle cx="6" cy="64" r="6" fill="${accent}"/><circle cx="122" cy="64" r="6" fill="${accent}"/>`;
  }
}

function paletteColor(value: string, fallback: string) {
  if (typeof value !== "string" || !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) {
    return fallback;
  }
  return value;
}

// Stable across SSR/native exports; include the instance and palette so customized
// avatars cannot accidentally pick up another avatar's SVG paint definitions.
function paintNamespace(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return `taskilo-h-${(hash >>> 0).toString(36)}`;
}

export function taskiloPetSvg(
  companionId: TaskiloCompanionId,
  override: TaskiloPetAppearanceOverride = {},
  instanceId: string = companionId,
): string {
  const idFromCatalog = TASKILO_COMPANION_IDS.find((id) => id === companionId);
  if (!idFromCatalog) throw new RangeError("Unknown companion");
  const appearance = taskiloPetAppearance(idFromCatalog, override);
  const preset = TASKILO_PET_PRESETS[idFromCatalog].palette;
  const palette = { ...preset };
  for (const key of Object.keys(preset) as (keyof TaskiloPetPalette)[]) {
    palette[key] = paletteColor(appearance.palette[key], preset[key]);
  }
  const bodyPath =
    "M16 56c0-18 14-32 32-32h32c18 0 32 14 32 32v20c0 18-14 32-32 32H70l-12 12v-12H48c-18 0-32-14-32-32V56Z";
  const facePath = "M34 51h60v16H72v25H56V67H34Z";
  const id = paintNamespace(JSON.stringify([instanceId, companionId, appearance]));
  const paint = (name: string) => `url(#${id}-${name})`;
  // SVG gradients and paths work in both browsers and react-native-svg. Avoid
  // raster textures, filters and foreignObject so the editable layers stay portable.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" focusable="false" aria-hidden="true" data-taskilo-pet="${idFromCatalog}" data-design="h-3d">
  <defs>
    <radialGradient id="${id}-ground"><stop stop-color="${palette.outline}" stop-opacity=".24"/><stop offset="1" stop-color="${palette.outline}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-depth" x1="0" y1="0" x2=".7" y2="1"><stop stop-color="${palette.body}"/><stop offset="1" stop-color="${palette.outline}"/></linearGradient>
    <radialGradient id="${id}-light" cx=".3" cy=".17" r=".88"><stop stop-color="#FFFFFF" stop-opacity=".55"/><stop offset=".48" stop-color="#FFFFFF" stop-opacity=".04"/><stop offset=".72" stop-color="${palette.outline}" stop-opacity=".08"/><stop offset="1" stop-color="${palette.outline}" stop-opacity=".6"/></radialGradient>
    <radialGradient id="${id}-rim" cx=".5" cy=".4" r=".68"><stop offset=".55" stop-color="#FFFFFF" stop-opacity="0"/><stop offset=".82" stop-color="#FFFFFF" stop-opacity=".08"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".5"/></radialGradient>
    <linearGradient id="${id}-antenna" x1="0" y1="0" x2="1" y2=".65"><stop stop-color="#FFFFFF" stop-opacity=".65"/><stop offset=".42" stop-color="#FFFFFF" stop-opacity=".05"/><stop offset="1" stop-color="${palette.outline}" stop-opacity=".32"/></linearGradient>
    <radialGradient id="${id}-tip" cx=".3" cy=".22" r=".85"><stop stop-color="#FFFFFF" stop-opacity=".64"/><stop offset=".45" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="1" stop-color="${palette.outline}" stop-opacity=".3"/></radialGradient>
    <linearGradient id="${id}-face" x1="0" y1="0" x2=".25" y2="1"><stop stop-color="${palette.face}"/><stop offset=".55" stop-color="${palette.face}"/><stop offset="1" stop-color="${palette.face}" stop-opacity=".88"/></linearGradient>
    <linearGradient id="${id}-eye" x1="0" y1="0" x2=".65" y2="1"><stop stop-color="${palette.pupil}"/><stop offset="1" stop-color="${palette.outline}"/></linearGradient>
    <clipPath id="${id}-body-clip"><path d="${bodyPath}"/></clipPath>
  </defs>
  <g data-layer="ground-shadow"><ellipse cx="65" cy="121" rx="43" ry="6" fill="${paint("ground")}"/></g>
  <g data-layer="ornament">${ornament(appearance.silhouette, palette.accent, palette.accentSoft, palette.outline)}</g>
  <g data-layer="antenna-stems">
    <path d="m45 29-8-11m46 11 8-11" fill="none" stroke="${palette.outline}" stroke-linecap="round" stroke-width="9" opacity=".2"/>
    <path d="m45 27-8-11m46 11 8-11" fill="none" stroke="${palette.antenna}" stroke-linecap="round" stroke-width="8"/>
    <path d="m45 27-8-11m46 11 8-11" fill="none" stroke="${paint("antenna")}" stroke-linecap="round" stroke-width="8"/>
  </g>
  <g data-layer="antenna-tips" style="color:${palette.antennaTip}">
    ${antennaTips(appearance.antennaTip, palette.antennaTip, palette.accent)}
    ${antennaTips(appearance.antennaTip, paint("tip"), palette.accent)}
  </g>
  <g data-layer="body">
    <path fill="${paint("depth")}" transform="translate(0 3)" d="${bodyPath}"/>
    <path class="taskilo-companion-body-shape" fill="${palette.body}" d="${bodyPath}"/>
  </g>
  <g data-layer="body-accent" clip-path="${paint("body-clip")}">
    <path fill="${paint("light")}" d="${bodyPath}"/>
    <path fill="${paint("rim")}" d="${bodyPath}"/>
    <path d="M25 47c4-11 12-17 25-17h27" fill="none" stroke="#FFFFFF" stroke-linecap="round" stroke-width="1.5" opacity=".38"/>
  </g>
  <g data-layer="t-face">
    <path class="taskilo-companion-t-stem" fill="${paint("face")}" d="${facePath}"/>
  </g>
  <g data-layer="pupils" fill="${paint("eye")}">
    <g class="taskilo-companion-pupil"><circle cx="43" cy="59" r="4.5"/><circle cx="41.7" cy="57.6" r="1" fill="#FFFFFF" opacity=".65"/></g>
    <g class="taskilo-companion-pupil"><circle cx="85" cy="59" r="4.5"/><circle cx="83.7" cy="57.6" r="1" fill="#FFFFFF" opacity=".65"/></g>
  </g>
</svg>`;
}

export function taskiloPetDataUrl(
  companionId: TaskiloCompanionId,
  override: TaskiloPetAppearanceOverride = {},
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(taskiloPetSvg(companionId, override))}`;
}
