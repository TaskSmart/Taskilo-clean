import { CoachCatalogItem } from "@rakazo/contracts";
import * as z from "zod";

const source = { label: "TheMealDB", site: "https://www.themealdb.com" };
const response = z.object({ meals: z.array(z.record(z.string(), z.unknown())).nullable() });
export const recipeDirectory = {
  source,
  request(query: string, key: string) {
    return new Request(
      `${source.site}/api/json/v1/${encodeURIComponent(key)}/search.php?s=${encodeURIComponent(query)}`,
    );
  },
  parse(data: unknown) {
    return (response.parse(data).meals ?? [])
      .flatMap((row) => {
        const field = (key: string) => (typeof row[key] === "string" ? row[key].trim() : "");
        const id = field("idMeal");
        if (!/^\d+$/.test(id)) return [];
        const items = Array.from({ length: 20 }, (_, index) => ({
          name: field("strIngredient" + (index + 1)),
          portion: field("strMeasure" + (index + 1)),
          kcal: null,
          carbs: null,
          fat: null,
          protein: null,
        })).filter((item) => item.name);
        // One whole batch until the owner sets the yield. Never invent nutrient values.
        const result = CoachCatalogItem.safeParse({
          url: `${source.site}/meal/${id}`,
          entry: {
            kind: "recipe",
            name: field("strMeal"),
            servings: 1,
            items,
            instructions: field("strInstructions"),
          },
        });
        return result.success ? [result.data] : [];
      })
      .slice(0, 10);
  },
};
