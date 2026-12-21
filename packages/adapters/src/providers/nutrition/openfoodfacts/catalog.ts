import { CoachCatalogItem } from "@rakazo/contracts";
import * as z from "zod";

const source = { label: "Open Food Facts", site: "https://world.openfoodfacts.org" };
const product = z.object({
  code: z.string(),
  product_name: z.string(),
  nutriments: z.record(z.string(), z.unknown()).optional(),
});
const response = z.union([
  z.object({ product: z.unknown().nonoptional() }).transform((x) => [x.product]),
  z.object({ hits: z.array(z.unknown()) }).transform((x) => x.hits),
]);
export const foodDirectory = {
  source,
  request(query: string) {
    const fields = "code,product_name,nutriments";
    const url = /^\d{8,14}$/.test(query)
      ? `${source.site}/api/v2/product/${query}.json?fields=${fields}`
      : `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=8&fields=${fields}`;
    return new Request(url, { headers: { "User-Agent": "Taskilo/1.0 (https://taskilo.ai)" } });
  },
  parse(data: unknown) {
    return response
      .parse(data)
      .slice(0, 10)
      .flatMap((raw) => {
        const p = product.safeParse(raw).data;
        if (!p) return [];
        const value = (key: string) => {
          const n = p.nutriments?.[key + "_100g"];
          return typeof n === "number" && n >= 0 && n <= 100000 ? n : null;
        };
        const item = CoachCatalogItem.safeParse({
          url: `${source.site}/product/${p.code}`,
          entry: {
            kind: "food",
            barcode: p.code,
            name: p.product_name.trim().slice(0, 120),
            portion: "100 g",
            kcal: value("energy-kcal"),
            protein: value("proteins"),
            fat: value("fat"),
            carbs: value("carbohydrates"),
          },
        });
        return item.success ? [item.data] : [];
      });
  },
};
