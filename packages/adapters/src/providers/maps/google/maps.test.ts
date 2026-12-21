import { CoachMapLookup } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import { googleMapLookup } from "./maps.js";

const origin = { latitude: 10, longitude: 20 };
it("requests only nearby matches and preserves provider credits", async () => {
  const api = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({
      places: [
        {
          id: "fixture",
          location: origin,
          displayName: { text: "Test park" },
          attributions: [{ provider: "Source", providerUri: "https://example.org/" }],
        },
      ],
    }),
  );
  const result = await googleMapLookup({ origin, request: { intent: "park" } }, "example", api);
  expect(result.places[0]).toMatchObject({
    point: origin,
    name: "Test park",
    credits: [{ name: "Source", link: "https://example.org/" }],
  });
  expect(JSON.parse(String(api.mock.calls[0]?.[1]?.body))).toMatchObject({
    includedTypes: ["park"],
    locationRestriction: { circle: { center: origin } },
  });
});
it("returns the measured round trip and pedestrian warnings, keeping longitude and latitude in order", async () => {
  const route = (distanceMeters: number) =>
    Response.json({
      routes: [
        {
          distanceMeters,
          warnings: ["Test warning"],
          polyline: {
            geoJsonLinestring: {
              coordinates: [
                [20, 10],
                [20.01, 10.01],
                [20, 10],
              ],
            },
          },
        },
      ],
    });
  const api = vi.fn().mockResolvedValueOnce(route(7200)).mockResolvedValueOnce(route(5050));
  const result = await googleMapLookup(
    { origin, request: { intent: "run", kilometers: 5 } },
    "example",
    api,
  );
  expect(result.route).toMatchObject({ meters: 5050, warnings: ["Test warning"] });
  expect(result.route?.points[0]).toEqual(origin);
  expect(JSON.parse(api.mock.calls[0]?.[1].body)).toMatchObject({
    origin: { location: { latLng: origin } },
    destination: { location: { latLng: origin } },
    travelMode: "WALK",
  });
  expect(api).toHaveBeenCalledTimes(2);
});
it("handles a manual starting point without requiring GPS", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ results: [{ location: origin }] }))
    .mockResolvedValueOnce(Response.json({ results: [{ formattedAddress: "Example Place" }] }));
  const result = await googleMapLookup(
    { origin: "Example Place", request: { intent: "position" } },
    "example",
    api,
  );
  expect(result).toMatchObject({ origin, address: "Example Place" });
});
it("keeps upstream failures and credentials out of map results", async () => {
  const api = vi.fn().mockResolvedValue(new Response("private-error", { status: 403 }));
  const result = await googleMapLookup(
    { origin, request: { intent: "position" } },
    "server-secret",
    api,
  );
  expect(result.status).toBe("unavailable");
  expect(JSON.stringify(result)).not.toMatch(/private-error|server-secret/);
  expect(api.mock.calls[0]?.[0]).not.toContain("server-secret");
});
it("rejects coordinates outside the globe before lookup", () => {
  expect(
    CoachMapLookup.safeParse({
      origin: { latitude: -91, longitude: 20 },
      request: { intent: "gym" },
    }).success,
  ).toBe(false);
});
