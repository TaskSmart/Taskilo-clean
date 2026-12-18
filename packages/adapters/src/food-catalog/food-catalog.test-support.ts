import { expect } from "vitest";
import type { FoodCatalog } from "./food-catalog.js";

/**
 * Offline conformance every food catalog provider passes with its network replaced by a fixture:
 * it names its source and license, and a lookup it cannot answer is an empty list, not an error.
 */
export async function assertFoodCatalogConformance(
  catalog: FoodCatalog,
  { missingBarcode, missingName }: { missingBarcode: string; missingName: string },
) {
  const source = catalog.describe();
  expect(source.id).toMatch(/^[a-z0-9-]+$/);
  expect(source.label.trim()).not.toBe("");
  expect(source.attribution.trim()).not.toBe("");
  expect(source.licenseUrl).toMatch(/^https:\/\//);
  const signal = new AbortController().signal;
  expect(await catalog.search(missingName, signal)).toEqual([]);
  if (source.barcodeLookup) expect(await catalog.lookupBarcode(missingBarcode, signal)).toEqual([]);
}
