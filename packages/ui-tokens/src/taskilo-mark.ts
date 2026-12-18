// Both the full mark and the edge-to-edge welcome face use the same eyes.
export const taskiloBubblePath =
  "M5 46C5 19 20 10 48 10C78 10 95 17 95 47C95 74 81 84 53 84C40 84 36 86 23 95C20 97 17 96 18.5 91C21 81 20 79 15 75C7 68 5 59 5 46Z";

function eye(x: number, y: number, openness: number) {
  "worklet";
  const radius = 6.4 * openness;
  const stem = 13 * openness;
  return `M${x} ${y - stem / 2}a6.4 ${radius} 0 0 1 12.8 0v${stem}a6.4 ${radius} 0 0 1-12.8 0Z`;
}

export function taskiloEyesPath(left = 1, right = 1, glance = 0) {
  "worklet";
  return eye(31 + glance, 47.5, left) + eye(55 + glance, 47.5, right);
}

export function taskiloMarkPath() {
  return taskiloBubblePath + taskiloEyesPath();
}

// The eyes are centered at (49.4, 47.5) in the original 100-unit drawing.
export const launchEyesViewBox = "29.4 27.5 40 40";
export const launchEyeColor = { light: "white", dark: "black" } as const;
