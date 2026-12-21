import type { RpcInput } from "@rakazo/contracts";
import type { CoachRecipe } from "./coach.js";

export type RecipeRequest = Omit<RpcInput<"coach/generateRecipe">, "botId">;
export const defaultRecipeRequest: RecipeRequest = {
  ingredients: "",
  meal: "any",
  diet: "any",
  highProtein: false,
  servings: 2,
  cuisine: "",
  notes: "",
};

export function mergeScannedIngredients(current: string, found: string[]) {
  const seen = new Set(current.split(/[,;\n]+/).map((name) => name.trim().toLowerCase()));
  const extra: string[] = [];
  for (const name of found) {
    const key = name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    extra.push(name.trim());
  }
  return [current, ...extra].filter(Boolean).join("\n");
}

type Dish = {
  name: string;
  cuisine: string;
  diet: "vegan" | "vegetarian" | "mixed";
  minutes: number;
  ingredients: [string, string][];
  instructions: string;
};
const dishes: Dish[] = [
  {
    name: "Chickpea and apricot tagine",
    cuisine: "Moroccan",
    diet: "vegan",
    minutes: 30,
    ingredients: [
      ["Cooked chickpeas", "400 g"],
      ["Carrots", "2, sliced"],
      ["Dried apricots", "6, halved"],
      ["Chopped tomatoes", "400 g"],
      ["Ras el hanout", "2 tsp"],
      ["Olive oil", "1 tbsp"],
    ],
    instructions:
      "Warm the oil and soften the carrots for 5 minutes. Stir in the spices, then the tomatoes, chickpeas and apricots. Cover and simmer for 20 minutes, adding water as needed until the carrots are tender.",
  },
  {
    name: "Misir wot",
    cuisine: "Ethiopian",
    diet: "vegan",
    minutes: 35,
    ingredients: [
      ["Red lentils", "160 g"],
      ["Onion", "1, diced"],
      ["Garlic", "2 cloves"],
      ["Berbere", "2 tsp"],
      ["Tomato paste", "1 tbsp"],
      ["Olive oil", "1 tbsp"],
    ],
    instructions:
      "Soften the onion in oil for 8 minutes. Add minced garlic, berbere and tomato paste and stir for 1 minute. Add rinsed lentils and 500 ml water. Simmer for 20 minutes, stirring and adding water until creamy.",
  },
  {
    name: "Lemon sardine couscous",
    cuisine: "Moroccan",
    diet: "mixed",
    minutes: 15,
    ingredients: [
      ["Instant couscous", "120 g"],
      ["Canned sardines", "180 g, drained"],
      ["Lemon", "1"],
      ["Parsley", "1 handful"],
      ["Cucumber", "1, diced"],
    ],
    instructions:
      "Prepare couscous with boiling water as directed on the packet. Fluff with a fork. Fold in diced cucumber, parsley, lemon zest and juice, then top with flaked sardines.",
  },
  {
    name: "Atkilt wot",
    cuisine: "Ethiopian",
    diet: "vegan",
    minutes: 35,
    ingredients: [
      ["Cabbage", "300 g, shredded"],
      ["Potatoes", "2, cubed"],
      ["Carrots", "2, sliced"],
      ["Onion", "1, sliced"],
      ["Turmeric", "1 tsp"],
      ["Olive oil", "1 tbsp"],
    ],
    instructions:
      "Soften the onion in oil with turmeric. Add potatoes, carrots and a splash of water. Cover for 12 minutes. Fold in cabbage and cook covered for another 15 minutes until tender.",
  },
  {
    name: "Ginger tofu rice bowls",
    cuisine: "Japanese",
    diet: "vegan",
    minutes: 20,
    ingredients: [
      ["Firm tofu", "400 g, cubed"],
      ["Cooked rice", "2 cups"],
      ["Broccoli", "200 g"],
      ["Ginger", "1 tbsp, grated"],
      ["Soy sauce", "2 tbsp"],
      ["Sesame oil", "2 tsp"],
    ],
    instructions:
      "Brown the tofu in oil in a large skillet. Add broccoli and a splash of water and steam covered for 5 minutes. Toss with ginger and soy sauce. Divide over hot rice.",
  },
  {
    name: "Spinach and paneer skillet",
    cuisine: "Indian",
    diet: "vegetarian",
    minutes: 20,
    ingredients: [
      ["Paneer", "200 g, cubed"],
      ["Spinach", "300 g"],
      ["Tomatoes", "2, diced"],
      ["Cumin", "1 tsp"],
      ["Olive oil", "1 tbsp"],
    ],
    instructions:
      "Toast cumin in oil, stir in tomatoes and cook until soft. Add spinach by the handful and wilt. Fold in paneer and simmer for 5 minutes until hot.",
  },
  {
    name: "Black bean tacos",
    cuisine: "Mexican",
    diet: "vegan",
    minutes: 15,
    ingredients: [
      ["Cooked black beans", "350 g"],
      ["Corn tortillas", "6"],
      ["Avocado", "1"],
      ["Lime", "1"],
      ["Cumin", "1 tsp"],
    ],
    instructions:
      "Heat the beans with cumin and a splash of water. Mash lightly. Warm the tortillas in a dry skillet. Spoon in beans and top with sliced avocado and lime juice.",
  },
  {
    name: "White bean and tuna salad",
    cuisine: "Italian",
    diet: "mixed",
    minutes: 10,
    ingredients: [
      ["Canned tuna", "200 g, drained"],
      ["Cooked cannellini beans", "250 g"],
      ["Cherry tomatoes", "150 g"],
      ["Olive oil", "1 tbsp"],
      ["Lemon", "1"],
    ],
    instructions:
      "Halve the tomatoes and toss with the drained beans. Whisk the lemon juice with oil. Fold the tuna and dressing into the salad.",
  },
  {
    name: "Berry yogurt oats",
    cuisine: "American",
    diet: "vegetarian",
    minutes: 5,
    ingredients: [
      ["Greek yogurt", "400 g"],
      ["Rolled oats", "80 g"],
      ["Blueberries", "150 g"],
      ["Chia seeds", "1 tbsp"],
    ],
    instructions:
      "Stir oats and chia into yogurt. Divide into two bowls and top with berries. For softer oats, cover and refrigerate overnight.",
  },
  {
    name: "Ful medames",
    cuisine: "Egyptian",
    diet: "vegan",
    minutes: 15,
    ingredients: [
      ["Cooked fava beans", "400 g"],
      ["Garlic", "1 clove"],
      ["Cumin", "1 tsp"],
      ["Lemon", "1"],
      ["Olive oil", "1 tbsp"],
    ],
    instructions:
      "Warm beans with a little water and cumin for 10 minutes. Mash some of the beans. Stir in crushed garlic and lemon juice and finish with olive oil.",
  },
  {
    name: "Lentil and cucumber bowls",
    cuisine: "Greek",
    diet: "vegetarian",
    minutes: 10,
    ingredients: [
      ["Cooked lentils", "350 g"],
      ["Cucumber", "1"],
      ["Feta", "100 g"],
      ["Dill", "2 tbsp"],
      ["Lemon", "1"],
    ],
    instructions:
      "Dice cucumber and chop dill. Toss both with lentils and lemon juice. Crumble feta over the bowls.",
  },
  {
    name: "Peanut lime noodles",
    cuisine: "Thai",
    diet: "vegan",
    minutes: 20,
    ingredients: [
      ["Rice noodles", "150 g"],
      ["Peanut butter", "3 tbsp"],
      ["Lime", "1"],
      ["Soy sauce", "1 tbsp"],
      ["Carrot", "1, grated"],
      ["Shelled edamame", "200 g"],
    ],
    instructions:
      "Cook noodles and edamame according to their packets and drain. Whisk peanut butter, lime juice, soy sauce and warm water into a sauce. Toss with noodles, beans and carrot.",
  },
];
export function browseCoachRecipes(query: string, diet: RecipeRequest["diet"] = "any") {
  const words = query.toLowerCase().trim().split(/\s+/);
  return dishes.filter((dish) => {
    if (
      (diet === "vegan" && dish.diet !== "vegan") ||
      (diet === "vegetarian" && dish.diet === "mixed")
    )
      return false;
    const text = [dish.name, dish.cuisine, ...dish.ingredients.map(([name]) => name)]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function coachLibraryRecipe(dish: Dish): CoachRecipe {
  return {
    kind: "recipe",
    name: dish.name,
    servings: 2,
    instructions: dish.instructions,
    items: dish.ingredients.map(([name, portion]) => ({
      name,
      portion,
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
    })),
  };
}
