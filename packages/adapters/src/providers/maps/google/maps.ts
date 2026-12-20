import type { CoachMapLookup, CoachMapResult } from "@rakazo/contracts";
import { CoachCoordinates, CoachMapResult as Result } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import * as z from "zod";

const attribution = "Google Maps";
const address = z.object({
  results: z.array(z.object({ formattedAddress: z.string() })).default([]),
});
const nearby = z.object({
  places: z
    .array(
      z.object({
        displayName: z.object({ text: z.string() }),
        location: CoachCoordinates,
        formattedAddress: z.string().optional(),
        id: z.string(),
        attributions: z
          .array(z.object({ provider: z.string().optional(), providerUri: z.string().optional() }))
          .optional(),
      }),
    )
    .default([]),
});
const directions = z.object({
  routes: z
    .array(
      z.object({
        distanceMeters: z.number().positive(),
        warnings: z.array(z.string()).optional(),
        polyline: z.object({
          geoJsonLinestring: z.object({
            coordinates: z.array(z.tuple([z.number(), z.number()])).min(2),
          }),
        }),
      }),
    )
    .default([]),
});
function pair(p: CoachCoordinates) {
  return `${p.latitude},${p.longitude}`;
}
function maps(path: string, params: Record<string, string>) {
  return `https://www.google.com/maps/${path}?${new URLSearchParams({ api: "1", ...params })}`;
}

function turnaround(origin: CoachCoordinates, meters: number, bearing: number) {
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

export async function googleMapLookup(
  { origin: source, request }: CoachMapLookup,
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<CoachMapResult> {
  const fallback = {
    attribution,
    places: [],
    link: maps("search/", { query: typeof source === "string" ? source : pair(source) }),
  };
  const signal = deadlineSignal(12000);
  async function query(endpoint: string, mask: string, body?: object) {
    const response = await fetcher(endpoint, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal,
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": mask,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error("Map service unavailable");
    return response.json();
  }
  async function lookup(): Promise<CoachMapResult> {
    const { intent } = request;
    const origin =
      typeof source === "string"
        ? z
            .object({ results: z.array(z.object({ location: CoachCoordinates })).default([]) })
            .parse(
              await query(
                `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(source)}`,
                "results.location",
              ),
            ).results[0]?.location
        : source;
    if (!origin) return { ...fallback, status: "empty" };
    const base = {
      attribution,
      places: [],
      origin,
      link: maps("search/", { query: pair(origin) }),
    };

    if (intent === "position") {
      const result = address.parse(
        await query(
          `https://geocode.googleapis.com/v4/geocode/location/${pair(origin)}`,
          "results.formattedAddress",
        ),
      );
      const value = result.results[0]?.formattedAddress;
      return { ...base, status: value ? "ready" : "empty", address: value };
    }
    if (intent === "walk" || intent === "run") {
      const target = (request.kilometers ?? (intent === "walk" ? 2 : 5)) * 1000;
      let span = target * 0.4;
      let best: CoachMapResult | undefined;
      const start = { location: { latLng: origin } };
      for (const bearing of [0, Math.PI / 2]) {
        const via = turnaround(origin, span, bearing);
        const data = directions.parse(
          await query(
            "https://routes.googleapis.com/directions/v2:computeRoutes",
            "routes.distanceMeters,routes.polyline.geoJsonLinestring,routes.warnings",
            {
              origin: start,
              destination: start,
              intermediates: [{ location: { latLng: via } }],
              travelMode: "WALK",
              polylineEncoding: "GEO_JSON_LINESTRING",
            },
          ),
        );
        const route = data.routes[0];
        if (!route) continue;
        const meters = route.distanceMeters;
        const error = Math.abs(meters - target);
        if (!best?.route || error < Math.abs(best.route.meters - target)) {
          best = {
            ...base,
            status: "ready",
            route: {
              meters,
              warnings: route.warnings ?? [],
              points: route.polyline.geoJsonLinestring.coordinates.map(([longitude, latitude]) => ({
                latitude,
                longitude,
              })),
            },
            link: maps("dir/", {
              origin: pair(origin),
              destination: pair(origin),
              waypoints: pair(via),
              travelmode: "walking",
            }),
          };
        }
        if (error <= 0.1 * target) break;
        span = Math.min(target / 2, (span * target) / meters);
      }
      return best ?? { ...base, status: "empty" };
    }
    const { places } = nearby.parse(
      await query(
        "https://places.googleapis.com/v1/places:searchNearby",
        "places.id,places.displayName,places.location,places.formattedAddress,places.attributions",
        {
          includedTypes: [intent === "trail" ? "hiking_area" : intent],
          maxResultCount: 5,
          rankPreference: "DISTANCE",
          locationRestriction: {
            circle: { center: origin, radius: intent === "trail" ? 10000 : 3000 },
          },
        },
      ),
    );
    return {
      ...base,
      status: places.length ? "ready" : "empty",
      places: places.map((p) => ({
        name: p.displayName.text,
        address: p.formattedAddress ?? "",
        point: p.location,
        link: maps("search/", { query: pair(p.location), query_place_id: p.id }),
        credits: (p.attributions ?? []).map((a) => ({
          name: a.provider ?? a.providerUri ?? "",
          link: a.providerUri?.startsWith("https://") ? a.providerUri : undefined,
        })),
      })),
    };
  }
  try {
    return Result.parse(await lookup());
  } catch {
    // Neither the reverse lookup URL nor a provider error body belongs in application logs.
    return { ...fallback, status: "unavailable" };
  }
}
