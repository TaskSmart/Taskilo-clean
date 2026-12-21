import { useLingui } from "@lingui/react/macro";
import { useCoachMapFollowup } from "@rakazo/chat-ui/coach-map-session";
import type {
  CoachCoordinates,
  CoachMapPlace,
  CoachMapRequest,
  CoachMapResult,
} from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { typeScale } from "@rakazo/ui-tokens";
import { lazy, Suspense, useState } from "react";
import { ActivityIndicator, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { useThemedStyles } from "../../../lib/native/native";
import { useSave } from "../../../lib/query/query";
import { SettingsGroup, SettingsInputRow, SettingsRow } from "../../settings/settings-group";
import { androidStreetMapEnabled } from "./map-enabled";

const StreetMap = lazy(() => import("./street-map"));
function open(url: string) {
  void bestEffort("open map", Linking.openURL(url));
}

type Answer = { origin?: CoachCoordinates; originTitle?: string; result?: CoachMapResult };
type Lookup = { origin?: string | CoachCoordinates; originTitle?: string; place?: CoachMapPlace };
export function CoachMapCard({ botId, request }: { botId: string; request: CoachMapRequest }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const followup = useCoachMapFollowup(request);
  const stepsOnly = request.intent === "route_steps";
  const [savedAnswer, setAnswer] = useState<Answer>({});
  const answer: Answer = stepsOnly
    ? { result: followup.lastRoute, origin: followup.lastRoute?.origin }
    : savedAnswer;
  const [manual, setManual] = useState(Boolean(request.startingPoint));
  const [startingPoint, setStartingPoint] = useState(request.startingPoint ?? "");
  const [showSteps, setShowSteps] = useState(stepsOnly);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(0);
  const result = answer.result;
  const route = result?.route;
  const title = {
    position: t`Your location`,
    gym: t`Gyms nearby`,
    park: t`Parks nearby`,
    restaurant: t`Restaurants nearby`,
    trail: t`Hiking areas nearby`,
    walk: t`Walking route`,
    run: t`Running route`,
    search: request.query ?? t`Places nearby`,
    directions: followup.selected?.name ?? request.query ?? t`Walking directions`,
    route_steps: t`Walking steps`,
  }[request.intent];
  const destination = route ? result?.places[0] : undefined;
  const heading =
    destination?.name ?? (request.kilometers ? t`${title} (${request.kilometers} km)` : title);
  const consent = t`Share your position once with Taskilo and its map provider. It stays out of chat history.`;
  const warning = t`Walking directions are in beta and may lack sidewalks or pedestrian paths.`;
  const message =
    result?.status === "unconfigured"
      ? t`Map service isn’t configured.`
      : result?.status === "unavailable"
        ? t`Map service unavailable. Try again later.`
        : result?.status === "choose_origin"
          ? t`Which starting point?`
          : result?.status === "choose_destination"
            ? t`Which location?`
            : result?.status === "empty"
              ? t`No results here.`
              : undefined;
  const position =
    answer.origin && request.intent === "position"
      ? [answer.origin.latitude.toFixed(5), answer.origin.longitude.toFixed(5)].join(", ")
      : undefined;

  const lookup = useSave({
    save: async ({ origin: start, originTitle, place }: Lookup = {}, send) => {
      let origin = start;
      if (!origin) {
        const location = await import("expo-location");
        if (!(await location.requestForegroundPermissionsAsync()).granted)
          throw new Error(t`Allow location in Settings to use the map.`);
        if (!(await location.hasServicesEnabledAsync()))
          throw new Error(t`Turn on location services to use the map.`);
        const { coords } = await location.getCurrentPositionAsync({
          accuracy: location.Accuracy.High,
        });
        origin = { latitude: coords.latitude, longitude: coords.longitude };
      }
      const ios = Platform.OS === "ios";
      const response = await send(ios ? "coach/locationIos" : "coach/location", {
        botId,
        request: place ? { intent: "directions" } : request,
        origin,
        ...(place?.id ? { selectedPlaceId: place.id } : {}),
      });
      const result: CoachMapResult =
        ios && response.platform !== "ios"
          ? { platform: "ios", status: "unconfigured", attribution: "", places: [] }
          : response;
      return {
        result,
        origin: typeof origin === "string" ? result.origin : origin,
        originTitle: typeof origin === "string" ? origin : (originTitle ?? answer.originTitle),
      };
    },
    onSaved: (value, input) => {
      setAnswer(value);
      setShowSteps(false);
      followup.remember(value.result, Boolean(input?.place));
    },
  });

  const choosingOrigin = result?.status === "choose_origin";
  function selectPlace(place: CoachMapPlace) {
    if (choosingOrigin) {
      lookup.run({ origin: place.point, originTitle: place.name, place: followup.selected });
      return;
    }
    if (place.id && answer.origin) lookup.run({ place, origin: answer.origin });
  }

  const canSelect = !route && (choosingOrigin || Boolean(answer.origin));
  const distance = route
    ? (route.meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })
    : "";
  const minutes =
    route?.seconds === undefined ? undefined : Math.max(1, Math.round(route.seconds / 60));
  const routeLabel =
    destination && minutes !== undefined
      ? t`${minutes} min walk`
      : destination
        ? t`${distance} km`
        : t`${distance} km round trip`;
  const height = expanded ? 420 : 240;
  const missingPlace = !result && request.placeNumber && !followup.selected?.id;
  const showMap =
    (Platform.OS === "ios" || androidStreetMapEnabled()) &&
    answer.origin &&
    result &&
    (route ||
      result.places.length > 0 ||
      (request.intent === "position" && result.status === "ready"));
  return (
    <SettingsGroup
      footer={
        route ? (
          <Text style={styles.warning}>{[warning, ...route.warnings].join(" ")}</Text>
        ) : undefined
      }
    >
      <SettingsRow
        title={heading}
        detail={result ? destination?.address || result.address || position : undefined}
      />
      {lookup.error ? (
        <SettingsRow title={t`Couldn’t load the map`} detail={lookup.error.message} />
      ) : null}
      {result ? (
        <>
          {route ? (
            <SettingsRow
              title={routeLabel}
              value={destination && minutes !== undefined ? t`${distance} km` : undefined}
            />
          ) : null}
          {showMap ? (
            <>
              <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
                {width > 0 && answer.origin ? (
                  <Suspense fallback={<ActivityIndicator />}>
                    <StreetMap
                      origin={answer.origin}
                      result={result}
                      width={width}
                      height={height}
                      onPlacePress={canSelect && !lookup.pending ? selectPlace : undefined}
                      originTitle={answer.originTitle ?? (route ? t`Start` : undefined)}
                    />
                  </Suspense>
                ) : null}
              </View>
              <SettingsRow
                title={expanded ? t`Collapse map` : t`Expand map`}
                onPress={() => setExpanded(!expanded)}
              />
            </>
          ) : null}
          {message ? <Text style={styles.explanation}>{message}</Text> : null}
          {route?.steps?.length ? (
            <>
              <SettingsRow
                title={showSteps ? t`Hide steps` : t`Show steps`}
                onPress={() => setShowSteps(!showSteps)}
              />
              {showSteps ? (
                <View style={styles.steps}>
                  {route.steps.map((step, i) => (
                    <Text key={`${i}-${step}`} style={styles.body}>
                      {t`${i + 1}. ${step}`}
                    </Text>
                  ))}
                </View>
              ) : null}
            </>
          ) : stepsOnly ? (
            <SettingsRow title={t`No walking steps available.`} />
          ) : null}
          {result.places.map((p) => {
            const selectable = canSelect && p.id;
            const credits = p.credits.map((c) => c.name);
            if (p === destination && !credits.length) return null;
            return (
              <SettingsRow
                key={p.link}
                title={p === destination ? result.attribution : p.name}
                detail={[p === destination ? undefined : p.address, ...credits]
                  .filter(Boolean)
                  .join("\n")}
                accessibilityHint={
                  selectable
                    ? choosingOrigin
                      ? t`Use this starting point`
                      : t`Get walking directions to this place`
                    : undefined
                }
                chevron={p === destination ? undefined : "right"}
                onPress={
                  lookup.pending || p === destination
                    ? undefined
                    : selectable
                      ? () => selectPlace(p)
                      : () => open(p.link)
                }
              />
            );
          })}
          {lookup.pending ? <SettingsRow title={t`Finding route…`} /> : null}
          {result.link ? (
            <SettingsRow
              title={t`Open in Maps`}
              detail={result.attribution}
              chevron="right"
              onPress={() => open(result.link ?? "")}
            />
          ) : null}
          {!stepsOnly ? (
            <SettingsRow
              title={t`Clear location`}
              onPress={
                lookup.pending
                  ? undefined
                  : () => {
                      followup.forget();
                      setAnswer({});
                      setExpanded(false);
                    }
              }
            />
          ) : null}
        </>
      ) : stepsOnly || missingPlace ? (
        <SettingsRow
          title={
            stepsOnly
              ? t`Load a route first.`
              : t`Open the place results first or ask for a destination by name.`
          }
        />
      ) : (
        <>
          {manual ? (
            <SettingsInputRow
              accessibilityLabel={t`Starting point`}
              placeholder={t`Address or landmark and city`}
              value={startingPoint}
              maxLength={200}
              editable={!lookup.pending}
              onChangeText={setStartingPoint}
            />
          ) : (
            <Text style={styles.explanation}>{consent}</Text>
          )}
          {request.intent !== "position" ? (
            <SettingsRow
              title={manual ? t`Use device location` : t`Enter a starting point`}
              onPress={lookup.pending ? undefined : () => setManual(!manual)}
            />
          ) : null}
          <SettingsRow
            title={lookup.pending ? t`Loading map…` : manual ? t`Show map` : t`Use location once`}
            onPress={
              lookup.pending || (manual && startingPoint.trim().length < 2)
                ? undefined
                : () =>
                    lookup.run({
                      origin: manual ? startingPoint.trim() : undefined,
                      place: followup.selected,
                    })
            }
          />
        </>
      )}
    </SettingsGroup>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    body: { ...typeScale.body, color: tokens.foreground },
    explanation: { ...typeScale.body, color: tokens.foreground, padding: 16 },
    steps: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
    warning: { ...typeScale.body, color: tokens.mutedForeground, paddingHorizontal: 16 },
  });
}
