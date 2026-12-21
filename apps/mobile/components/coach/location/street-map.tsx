import { useLingui } from "@lingui/react/macro";
import type {
  CoachCoordinates,
  CoachMapPlace,
  CoachMapResult,
  CoachRoutePoint,
} from "@rakazo/contracts";
import { coachRouteSegments } from "@rakazo/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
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
const ios = Platform.OS === "ios";

function appleRegion(center: CoachCoordinates, zoom: number, width: number, height: number) {
  const longitudeDelta = 360 / 2 ** zoom;
  const cos = Math.max(0.01, Math.cos((center.latitude * Math.PI) / 180));
  return {
    ...center,
    longitudeDelta,
    latitudeDelta: Math.min(180, (longitudeDelta * height * cos) / Math.max(1, width)),
  };
}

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
        ios,
      ),
    [track, pin, result, props.width, props.height],
  );
  const zoom = useRef(bounds?.zoom ?? 15);
  const viewport = useRef<CoachCoordinates | undefined>(undefined);
  function move(center: CoachCoordinates, level: number) {
    zoom.current = Math.min(20, Math.max(1, level));
    if (ios) {
      ref.current?.animateToRegion(
        appleRegion(center, zoom.current, props.width, props.height),
        280,
      );
      return;
    }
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
        provider={ios ? undefined : PROVIDER_GOOGLE}
        ref={ref}
        initialRegion={
          ios ? appleRegion(bounds.coordinates, bounds.zoom, props.width, props.height) : undefined
        }
        initialCamera={
          ios
            ? undefined
            : {
                center: bounds.coordinates,
                zoom: bounds.zoom,
                heading: 0,
                pitch: 0,
                altitude: 0,
              }
        }
        showsMyLocationButton={false}
        toolbarEnabled={false}
        zoomControlEnabled={false}
        onMapReady={() => setReady(true)}
        onPanDrag={() => setMode("manual")}
        onRegionChangeComplete={(region, details) => {
          if (ios) {
            viewport.current = { latitude: region.latitude, longitude: region.longitude };
            if (region.longitudeDelta > 0) zoom.current = Math.log2(360 / region.longitudeDelta);
          }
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
          if (ios) {
            setMode("manual");
            move(viewport.current ?? bounds.coordinates, zoom.current + step);
            return;
          }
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
