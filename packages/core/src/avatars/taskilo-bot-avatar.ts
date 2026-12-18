import type { ClassicTaskiloType, TaskiloBotType } from "@rakazo/contracts";
import { parseEchoType } from "@rakazo/contracts";
import { botEyeColor, lightTokens } from "@rakazo/ui-tokens";
import { contrastRatio } from "./bot-avatar-colors.js";
import { ECHO_BODY, echoAccessories } from "./echo-art.js";
import type { LogoAvatarActivity } from "./logo-avatar-activity.js";
import { logoAvatarPaint } from "./logo-avatar-art.js";

export const TASKILO_BOT_GREEN = "#328F52";
export const TASKILO_BOT_VIEWBOX_SIZE = 48;
export const TASKILO_BOT_LIGHTING = {
  x1: "13%",
  y1: "0%",
  x2: "85%",
  y2: "100%",
};
export const TASKILO_BOT_EDGE_TRANSFORM = "translate(1.25 1.6)";

interface TaskiloBotArt {
  body: string;
  fold?: string;
  facePlate?: string;
  eyes: readonly [leftX: number, leftY: number, rightX: number, rightY: number];
  mouth: string;
  mouthCenter: readonly [x: number, y: number];
  openMouth?: boolean;
}

const ART: Record<ClassicTaskiloType, TaskiloBotArt> = {
  bookmark: {
    body: "M9 23V14Q9 10 14 8L32 2Q39 0 39 8V12ZM10 26Q9 25 13 23L39 14.5V44Q39 45.5 37.5 44.5L26 36.5L15 44.5Q13.5 45.5 13.5 44V26.5Z",
    eyes: [21, 25, 31.5, 23.5],
    mouth: "M24 30Q27 33.5 30 29.5",
    mouthCenter: [27, 30],
  },
  cap: {
    body: "M4 24V18Q4 13 11 10L33 4Q43 2 43 12V24L39 22V33Q39 43 29 43H17Q8 43 8 34V22Z",
    facePlate: "M12 21L31 15L35 20V33Q35 39 29 39H18Q12 39 12 33Z",
    fold: "M30 15L43 11V24Z",
    eyes: [18, 27, 29, 26],
    mouth: "M20 31H27Q27 36 23.5 36Q20 36 20 31Z",
    mouthCenter: [23.5, 32],
    openMouth: true,
  },
  fold: {
    body: "M6 16Q6 10 13 8L30 3Q37 1 39 7Q41 13 34 16L10 25L17 30L34 24V15L41 20Q43 22 43 26V43Q43 45 41 44L32 40L10 45Q8 45.5 8 43V36Q8 32 12 31L7 26Q6 25 6 22Z",
    fold: "M6 23L16 28L20 31L12 32ZM34 15L42 21L34 25Z",
    facePlate: "M10 25L34 16V24L17 30Z",
    eyes: [19, 24, 28, 21],
    mouth: "M22 26Q24.5 28 27 24.5",
    mouthCenter: [24.5, 25.5],
  },
  antenna: {
    body: "M6 30V24Q6 17 15 14L27 10L28 6A4 4 0 1 1 32 7L31 9Q39 8 42 18L6 30ZM6 34L42 22V31Q42 39 34 41L19 45Q7 47 6 36Z",
    facePlate: "M10 33L38 23.5V31Q38 36 33 37.5L19 41Q10 43 10 35Z",
    eyes: [17, 34, 31, 29.5],
    mouth: "M22 36Q25 36 27 32.8",
    mouthCenter: [24.5, 34.5],
  },
  tabs: {
    body: "M10 16V5Q10 3 12 4L15 7L19 4Q20 3 20 5V13L32 12V5Q32 3 34 4L37 7L40 4Q42 3 42 5V14Q46 17 46 24V29Q46 38 36 39V43Q36 44.5 34.5 43.5L28 40L21.5 43.5Q20 44.5 20 43V39H13Q3 39 3 29V25Q3 19 10 16Z",
    facePlate: "M8 24Q8 20 13 19L35 17Q41 17 41 23V29Q41 34 35 34H14Q8 34 8 28Z",
    eyes: [17, 24.5, 32, 23.5],
    mouth: "M21 28Q24.5 31.5 28 27.5",
    mouthCenter: [24.5, 28],
  },
  shield: {
    body: "M5 24V16Q5 10 16 6Q33 0 40 6Q43 8 43 11ZM5 27L43 14V21Q43 33 32 40V46L24 42L16 46V40Q6 35 5 27Z",
    eyes: [17, 27, 32, 23.5],
    mouth: "M21 32Q26 35 29 30",
    mouthCenter: [25, 31],
  },
  square: {
    body: "M5 23V17Q5 6 17 6H31Q39 6 42 10ZM5 27L43 13Q44 15 44 18V31Q44 42 33 42H17Q5 42 5 30Z",
    eyes: [17, 28, 33, 25],
    mouth: "M25 29A2.5 3 0 1 1 25 35A2.5 3 0 1 1 25 29Z",
    mouthCenter: [25, 31],
    openMouth: true,
  },
  loop: {
    body: "M42 19Q39 13 28 16Q14 18 12 25Q12 33 22 34Q29 35 35 32Q42 30 42 37V44Q42 46 40 45L36 42L32 45Q30 46 30 44V41Q17 43 10 36Q3 30 4 22Q5 11 18 7Q32 2 39 6Q46 9 42 19Z",
    fold: "M12 25Q10 36 23 40Q15 41 10 36Q7 30 12 25Z",
    facePlate: "M12 25Q12 19 23 17Q34 14 39 18Q43 21 40 26Q36 33 26 34Q12 36 12 25Z",
    eyes: [19, 25, 31, 22.5],
    mouth: "M22.5 28.5Q26 32 29 27",
    mouthCenter: [26, 28],
  },
  buddy: {
    body: "M6 25V17Q6 11 14 8L31 3Q41 0 42 10V12ZM6 29L42 16V30Q42 38 33 39V42H36Q40 42 40 45H30Q28 45 28 43V39H21V43Q21 45 19 45H10Q10 42 14 42H16V39Q6 37 6 29Z",
    facePlate: "M10 28L38 18V30Q38 35 32 35H17Q10 35 10 29Z",
    eyes: [18, 28, 32, 24],
    mouth: "M22 30.5Q26 33 28 28.5",
    mouthCenter: [25, 29.5],
  },
  badge: {
    body: "M5 24V18Q5 12 13 9L36 3Q43 1 43 8V13ZM5 27L43 16V36Q43 41 39 45L24 36L7 45Q5 46 5 43Z",
    eyes: [16, 28, 32, 24.5],
    mouth: "M19 30L29 28.5Q30 34 25 34.5Q21 35 19 30Z",
    mouthCenter: [24.5, 30],
    openMouth: true,
  },
  comet: {
    body: "M13 18Q16 9 26 6L34 4Q43 2 45 11L46 15L13 27ZM12 30L46 18L45 24Q44 34 35 36L25 38L8 45Q5 46 7 43L13 36L4 38Q1 39 4 36Z",
    fold: "M13 36L25 38L8 45Q5 46 7 43Z",
    facePlate: "M17 29L42 21L41 26Q40 32 34 34L24 36Q17 37 17 29Z",
    eyes: [23, 30, 36, 26.3],
    mouth: "M27 32Q31 34 33 29.5",
    mouthCenter: [30, 31],
  },
  relay: {
    body: "M5 24V19Q5 14 10 12V6Q10 4 12 4L21 6Q23 6 23 8V10L31 8V5Q31 3 34 3L40 4Q42 4 42 7V11Q45 13 45 17ZM5 28L45 20V30Q45 38 37 39V43Q37 45 35 45H31Q29 45 29 43V40H21V43Q21 45 19 45H15Q13 45 13 43V39Q5 37 5 28Z",
    fold: "M12 6L21 8V10L12 12ZM33 5L40 6V10L33 8Z",
    facePlate: "M10 28L40 22V30Q40 35 34 36H18Q10 36 10 29Z",
    eyes: [18, 30, 33, 27],
    mouth: "M22 32L29 31Q28 35 25.5 35Q23 35 22 32Z",
    mouthCenter: [25.5, 32],
    openMouth: true,
  },
};

