import { useLingui } from "@lingui/react/macro";
import type {
  CoachCoordinates,
  CoachMapPlace,
  CoachMapResult,
  CoachRoutePoint,
} from "@rakazo/contracts";
import { coachRouteSegments } from "@rakazo/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { routeCamera } from "../../../lib/coach/run-metrics";
import { useMobileTokens } from "../../../lib/native/native";
import { MapTools } from "../running/map-tools";

type Props = { width: number; height: number } & (
  | { points: readonly CoachRoutePoint[]; live: boolean }
  | {
      origin: CoachCoordinates;
      result: CoachMapResult;
      originTitle?: string;
      onPlacePress?: (place: CoachMapPlace) => void;
    }
);
export default function StreetMap(props: Props) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const ref = useRef<MapView>(null);
  const [mode, setMode] = useState<"fit" | "follow" | "manual">("fit");
  const [ready, setReady] = useState(false);
  const track = "points" in props ? props.points : undefined;
  const result = "result" in props ? props.result : undefined;
  const pin = "origin" in props ? props.origin : track?.at(-1);
  const live = "live" in props && props.live;
  const lines = useMemo(
    () => (track ? coachRouteSegments(track) : result?.route ? [result.route.points] : []),
    [track, result],
  );
  const bounds = useMemo(
    () =>
      routeCamera(
        track ?? [
          ...(pin ? [pin] : []),
          ...(result?.route?.points ?? []),
          ...(result?.places.map((p) => p.point) ?? []),
        ],
        result ? Math.max(1, props.width - 32) : props.width,
        result ? Math.max(1, props.height - 40) : props.height,
        false,
      ),
    [track, pin, result, props.width, props.height],
  );
  const zoom = useRef(bounds?.zoom ?? 15);
  function move(center: CoachCoordinates, level: number) {
    zoom.current = Math.min(20, Math.max(1, level));
    ref.current?.animateCamera(
      { center: { latitude: center.latitude, longitude: center.longitude }, zoom: zoom.current },
      { duration: 280 },
    );
  }
  useEffect(() => {
    if (!ready) return;
    if (mode === "fit" && bounds) move(bounds.coordinates, bounds.zoom);
    if (mode === "follow" && pin) move(pin, zoom.current);
  }, [mode, pin, bounds, ready]);
  if (!bounds || !pin) return null;
  return (
    <View style={{ flex: 1 }}>
      <MapView
        style={{ flex: 1 }}
        provider={PROVIDER_GOOGLE}
        ref={ref}
        initialCamera={{
          center: bounds.coordinates,
          zoom: bounds.zoom,
          heading: 0,
          pitch: 0,
          altitude: 0,
        }}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        zoomControlEnabled={false}
        onMapReady={() => setReady(true)}
        onPanDrag={() => setMode("manual")}
        onRegionChangeComplete={(_, details) => {
          if (details?.isGesture) setMode("manual");
        }}
      >
        <Marker
          coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
          pinColor={result?.route && result.places.length ? tokens.brand : undefined}
          title={
            "origin" in props
              ? (props.originTitle ?? t`Your position`)
              : live
                ? t`Your position`
                : t`End`
          }
        />
        {result?.places.map((place) => (
          <Marker
            key={place.link}
            title={place.name}
            description={place.address}
            coordinate={place.point}
            onPress={
              "origin" in props && props.onPlacePress
                ? () => props.onPlacePress?.(place)
                : undefined
            }
          />
        ))}
        {lines.map((line) =>
          line.length > 1 ? (
            <Polyline
              key={`${line[0]?.latitude}-${line[0]?.longitude}-${line[0] && "timestamp" in line[0] ? line[0].timestamp : 0}`}
              coordinates={line.map(({ latitude, longitude }) => ({ latitude, longitude }))}
              strokeWidth={5}
              strokeColor={tokens.brand}
            />
          ) : null,
        )}
      </MapView>
      <MapTools
        zoom={async (step) => {
          const camera = await ref.current?.getCamera();
          if (camera) {
            setMode("manual");
            move(camera.center, (camera.zoom ?? zoom.current) + step);
          }
        }}
        fit={() => {
          setMode("fit");
          move(bounds.coordinates, bounds.zoom);
        }}
        following={mode === "follow"}
        follow={live ? () => setMode("follow") : undefined}
      />
    </View>
  );
}
