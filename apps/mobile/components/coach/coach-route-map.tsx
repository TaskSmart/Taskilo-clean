import type { CoachRoutePoint } from "@rakazo/contracts";
import { normalizeCoachLongitude } from "@rakazo/core";
import { AppleMaps, GoogleMaps } from "expo-maps";
import { Platform } from "react-native";

export default function CoachRouteMap({
  segments,
  color,
}: {
  segments: CoachRoutePoint[][];
  color: string;
}) {
  const start = segments[0]?.[0];
  if (!start) return null;
  const points = segments.flat();
  const latitudes = points.map(({ latitude }) => latitude);
  const longitudes = points.map(({ longitude }) =>
    normalizeCoachLongitude(longitude - start.longitude),
  );
  const north = Math.max(...latitudes);
  const south = Math.min(...latitudes);
  const east = Math.max(...longitudes);
  const west = Math.min(...longitudes);
  const padding = 2 * Math.max(north - south, east - west);
  const props = {
    style: { height: 230 },
    cameraPosition: {
      coordinates: {
        latitude: (north + south) / 2,
        longitude: normalizeCoachLongitude(start.longitude + (east + west) / 2),
      },
      zoom: Math.max(1, Math.min(19, Math.log2(360 / (padding || 0.0005)))),
    },
    uiSettings: { myLocationButtonEnabled: false },
    polylines: segments.map((segment) => ({
      coordinates: segment.map(({ latitude, longitude }) => ({ latitude, longitude })),
      color,
      width: 4,
    })),
  };
  return Platform.OS === "ios" ? <AppleMaps.View {...props} /> : <GoogleMaps.View {...props} />;
}
