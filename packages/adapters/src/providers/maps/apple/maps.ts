import type { CoachMapLookup, CoachMapPlace, CoachMapResult } from "@rakazo/contracts";
import { CoachCoordinates, CoachMapResult as Result } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import * as z from "zod";
import { turnaround } from "../../../coach/route-geometry.js";
import { createMapsClient } from "./client.js";

const platform = "ios" as const;
const attribution = "Apple Maps";
const place = z.object({
  id: z.string().min(1).max(512).optional(),
  name: z.string().optional(),
  coordinate: CoachCoordinates,
  formattedAddressLines: z.array(z.string()).optional(),
});
const places = z.object({ results: z.array(z.unknown()) });
const index = z.number().int().nonnegative();
const directions = z.object({
  routes: z
    .array(
      z.object({
        distanceMeters: z.number().positive(),
        durationSeconds: z.number().nonnegative().optional(),
        stepIndexes: z.array(index),
      }),
    )
    .default([]),
  stepPaths: z.array(z.array(CoachCoordinates)).default([]),
  steps: z
    .array(
      z.object({
        instructions: z.string().optional(),
        stepPathIndex: index.optional(),
      }),
    )
    .default([]),
});
const nearby = { gym: "gym", park: "park", restaurant: "restaurant", trail: "hiking trail" };

type Route = NonNullable<CoachMapResult["route"]>;

function pair(point: CoachCoordinates) {
  return `${point.latitude},${point.longitude}`;
}

function maps(params: Record<string, string>, path = "") {
  return `https://maps.apple.com/${path}?${new URLSearchParams(params)}`;
}

function mapPlace(value: z.infer<typeof place>): CoachMapPlace {
  const address = value.formattedAddressLines?.join(", ") ?? "";
  return {
    id: value.id,
    name: value.name ?? (address || pair(value.coordinate)),
    address,
    point: value.coordinate,
    link: maps({
      ll: pair(value.coordinate),
      q: value.name ?? (address || pair(value.coordinate)),
    }),
    credits: [],
  };
}

function joinPaths(paths: CoachCoordinates[][]) {
  const points: CoachCoordinates[] = [];
  for (const path of paths) {
    const previous = points.at(-1);
    const first = path[0];
    if (
      previous &&
      first &&
      previous.latitude === first.latitude &&
      previous.longitude === first.longitude
    ) {
      points.push(...path.slice(1));
    } else {
      points.push(...path);
    }
  }
  return points;
}

function mapRoute(value: unknown): Route | undefined {
  const data = directions.parse(value);
  const route = data.routes[0];
  if (!route) return;
  const steps = route.stepIndexes.map((i) => data.steps[i]);
  const paths = steps.flatMap((step) => {
    const path = step?.stepPathIndex === undefined ? undefined : data.stepPaths[step.stepPathIndex];
    return path ? [path] : [];
  });
  const points = joinPaths(paths);
  if (points.length < 2) return;
  return {
    points,
    meters: route.distanceMeters,
    seconds: route.durationSeconds,
    steps: steps.flatMap((step) => step?.instructions || []),
    warnings: [],
  };
}

let cachedClient:
  | { configuration: string; fetcher: typeof fetch; get: ReturnType<typeof createMapsClient> }
  | undefined;

export async function appleMapLookup(
  { origin: source, request, selectedPlaceId }: CoachMapLookup,
  configuration: string,
  fetcher: typeof fetch = fetch,
): Promise<CoachMapResult> {
  const fallback = { platform, attribution, places: [] };
  try {
    if (cachedClient?.configuration !== configuration || cachedClient.fetcher !== fetcher) {
      cachedClient = { configuration, fetcher, get: createMapsClient(configuration, fetcher) };
    }
    const { get } = cachedClient;
    const signal = deadlineSignal(12000);
    const { intent } = request;
    async function search(q: string, center?: CoachCoordinates) {
      const params: Record<string, string> = { q };
      if (center) params.searchLocation = pair(center);
      return places
        .parse(await get("search", params, signal))
        .results.flatMap((entry) => {
          const match = place.safeParse(entry);
          return match.success ? [mapPlace(match.data)] : [];
        })
        .slice(0, 5);
    }
    async function walk(from: CoachCoordinates, to: CoachCoordinates) {
      return mapRoute(
        await get(
          "directions",
          {
            origin: pair(from),
            destination: pair(to),
            transportType: "Walking",
          },
          signal,
        ),
      );
    }

    let origin: CoachCoordinates | undefined;
    if (typeof source === "string") {
      const matches = await search(source);
      if (intent === "directions" && matches.length > 1)
        return { ...fallback, status: "choose_origin", places: matches };
      origin = matches[0]?.point;
    } else {
      origin = source;
    }
    if (!origin) return { ...fallback, status: "empty" };
    const base = { ...fallback, origin, link: maps({ ll: pair(origin) }) };
    if (intent === "position") {
      const value = places.parse(await get("reverseGeocode", { loc: pair(origin) }, signal));
      const address = place.pick({ formattedAddressLines: true }).safeParse(value.results[0]);
      const formatted = address.success
        ? address.data.formattedAddressLines?.join(", ")
        : undefined;
      return { ...base, status: formatted ? "ready" : "empty", address: formatted };
    }
    if (intent === "directions") {
      const matches = selectedPlaceId
        ? [
            mapPlace(
              place.parse(await get(`place/${encodeURIComponent(selectedPlaceId)}`, {}, signal)),
            ),
          ]
        : request.query && !request.placeNumber
          ? await search(request.query, origin)
          : [];
      const [destination] = matches;
      if (!destination) return { ...base, status: "empty" };
      if (matches.length > 1) return { ...base, status: "choose_destination", places: matches };
      const route = await walk(origin, destination.point);
      return Result.parse({
        ...base,
        status: route ? "ready" : "empty",
        places: [destination],
        route,
        link: maps({ saddr: pair(origin), daddr: pair(destination.point), dirflg: "w" }),
      });
    }
    if (intent === "walk" || intent === "run") {
      const target = (request.kilometers ?? (intent === "walk" ? 2 : 5)) * 1000;
      let span = target * 0.4;
      let best: CoachMapResult | undefined;
      for (const bearing of [0, Math.PI / 2]) {
        const via = turnaround(origin, span, bearing);
        const [out, back] = await Promise.all([walk(origin, via), walk(via, origin)]);
        if (!out || !back) continue;
        const meters = out.meters + back.meters;
        const error = Math.abs(meters - target);
        if (!best?.route || error < Math.abs(best.route.meters - target)) {
          best = {
            ...base,
            status: "ready",
            route: { meters, points: joinPaths([out.points, back.points]), warnings: [] },
            link: maps(
              {
                source: pair(origin),
                destination: pair(origin),
                waypoint: pair(via),
                mode: "walking",
              },
              "directions",
            ),
          };
        }
        if (error <= 0.1 * target) break;
        span = Math.min(target / 2, (span * target) / meters);
      }
      return best ?? { ...base, status: "empty" };
    }
    const q =
      intent === "search" ? request.query : intent === "route_steps" ? undefined : nearby[intent];
    const matches = q ? await search(q, origin) : [];
    return { ...base, status: matches.length ? "ready" : "empty", places: matches };
  } catch {
    // Provider credentials, URLs and response bodies can contain private data.
    return { ...fallback, status: "unavailable" };
  }
}
