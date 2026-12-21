import { expect, it } from "vitest";
import { foodDirectory } from "./catalog.js";

it("keeps a leading barcode zero and separates unknown nutrients from zero", () => {
  const product = {
    code: "0123456789012",
    product_name: "Beans",
    nutriments: { "energy-kcal_100g": 102, fat_100g: 0, proteins_100g: 6 },
  };
  const rows = foodDirectory.parse({ hits: [{ code: "invalid" }, product] });
  expect(rows).toEqual(foodDirectory.parse({ product }));
  expect(rows[0]?.entry).toMatchObject({
    barcode: product.code,
    portion: "100 g",
    kcal: 102,
    fat: 0,
    protein: 6,
    carbs: null,
  });
});
it("encodes search terms without adding parameters", () => {
  const url = new URL(foodDirectory.request("rice & beans").url);
  expect(url.searchParams.get("q")).toEqual("rice & beans");
  expect(foodDirectory.request("0123456789012").url).toContain("/product/0123456789012.json");
});