export function taskiloBotOutline(type: TaskiloBotType): string {
  const echo = parseEchoType(type);
  return echo
    ? ECHO_BODY + (echoAccessories[echo.accessory].shell ?? "")
    : ART[type as ClassicTaskiloType].body;
}

function taskiloFace(art: TaskiloBotArt, activity?: LogoAvatarActivity, replying = false) {
  const [x, y] = art.mouthCenter;
  switch (activity) {
    case "writing":
      return replying
        ? {
            gaze: [0, -0.7] as const,
            eyeHeight: 2.4,
            mouth: `M${x - 3.3} ${y + 0.1}q3.3 .6 6.6 -1q-.8 4.4 -3.5 4.5q-2.5 .1 -3.1 -3.5Z`,
            open: true,
          }
        : {
            gaze: [0, 1.3] as const,
            eyeHeight: 1.7,
            mouth: `M${x - 1.7} ${y + 1}h3.4`,
            open: false,
          };
    case "reading":
    case "computer":
      return {
        gaze: [0, 1.2] as const,
        eyeHeight: activity === "reading" ? 1.8 : 1.5,
        mouth: `M${x - 1.6} ${y + 0.9}q1.6 .3 3.2 0`,
        open: false,
      };
    case "thinking":
      return {
        gaze: [1, -1.3] as const,
        eyeHeight: 1.7,
        mouth: `M${x - 1.4} ${y + 1}q1.2 -.9 2.8 -.7`,
        open: false,
      };
    case "waiting":
      return {
        gaze: [0, -1] as const,
        eyeHeight: 2.8,
        mouth: `M${x - 2} ${y + 0.4}q2 1.7 4 0`,
        open: false,
      };
    case "error":
      return {
        gaze: [0, 1] as const,
        eyeHeight: 1.7,
        mouth: `M${x - 2} ${y + 1.8}q2 -2.1 4 0`,
        open: false,
      };
    default:
      return { gaze: [0, 0] as const, eyeHeight: 2.1, mouth: art.mouth, open: art.openMouth };
  }
}

