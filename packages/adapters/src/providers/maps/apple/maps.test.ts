import { generateKeyPairSync } from "node:crypto";
import { expect, it, vi } from "vitest";
import { appleMapLookup } from "./maps.js";

const configuration = JSON.stringify({
  teamId: "EXAMPLETEA",
  keyId: "EXAMPLEKEY",
  privateKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString(),
});
const origin = { latitude: 37.7955, longitude: -122.3937 };
const turn = { latitude: 37.795, longitude: -122.395 };
const destination = { latitude: 37.7936, longitude: -122.3965 };
const place = { id: "EXAMPLE-PLACE", name: "Example market", coordinate: destination };

it("walks to a selected place using the selected route's step order", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
    const url = new URL(input.toString());
    expect(url.origin).toBe("https://maps-api.apple.com");
    if (url.pathname === "/v1/token") {
      const bearer = new Headers(options?.headers).get("Authorization");
      const claims = JSON.parse(Buffer.from(bearer?.split(".")[1] ?? "", "base64url").toString());
      expect(claims).toMatchObject({ scope: "server_api", iss: "EXAMPLETEA" });
      return Response.json({ accessToken: "example-token", expiresInSeconds: 1800 });
    }
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer example-token");
    if (url.pathname === "/v1/place/EXAMPLE-PLACE") return Response.json(place);
    expect(url.pathname).toBe("/v1/directions");
    expect(url.searchParams.get("origin")).toBe("37.7955,-122.3937");
    expect(url.searchParams.get("destination")).toBe("37.7936,-122.3965");
    expect(url.searchParams.get("transportType")).toBe("Walking");
    return Response.json({
      routes: [{ stepIndexes: [2, 0], distanceMeters: 300, durationSeconds: 240 }],
      steps: [
        { stepPathIndex: 0, instructions: "Continue to the destination." },
        { stepPathIndex: 1, instructions: "Alternate route." },
        { stepPathIndex: 2, instructions: "Head southwest." },
      ],
      stepPaths: [
        [turn, destination],
        [origin, destination],
        [origin, turn],
      ],
    });
  });

  const map = await appleMapLookup(
    {
      origin,
      request: { intent: "directions" },
      selectedPlaceId: place.id,
    },
    configuration,
    fetcher,
  );
  expect(map).toMatchObject({
    platform: "ios",
    status: "ready",
    route: {
      points: [origin, turn, destination],
      meters: 300,
      seconds: 240,
      steps: ["Head southwest.", "Continue to the destination."],
    },
    places: [{ id: place.id, name: place.name }],
  });
});

it("looks up ambiguous nearby destinations without requesting a route", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ accessToken: "example-token", expiresInSeconds: 1800 }))
    .mockResolvedValueOnce(
      Response.json({
        results: [place, { id: "EXAMPLE-OTHER", name: "Other market", coordinate: turn }],
      }),
    );
  const map = await appleMapLookup(
    {
      origin,
      request: { intent: "directions", query: "market" },
    },
    configuration,
    fetcher,
  );
  expect(map).toMatchObject({
    status: "choose_destination",
    places: [{ id: place.id }, { id: "EXAMPLE-OTHER" }],
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
