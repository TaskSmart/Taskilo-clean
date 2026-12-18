import { describe, expect, it } from "vitest";
import type { CatalogProduct, FoodCatalog } from "./food-catalog.js";
import { searchFoodCatalog } from "./food-catalog.js";
import { assertFoodCatalogConformance } from "./food-catalog.test-support.js";

const now = new Date("2026-12-12T12:00:00Z");
const signal = new AbortController().signal;
const product = (patch: Partial<CatalogProduct>): CatalogProduct => ({
  reference: "fixture-1",
  name: "Fixture oat drink",
  portion: "250 ml",
  barcode: "4006381333931",
  kcal: 120,
  protein: null,
  carbs: 16,
  fat: 3,
  updatedAt: "2026-06-01T00:00:00Z",
  ...patch,
});

function fixtureCatalog(products: CatalogProduct[], barcodeLookup = true) {
  const asked: string[] = [];
  const catalog: FoodCatalog = {
    describe: () => ({
      id: "fixture",
      label: "Fixture catalog",
      attribution: "Values from a fixture catalog",
      licenseUrl: "https://license.example.test",
      barcodeLookup,
    }),
    lookupBarcode: async (barcode) => {
      asked.push(`barcode:${barcode}`);
      return products.filter((item) => item.barcode === barcode);
    },
    search: async (query) => {
      asked.push(`name:${query}`);
      return products.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
    },
  };
  return { catalog, asked };
}

describe("searchFoodCatalog", () => {
  it("passes the shared conformance check", async () => {
    await assertFoodCatalogConformance(fixtureCatalog([product({})]).catalog, {
      missingBarcode: "0000000000000",
      missingName: "nothing by this name",
    });
  });

  it("looks a pasted code up as a barcode and keeps a missing value unknown", async () => {
    const { catalog, asked } = fixtureCatalog([product({})]);
    const { drafts } = await searchFoodCatalog(catalog, " 4 006381-333931 ", { now, signal });
    expect(asked).toEqual(["barcode:4006381333931"]);
    expect(drafts).toEqual([
      {
        food: {
          kind: "food",
          name: "Fixture oat drink",
          portion: "250 ml",
          barcode: "4006381333931",
          kcal: 120,
          protein: null,
          carbs: 16,
          fat: 3,
        },
        reference: "fixture-1",
        stale: false,
      },
    ]);
  });

  it("returns every product sharing a code so the owner chooses, and flags old entries", async () => {
    const { catalog } = fixtureCatalog([
      product({}),
      product({ reference: "fixture-2", name: "Fixture oat drink light", updatedAt: "2024-01-01" }),
    ]);
    const { drafts } = await searchFoodCatalog(catalog, "4006381333931", { now, signal });
    expect(drafts.map(({ reference, stale }) => [reference, stale])).toEqual([
      ["fixture-1", false],
      ["fixture-2", true],
    ]);
  });

  it("returns nothing for a missing product or a code the catalog cannot look up", async () => {
    expect(
      (await searchFoodCatalog(fixtureCatalog([]).catalog, "4006381333931", { now, signal }))
        .drafts,
    ).toEqual([]);
    const byName = fixtureCatalog([product({})], false);
    expect(
      (await searchFoodCatalog(byName.catalog, "4006381333931", { now, signal })).drafts,
    ).toEqual([]);
    expect(byName.asked).toEqual([]);
  });

  it("drops a nameless product and turns an impossible value into unknown", async () => {
    const { catalog } = fixtureCatalog([
      product({ name: "  " }),
      product({ reference: "fixture-3", kcal: -5, fat: Number.NaN }),
    ]);
    const { drafts } = await searchFoodCatalog(catalog, "oat", { now, signal });
    expect(drafts.map(({ reference, food }) => [reference, food.kcal, food.fat])).toEqual([
      ["fixture-3", null, null],
    ]);
  });
});
