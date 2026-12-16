import type { CoachRoutePoint } from "@rakazo/contracts";

const RAD = Math.PI / 180;
export function normalizeCoachLongitude(degrees: number) {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}

export function coachRouteStepMeters(from: CoachRoutePoint, to: CoachRoutePoint) {
  const dLat = (to.latitude - from.latitude) * RAD;
  const dLon = normalizeCoachLongitude(to.longitude - from.longitude) * RAD;
  const chord =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(from.latitude * RAD) * Math.cos(to.latitude * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(Math.min(1, chord)));
}

export function coachRouteKilometers(points: readonly CoachRoutePoint[]) {
  let meters = 0;
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    if (previous && !point.startsSegment) meters += coachRouteStepMeters(previous, point);
  }
  return Math.round(meters / 10) / 100;
}

export function coachRouteSegments(points: readonly CoachRoutePoint[]) {
  const segments: CoachRoutePoint[][] = [];
  for (const point of points) {
    const current = segments.at(-1);
    if (!current || point.startsSegment) segments.push([point]);
    else current.push(point);
  }
  return segments;
}

export function coachRouteDrawing(
  points: readonly CoachRoutePoint[],
  width: number,
  height: number,
) {
  const origin = points[0];
  if (!origin) return [];
  const latitudeScale = Math.max(0.01, Math.cos(origin.latitude * RAD));
  const projected = coachRouteSegments(points).map((segment) =>
    segment.map((point) => ({
      x: normalizeCoachLongitude(point.longitude - origin.longitude) * latitudeScale,
      y: origin.latitude - point.latitude,
    })),
  );
  const flat = projected.flat();
  const xs = flat.map(({ x }) => x);
  const ys = flat.map(({ y }) => y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const scale =
    left === right && top === bottom
      ? 1
      : Math.min((width - 24) / (right - left), (height - 24) / (bottom - top));
  return projected.map((segment) =>
    segment.map(({ x, y }) => ({
      x: width / 2 + (x - (left + right) / 2) * scale,
      y: height / 2 + (y - (top + bottom) / 2) * scale,
    })),
  );
}