export function taskiloBotArtwork(
  color: string,
  type: TaskiloBotType,
  activity?: LogoAvatarActivity,
  replying = false,
) {
  const fill = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : TASKILO_BOT_GREEN;
  const echo = parseEchoType(type);
  const playful = echo?.personality === "playful";
  const curious = echo?.personality === "curious";
  const art: TaskiloBotArt = echo
    ? {
        body: ECHO_BODY,
        eyes: [16, 23, 32, curious ? 21.5 : 23],
        mouthCenter: [24, 31],
        mouth: playful
          ? "M20 30Q24 31 28 30C28 36 20 36 20 30Z"
          : curious
            ? "M21 32Q24 34 27 30"
            : "M20 31Q24 36 28 31",
        openMouth: playful,
      }
    : ART[type as ClassicTaskiloType];
  const { body, fold, facePlate, eyes, mouthCenter } = art;
  const { gaze, eyeHeight, mouth, open } = taskiloFace(art, activity, replying);
  const paint = logoAvatarPaint(fill);
  const paper = lightTokens.background;
  const faceInk =
    echo?.style === "3d" && contrastRatio(fill, paper) >= 2.5
      ? paper
      : facePlate || contrastRatio(fill, botEyeColor) >= 3
        ? botEyeColor
        : paper;
  const [leftX, leftY, rightX, rightY] = eyes;
  const [x, y] = gaze;
  return {
    body,
    flatFill: echo?.style === "flat" ? fill : undefined,
    rounded: echo?.style === "3d",
    accessory: echo ? echoAccessories[echo.accessory] : undefined,
    bodyStops: echo
      ? [
          {
            offset: 0,
            color: paint.base.replace(/[0-9a-f]{2}/gi, (channel) =>
              Math.round(Number.parseInt(channel, 16) * 0.58 + 255 * 0.42)
                .toString(16)
                .padStart(2, "0"),
            ),
          },
          { offset: 0.25, color: paint.light },
          { offset: 0.48, color: paint.base },
          { offset: 0.82, color: paint.shadow },
          { offset: 1, color: paint.flank },
        ]
      : [
          { offset: 0, color: paint.light },
          { offset: 0.55, color: paint.base },
          { offset: 1, color: paint.shadow },
        ],
    bodyEdge: paint.flank,
    fold,
    outlineInk: botEyeColor,
    facePlate,
    paper,
    faceInk,
    eyes: [
      [leftX + x, leftY + y],
      [rightX + x, rightY + y],
    ] as const,
    eyeHeight: echo ? eyeHeight * (curious ? 1.85 : 1.65) : eyeHeight,
    mouth,
    mouthPivotY: mouthCenter[1],
    open,
  };
}

