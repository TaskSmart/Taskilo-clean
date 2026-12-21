import type { CoachRoutePoint } from "@rakazo/contracts";
import { coachRouteStepMeters, normalizeCoachLongitude } from "@rakazo/core";

export function runDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  if (minutes < 60) return `${minutes}:${remainder}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${remainder}`;
}

// The tracker filters GPS noise at rest. Don't leave a stale speed on screen.
export function currentRunKph(
  points: readonly CoachRoutePoint[],
  activeSince: number | null,
  now: number,
) {
  const end = points.at(-1);
  if (!end || !activeSince || end.timestamp <= activeSince) return 0;
  const windowMs = 15000;
  if (now - end.timestamp > windowMs) return 0;
  let from = end;
  let meters = 0;
  for (let i = points.length - 2; i >= 0 && !from.startsSegment; i--) {
    const previous = points[i];
    if (
      !previous ||
      previous.timestamp < activeSince ||
      end.timestamp - previous.timestamp > windowMs
    )
      break;
    meters += coachRouteStepMeters(previous, from);
    from = previous;
  }
  const elapsed = end.timestamp - from.timestamp;
  return elapsed > 0 ? (meters * 3600) / elapsed : 0;
}

export function routeCamera(
  points: readonly Pick<CoachRoutePoint, "latitude" | "longitude">[],
  width: number,
  height: number,
  ios: boolean,
) {
  const start = points[0];
  if (!start) return;
  let north = start.latitude;
  let south = north;
  let east = 0;
  let west = 0;
  for (const point of points) {
    const offset = normalizeCoachLongitude(point.longitude - start.longitude);
    north = Math.max(north, point.latitude);
    south = Math.min(south, point.latitude);
    east = Math.max(east, offset);
    west = Math.min(west, offset);
  }
  const latitude = (north + south) / 2;
  const longitude = normalizeCoachLongitude(start.longitude + (east + west) / 2);
  const cos = Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
  // Apple uses horizontal span. Android measures the world in 256 dp tiles.
  const span = Math.max(east - west, ((north - south) * width) / (height * cos));
  const zoom = Math.log2((360 / (1.5 * span)) * (ios ? 1 : width / 256));
  return { coordinates: { latitude, longitude }, zoom: Math.max(1, Math.min(16, zoom)) };
}
