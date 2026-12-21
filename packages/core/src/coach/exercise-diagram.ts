import type { CoachDiagram } from "@rakazo/contracts";

/** Render only known geometry. The model cannot supply markup, styles or URLs. */
export function coachDiagramLines(diagram: CoachDiagram) {
  return [diagram.start, diagram.end].map((pose, i) => {
    const shift = i * 104;
    const line = (...parts: (keyof typeof pose)[]) =>
      parts.map((part) => [pose[part][0] + shift, pose[part][1]].join(",")).join(" ");
    return {
      cx: pose.head[0] + shift,
      cy: pose.head[1],
      body: line("head", "neck", "hip", "knee", "foot"),
      arm: line("neck", "elbow", "hand"),
    };
  });
}

// Original schematics for common bodyweight movements.
const standing: Pick<CoachDiagram["start"], "head" | "neck" | "hip" | "knee" | "foot"> = {
  head: [50, 10],
  neck: [50, 20],
  hip: [50, 54],
  knee: [50, 74],
  foot: [50, 94],
};
const plank: CoachDiagram["start"] = {
  head: [85, 41],
  neck: [76, 48],
  hip: [45, 57],
  knee: [25, 63],
  foot: [6, 69],
  elbow: [76, 60],
  hand: [76, 74],
};
export const coachExerciseDrawings: Record<string, CoachDiagram> & { squat: CoachDiagram } = {
  squat: {
    start: { ...standing, elbow: [51, 37], hand: [52, 52] },
    end: {
      head: [55, 34],
      neck: [50, 44],
      hip: [31, 72],
      knee: [55, 72],
      foot: [50, 94],
      elbow: [66, 44],
      hand: [81, 44],
    },
  },
  "push-up": {
    start: plank,
    end: {
      head: [90, 59],
      neck: [80, 63],
      hip: [48, 65],
      knee: [27, 67],
      foot: [8, 69],
      elbow: [67, 60],
      hand: [76, 74],
    },
  },
  lunge: {
    start: { ...standing, elbow: [40, 37], hand: [50, 50] },
    end: {
      head: [48, 22],
      neck: [48, 31],
      hip: [48, 65],
      knee: [72, 67],
      foot: [72, 92],
      elbow: [38, 48],
      hand: [48, 61],
    },
  },
};
