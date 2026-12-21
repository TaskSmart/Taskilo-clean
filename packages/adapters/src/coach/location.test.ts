import { afterEach, expect, it, vi } from "vitest";
import { lookupCoachMap } from "./location.js";

afterEach(() => vi.unstubAllEnvs());

it("keeps an iOS lookup on its own provider when its credentials are missing", async () => {
  vi.stubEnv("RAKAZO_MAPS_SERVER_KEY", "test-default-key");
  vi.stubEnv("RAKAZO_MAPS_IOS_CREDENTIALS", undefined);
  const request = {
    origin: { latitude: 10, longitude: 20 },
    request: { intent: "search", query: "coffee" },
  } as const;
  const fetcher = vi.fn().mockResolvedValue(Response.json({ places: [] }));
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await lookupCoachMap(request, "ios")).toMatchObject({
      platform: "ios",
      status: "unconfigured",
    });
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
