import type { CoachMapLookup, CoachMapResult } from "@rakazo/contracts";

export async function lookupCoachMap(
  input: CoachMapLookup,
  platform?: "ios",
): Promise<CoachMapResult> {
  if (platform === "ios") {
    const credentials = process.env.RAKAZO_MAPS_IOS_CREDENTIALS?.trim();
    if (!credentials)
      return { platform: "ios", status: "unconfigured", attribution: "", places: [] };
    const { appleMapLookup } = await import("../providers/maps/apple/maps.js");
    return appleMapLookup(input, credentials);
  }
  const key = process.env.RAKAZO_MAPS_SERVER_KEY?.trim();
  if (!key) return { status: "unconfigured", attribution: "", places: [] };
  const { googleMapLookup } = await import("../providers/maps/google/maps.js");
  return googleMapLookup(input, key);
}
