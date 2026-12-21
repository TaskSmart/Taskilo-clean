import type { CoachCatalogItem } from "@rakazo/contracts";
import { ClientError, deadlineSignal } from "@rakazo/core";
import { readBoundedText } from "../integrations/connector-http.js";
import { foodDirectory } from "../providers/nutrition/openfoodfacts/catalog.js";
import { recipeDirectory } from "../providers/nutrition/themealdb/catalog.js";

export function coachCatalogs() {
  return {
    food: process.env.COACH_FOOD_CATALOG === "enabled" ? foodDirectory.source : null,
    recipe: process.env.COACH_RECIPE_CATALOG_KEY?.trim() ? recipeDirectory.source : null,
  };
}

export async function searchCoachCatalog(
  kind: "food" | "recipe",
  query: string,
  signal?: AbortSignal,
): Promise<CoachCatalogItem[]> {
  if (!coachCatalogs()[kind]) throw new ClientError("BAD_REQUEST", "This catalog is unavailable.");
  const directory = kind === "food" ? foodDirectory : recipeDirectory;
  try {
    const request = directory.request(query, process.env.COACH_RECIPE_CATALOG_KEY?.trim() ?? "");
    const response = await fetch(request, {
      redirect: "error",
      signal: deadlineSignal(10000, signal),
    });
    if (response.status === 404 && kind === "food" && /^\d{8,14}$/.test(query)) return [];
    if (!response.ok) throw new Error("Catalog request failed");
    const { text, truncated } = await readBoundedText(response, 1_500_000);
    if (truncated) throw new Error("Catalog result too large");
    return directory.parse(JSON.parse(text));
  } catch {
    if (signal?.aborted) throw signal.reason;
    // Provider errors can include credentials or the user's search.
    throw new ClientError("SERVICE_UNAVAILABLE", "Catalog unavailable. Try again later.");
  }
}
