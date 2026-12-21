import type { CoachMapLookup, CoachMapResult } from "@rakazo/contracts";

export async function lookupCoachMap(input: CoachMapLookup): Promise<CoachMapResult> {
  const key = process.env.RAKAZO_MAPS_SERVER_KEY?.trim();
  if (!key) return { status: "unconfigured", attribution: "", places: [] };
  const { googleMapLookup } = await import("../providers/maps/google/maps.js");
  return googleMapLookup(input, key);
}
