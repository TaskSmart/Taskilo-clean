import { useLingui } from "@lingui/react/macro";
import type { CoachCoordinates, CoachMapRequest, CoachMapResult } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { lazy, Suspense, useState } from "react";
import { ActivityIndicator, Linking, View } from "react-native";
import { useSave } from "../../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { streetMapEnabled } from "./map-enabled";

const StreetMap = lazy(() => import("./street-map"));
function open(url: string) {
  void bestEffort("open map", Linking.openURL(url));
}

type Answer = { origin: CoachCoordinates; result: CoachMapResult };
export function CoachMapCard({ botId, request }: { botId: string; request: CoachMapRequest }) {
  const { t } = useLingui();
  const [answer, setAnswer] = useState<Answer>();
  const result = answer?.result;
  const title = {
    position: t`Your location`,
    gym: t`Gyms nearby`,
    park: t`Parks nearby`,
    restaurant: t`Restaurants nearby`,
    trail: t`Hiking areas nearby`,
    walk: t`Walking route`,
    run: t`Running route`,
  }[request.intent];
  const target = request.kilometers;
  const heading = target ? t`${title} (${target} km)` : title;
  const consent = t`Share your position once with Taskilo and its map provider. It stays out of chat history.`;
  const route = result?.route;
  const distance = route
    ? (route.meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })
    : "";
  const warning = t`Walking directions are in beta and may lack sidewalks or pedestrian paths.`;
  const message =
    result?.status === "unconfigured"
      ? t`Map service isn’t configured.`
      : result?.status === "unavailable"
        ? t`Map service unavailable. Try again later.`
        : result?.status === "empty"
          ? t`No results here.`
          : undefined;
  const position = answer
    ? [answer.origin.latitude.toFixed(5), answer.origin.longitude.toFixed(5)].join(", ")
    : "";

  const [width, setWidth] = useState(0);
  const lookup = useSave({
    save: async (_: undefined, send) => {
      const location = await import("expo-location");
      if (!(await location.requestForegroundPermissionsAsync()).granted)
        throw new Error(t`Allow location in Settings to use the map.`);
      if (!(await location.hasServicesEnabledAsync()))
        throw new Error(t`Turn on location services to use the map.`);
      const { coords } = await location.getCurrentPositionAsync({
        accuracy: location.Accuracy.High,
      });
      const origin = { latitude: coords.latitude, longitude: coords.longitude };
      return { origin, result: await send("coach/location", { botId, request, origin }) };
    },
    onSaved: (value) => setAnswer(value),
  });
  return (
    <SettingsGroup>
      <SettingsRow title={heading} detail={answer ? (result?.address ?? position) : consent} />
      {lookup.error ? (
        <SettingsRow title={t`Couldn’t get location`} detail={lookup.error.message} />
      ) : null}
      {answer && result ? (
        <>
          {streetMapEnabled() ? (
            <View style={{ height: 240 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
              {width > 0 ? (
                <Suspense fallback={<ActivityIndicator />}>
                  <StreetMap origin={answer.origin} result={result} width={width} height={240} />
                </Suspense>
              ) : null}
            </View>
          ) : null}
          {message ? <SettingsRow title={message} /> : null}
          {route ? (
            <SettingsRow
              title={t`${distance} km round trip`}
              detail={[warning, ...route.warnings].join(" ")}
            />
          ) : null}
          {result.places.map((p) => (
            <SettingsRow
              key={p.link}
              title={p.name}
              detail={[p.address, ...p.credits.map((c) => c.name)].filter(Boolean).join("\n")}
              chevron="right"
              onPress={() => open(p.link)}
            />
          ))}
          {result.link ? (
            <SettingsRow
              title={t`Open in Maps`}
              detail={result.attribution}
              chevron="right"
              onPress={() => open(result.link ?? "")}
            />
          ) : null}
          <SettingsRow title={t`Clear location`} onPress={() => setAnswer(undefined)} />
        </>
      ) : (
        <SettingsRow
          title={lookup.pending ? t`Finding location…` : t`Use location once`}
          onPress={lookup.pending ? undefined : () => lookup.run(undefined)}
        />
      )}
    </SettingsGroup>
  );
}