export function taskiloBotAvatarSvg(
  color: string,
  type: TaskiloBotType,
  activity?: LogoAvatarActivity,
): string {
  const {
    body,
    flatFill,
    rounded,
    accessory,
    bodyStops,
    bodyEdge,
    fold,
    outlineInk,
    facePlate,
    paper,
    faceInk,
    eyes,
    eyeHeight,
    mouth,
    open,
  } = taskiloBotArtwork(color, type, activity);
  const eye = (x: number, y: number) =>
    eyeHeight === 2.1
      ? `<circle cx="${x}" cy="${y}" r="2.1" fill="${faceInk}"/>`
      : `<ellipse cx="${x}" cy="${y}" rx="2.1" ry="${eyeHeight}" fill="${faceInk}"/>`;
  const units = TASKILO_BOT_VIEWBOX_SIZE;
  const { x1, y1, x2, y2 } = TASKILO_BOT_LIGHTING;
  const stops = bodyStops
    .map(({ offset, color }) => `<stop offset="${offset}" stop-color="${color}"/>`)
    .join("");
  const gradient = rounded
    ? `<radialGradient id="taskilo-body" cx="35%" cy="24%" r="80%">${stops}</radialGradient>`
    : `<linearGradient id="taskilo-body" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`;
  const surface = flatFill ?? "url(#taskilo-body)";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 ${units} ${units}">
    ${flatFill ? "" : `<defs>${gradient}</defs>`}
    ${accessory ? "" : `<path d="${body}" fill="${bodyEdge}" transform="${TASKILO_BOT_EDGE_TRANSFORM}"/>`}
    <path d="${body}" fill="${surface}" stroke="${outlineInk}" stroke-opacity=".18" stroke-width=".65" stroke-linejoin="round"/>
    ${accessory?.shell ? `<path d="${accessory.shell}" fill="${surface}" stroke="${outlineInk}" stroke-opacity=".18" stroke-width=".65"/>` : ""}
    ${fold ? `<path d="${fold}" fill="${outlineInk}" opacity=".24"/>` : ""}
    ${facePlate ? `<path d="${facePlate}" fill="${paper}"/>` : ""}
    <g>
      ${eyes.map(([x, y]) => eye(x, y)).join("\n      ")}
    </g>
    ${accessory?.solid ? `<path d="${accessory.solid}" fill="${faceInk}"/>` : ""}
    ${accessory?.detail ? `<path d="${accessory.detail}" fill="none" stroke="${faceInk}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
    <path d="${mouth}" ${open ? `fill="${faceInk}"` : `fill="none" stroke="${faceInk}" stroke-width="1.9" stroke-linecap="round"`}/>
  </svg>`;
}

export function taskiloBotAvatarSource(
  color: string,
  type: TaskiloBotType,
  activity?: LogoAvatarActivity,
): string {
  return `data:image/svg+xml,${encodeURIComponent(taskiloBotAvatarSvg(color, type, activity))}`;
}
