import { useLingui } from "@lingui/react/macro";
import { useCoachMapFollowup } from "@rakazo/chat-ui/coach-map-session";
import type {
  CoachCoordinates,
  CoachMapPlace,
  CoachMapRequest,
  CoachMapResult,
} from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useSave } from "../../../../lib/query/query";
import CoachRoutePreview from "../running/coach-route-preview";

type Answer = { origin?: CoachCoordinates; result: CoachMapResult };
type Lookup = { origin?: CoachCoordinates; place?: CoachMapPlace };
export function CoachMapCard({ botId, request }: { botId: string; request: CoachMapRequest }) {
  const { t } = useLingui();
  const followup = useCoachMapFollowup(request);
  const stepsOnly = request.intent === "route_steps";
  const [savedAnswer, setAnswer] = useState<Answer>();
  const answer =
    stepsOnly && followup.lastRoute
      ? { result: followup.lastRoute, origin: followup.lastRoute.origin }
      : savedAnswer;
  const [showSteps, setShowSteps] = useState(stepsOnly);
  const result = answer?.result;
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
  const target = request.kilometers;
  const destination = result?.route ? result.places[0] : undefined;
  const heading = destination?.name ?? (target ? t`${title} (${target} km)` : title);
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
        : result?.status === "choose_origin"
          ? t`Which starting point?`
          : result?.status === "choose_destination"
            ? t`Which location?`
            : result?.status === "empty"
              ? t`No results here.`
              : undefined;
  const position =
    answer?.origin && request.intent === "position"
      ? [answer.origin.latitude.toFixed(5), answer.origin.longitude.toFixed(5)].join(", ")
      : "";

  const inputId = useId();
  const canLocate =
    typeof window !== "undefined" && !window.rakazoDesktop && Boolean(navigator.geolocation);
  const [manual, setManual] = useState(!canLocate || Boolean(request.startingPoint));
  const [address, setAddress] = useState(request.startingPoint ?? "");
  const lookup = useSave({
    save: async ({ origin: start, place }: Lookup, rpc) => {
      const origin =
        start ??
        answer?.origin ??
        (manual
          ? address.trim()
          : await new Promise<CoachCoordinates>((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(
                ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
                () => reject(new Error(t`Location unavailable. Enter a starting point instead.`)),
                { timeout: 15000, maximumAge: 0 },
              );
            }));
      const result = await rpc.coach.location({
        botId,
        origin,
        request: place ? { intent: "directions" } : request,
        ...(place?.id ? { selectedPlaceId: place.id } : {}),
      });
      return { result, origin: typeof origin === "string" ? result.origin : origin };
    },
    stale: [],
    onSaved: (value, input) => {
      setAnswer(value);
      setShowSteps(false);
      followup.remember(value.result, Boolean(input.place));
    },
  });
  const minutes =
    route?.seconds === undefined ? undefined : Math.max(1, Math.round(route.seconds / 60));
  const routeDistance = destination ? t`${distance} km` : t`${distance} km round trip`;
  const choosingOrigin = result?.status === "choose_origin";
  const missingPlace = !result && request.placeNumber && !followup.selected?.id;
  return (
    <div className="grid w-full max-w-sm gap-3 rounded-xl border border-border bg-card p-4 text-body-sm">
      <h3 className="font-medium">{heading}</h3>
      {answer && result ? (
        <>
          {destination?.address || result.address || position ? (
            <p>{destination?.address || result.address || position}</p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}
          {route ? (
            <>
              <p className="flex flex-wrap gap-x-2 font-medium">
                {destination && minutes !== undefined ? (
                  <span>{t`${minutes} min walk`}</span>
                ) : null}
                <span
                  className={
                    destination && minutes !== undefined ? "text-muted-foreground" : undefined
                  }
                >
                  {routeDistance}
                </span>
              </p>
              <CoachRoutePreview
                points={route.points.map((p, i) => ({
                  ...p,
                  timestamp: i + 1,
                  startsSegment: i === 0,
                }))}
              />
              <p className="text-caption text-muted-foreground">
                {[warning, ...route.warnings].join(" ")}
              </p>
            </>
          ) : null}
          {route?.steps?.length ? (
            <details open={showSteps} onToggle={(e) => setShowSteps(e.currentTarget.open)}>
              <summary>{t`Walking steps`}</summary>
              <ol className="list-decimal space-y-1 pl-5">
                {route.steps.map((step, i) => (
                  <li key={`${i}-${step}`}>{step}</li>
                ))}
              </ol>
            </details>
          ) : stepsOnly ? (
            <p>{t`No walking steps available.`}</p>
          ) : null}
          {result.places.map((p) => (
            <div key={p.link}>
              {p === destination ? null : p.id && (choosingOrigin || answer.origin) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={lookup.pending}
                  aria-label={choosingOrigin ? t`Start at ${p.name}` : t`Directions to ${p.name}`}
                  onClick={() =>
                    lookup.run(
                      choosingOrigin ? { origin: p.point, place: followup.selected } : { place: p },
                    )
                  }
                >
                  {p.name}
                </Button>
              ) : (
                <a
                  className="font-medium underline"
                  href={p.link}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {p.name}
                </a>
              )}
              {p !== destination ? <p className="text-muted-foreground">{p.address}</p> : null}
              {p.credits.map((c) =>
                c.link ? (
                  <a
                    key={c.link}
                    className="text-caption underline"
                    href={c.link}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {c.name}
                  </a>
                ) : (
                  <span key={c.name}>{c.name}</span>
                ),
              )}
            </div>
          ))}
          {result.link ? (
            <a
              className="underline"
              href={result.link}
              target="_blank"
              rel="noopener noreferrer"
            >{t`Open in ${result.attribution}`}</a>
          ) : null}
          {!stepsOnly ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={lookup.pending}
              onClick={() => {
                followup.forget();
                setAnswer(undefined);
                lookup.reset();
              }}
            >{t`Clear location`}</Button>
          ) : null}
        </>
      ) : stepsOnly || missingPlace ? (
        <p>
          {stepsOnly
            ? t`Load a route first.`
            : t`Open the place results first or ask for a destination by name.`}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {manual
              ? t`Share a starting point with Taskilo and its map provider for this request only.`
              : consent}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookup.run({ place: followup.selected });
            }}
          >
            <FieldGroup>
              {manual ? (
                <Field>
                  <FieldLabel htmlFor={inputId}>{t`Starting point`}</FieldLabel>
                  <Input
                    autoComplete="off"
                    id={inputId}
                    value={address}
                    required
                    minLength={2}
                    maxLength={200}
                    disabled={lookup.pending}
                    placeholder={t`Address or landmark and city`}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </Field>
              ) : null}
              <Button
                type="submit"
                size="sm"
                disabled={lookup.pending || (manual && address.trim().length < 2)}
              >
                {lookup.pending
                  ? t`Finding location…`
                  : manual
                    ? t`Show map`
                    : t`Use location once`}
              </Button>
            </FieldGroup>
          </form>
          {lookup.error ? (
            <p role="alert" className="text-destructive">
              {lookup.error.message}
            </p>
          ) : null}
          {canLocate ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={lookup.pending}
              onClick={() => {
                lookup.reset();
                setAddress("");
                setManual(!manual);
              }}
            >
              {manual ? t`Use device location` : t`Enter a starting point`}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
