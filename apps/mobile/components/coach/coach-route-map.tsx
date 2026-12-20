import type { CoachRoutePoint } from "@rakazo/contracts";
import { coachRouteSegments } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { AppleMaps, GoogleMaps } from "expo-maps";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { routeCamera } from "../../lib/coach/run-metrics";
import { useMobileTokens } from "../../lib/native/native";
import { MapTools } from "./running/map-tools";

type Camera = NonNullable<ReturnType<typeof routeCamera>>;
const ios = Platform.OS === "ios";
function coordinates({ latitude, longitude }: CoachRoutePoint) {
  return { latitude, longitude };
}

export default memo(function CoachRouteMap({
  points,
  width,
  height,
  live,
}: {
  points: readonly CoachRoutePoint[];
  width: number;
  height: number;
  live: boolean;
}) {
  const tokens = useMobileTokens();
  const apple = useRef<AppleMaps.MapView>(null);
  const google = useRef<GoogleMaps.MapView>(null);
  const fit = useMemo(() => routeCamera(points, width, height, ios), [points, width, height]);
  const initial = useRef(fit);
  const camera = useRef(initial.current);
  const [mode, setMode] = useState<"fit" | "follow" | "manual">("fit");
  const last = points.at(-1);
  const lines = useMemo(
    () =>
      coachRouteSegments(points)
        .filter((s) => s.length > 1)
        .map((segment, index) => ({
          id: String(index),
          coordinates: segment.map(coordinates),
          color: tokens.brand,
          width: 5,
        })),
    [points, tokens.brand],
  );
  function move(next: Camera) {
    camera.current = next;
    const view = apple.current ?? google.current;
    if (view) void bestEffort("move Coach map", view.setCameraPosition(next));
  }
  useEffect(() => {
    if (mode === "fit" && fit) move(fit);
    else if (mode === "follow" && last)
      move({ coordinates: coordinates(last), zoom: camera.current?.zoom ?? 16 });
  }, [fit, last, mode]);
  if (!last || !fit) return null;
  const props = {
    style: { flex: 1 },
    cameraPosition: initial.current,
    onCameraMove: ({
      coordinates: center,
      zoom,
    }: {
      coordinates: { latitude?: number; longitude?: number };
      zoom: number;
    }) => {
      if (center.latitude !== undefined && center.longitude !== undefined && Number.isFinite(zoom))
        camera.current = {
          coordinates: { latitude: center.latitude, longitude: center.longitude },
          zoom,
        };
    },
    markers: [{ id: "end", coordinates: coordinates(last) }],
    polylines: lines,
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} onTouchStart={() => setMode("manual")}>
        {ios ? (
          <AppleMaps.View {...props} ref={apple} uiSettings={{ myLocationButtonEnabled: false }} />
        ) : (
          <GoogleMaps.View
            {...props}
            ref={google}
            uiSettings={{ myLocationButtonEnabled: false, zoomControlsEnabled: false }}
          />
        )}
      </View>
      <MapTools
        zoom={(step) => {
          const current = camera.current ?? fit;
          setMode("manual");
          move({ ...current, zoom: Math.min(20, Math.max(1, current.zoom + step)) });
        }}
        fit={() => {
          if (mode === "fit") move(fit);
          else setMode("fit");
        }}
        following={mode === "follow"}
        follow={live ? () => setMode("follow") : undefined}
      />
    </View>
  );
});
