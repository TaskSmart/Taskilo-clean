import type { CoachCoordinates } from "@rakazo/contracts";

export function turnaround(origin: CoachCoordinates, meters: number, bearing: number) {
  const radians = Math.PI / 180;
  const lat = origin.latitude * radians;
  const arc = meters / 6371000;
  const latitude = Math.asin(
    Math.sin(lat) * Math.cos(arc) + Math.cos(lat) * Math.sin(arc) * Math.cos(bearing),
  );
  const delta = Math.atan2(
    Math.sin(bearing) * Math.sin(arc) * Math.cos(lat),
    Math.cos(arc) - Math.sin(lat) * Math.sin(latitude),
  );
  return {
    latitude: latitude / radians,
    longitude: ((origin.longitude + delta / radians + 540) % 360) - 180,
  };
}
