import { useLingui } from "@lingui/react/macro";
import type { CoachCoordinates, CoachMapRequest, CoachMapResult } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useSave } from "../../../../lib/query/query";
import CoachRoutePreview from "../running/coach-route-preview";

type Answer = { origin?: CoachCoordinates; result: CoachMapResult };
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
  const position = answer?.origin
    ? [answer.origin.latitude.toFixed(5), answer.origin.longitude.toFixed(5)].join(", ")
    : "";

  const inputId = useId();
  const canLocate =
    typeof window !== "undefined" && !window.rakazoDesktop && Boolean(navigator.geolocation);
  const [manual, setManual] = useState(!canLocate);
  const [address, setAddress] = useState("");
  const lookup = useSave({
    save: async (_: undefined, rpc) => {
      const origin = manual
        ? address.trim()
        : await new Promise<CoachCoordinates>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(
              ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
              () => reject(new Error(t`Location unavailable. Enter a starting point instead.`)),
              { timeout: 15000, maximumAge: 0 },
            );
          });
      const result = await rpc.coach.location({ botId, origin, request });
      return { result, origin: typeof origin === "string" ? result.origin : origin };
    },
    stale: [],
    onSaved: (value) => {
      setAnswer(value);
      setAddress("");
    },
  });
  return (
    <div className="grid w-full max-w-sm gap-3 rounded-xl border border-border bg-card p-4 text-body-sm">
      <h3 className="font-medium">{heading}</h3>
      {answer && result ? (
        <>
          {result.address || position ? <p>{result.address ?? position}</p> : null}
          {message ? <p role="status">{message}</p> : null}
          {route ? (
            <>
              <p className="font-medium">{t`${distance} km round trip`}</p>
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
          {result.places.map((p) => (
            <div key={p.link}>
              <a
                className="font-medium underline"
                href={p.link}
                target="_blank"
                rel="noopener noreferrer"
              >
                {p.name}
              </a>
              <p className="text-muted-foreground">{p.address}</p>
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
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAnswer(undefined);
              lookup.reset();
            }}
          >{t`Clear location`}</Button>
        </>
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
              lookup.run(undefined);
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
