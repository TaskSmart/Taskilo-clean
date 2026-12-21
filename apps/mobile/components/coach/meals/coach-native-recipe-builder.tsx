import { useLingui } from "@lingui/react/macro";
import type { CoachRecipe, RecipeRequest } from "@rakazo/core";
import {
  browseCoachRecipes,
  coachLibraryRecipe,
  defaultRecipeRequest,
  ensureAiDataConsent,
  mergeScannedIngredients,
} from "@rakazo/core";
import { useState } from "react";
import { errorText } from "../../../lib/api/user-error";
import { useSave } from "../../../lib/query/query";
import { promptAiConsent } from "../../../lib/settings/ai-consent";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { CoachField } from "../coach-native-fields";
import { mealPhoto } from "../coach-native-meal";
import { CoachDirectory } from "./coach-native-directory";

export function NativeRecipeBuilder({
  botId,
  onDraft,
  showIdeas,
}: {
  showIdeas: boolean;
  botId: string;
  onDraft: (recipe: CoachRecipe) => void;
}) {
  const { t } = useLingui();
  const [mode, setMode] = useState<"build" | "browse">();
  const [draft, setDraft] = useState(defaultRecipeRequest);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RecipeRequest["diet"]>("any");
  const [feedback, setFeedback] = useState("");
  const dishes =
    mode === "browse" ? browseCoachRecipes(query, filter) : browseCoachRecipes("").slice(0, 2);
  const diets = { any: t`Any diet`, vegetarian: t`Vegetarian`, vegan: t`Vegan` };
  const meals = {
    any: t`Any meal`,
    breakfast: t`Breakfast`,
    lunch: t`Lunch`,
    dinner: t`Dinner`,
    snack: t`Snack`,
  };
  function patch(part: Partial<RecipeRequest>) {
    setDraft((old) => ({ ...old, ...part }));
  }
  const request = useSave({
    save: async (action: "camera" | "library" | "generate", send) => {
      const photo = action === "generate" ? undefined : await mealPhoto(action);
      if (photo === null) return null;
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => send("aiConsent/status", { botId, uses: ["model"] }),
        allow: (input) => send("aiConsent/allow", input),
        prompt: promptAiConsent,
      });
      return photo
        ? send("coach/scanIngredients", { botId, photo }, { timeoutMs: 50000 })
        : send("coach/generateRecipe", { botId, ...draft }, { timeoutMs: 50000 });
    },
    onSaved: (result) => {
      if (!result) return;
      if ("ingredients" in result) {
        const ingredients = mergeScannedIngredients(draft.ingredients, result.ingredients);
        if (!result.ingredients.length) {
          setFeedback(t`No ingredients recognized. Try another photo or type them below.`);
          return;
        }
        if (ingredients.length > 2400) {
          setFeedback(t`Shorten your list before scanning more ingredients.`);
          return;
        }
        patch({ ingredients });
        setFeedback(t`Check the ingredients and remove anything you don’t want to use.`);
      } else {
        onDraft({ kind: "recipe", ...result });
      }
    },
  });
  const busy = request.pending;
  const generating = request.input === "generate";
  const scanError = !generating && request.error ? errorText(request.error) : undefined;
  const scanStatus = busy && !generating ? t`Scanning photo…` : feedback;

  const dietPicker = (
    value: RecipeRequest["diet"],
    onChange: (v: RecipeRequest["diet"]) => void,
  ) => (
    <MenuPicker
      label={t`Diet`}
      choices={Object.entries(diets).map(([key, label]) => ({ key, label }))}
      value={value}
      onChange={(v) => onChange(v as RecipeRequest["diet"])}
      disabled={busy}
    />
  );
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          title={t`Create with Coach`}
          detail={mode ? undefined : t`Scan your fridge or type ingredients`}
          disabled={busy}
          chevron={mode === "build" ? "down" : "right"}
          accessibilityState={{ expanded: mode === "build" }}
          onPress={() => setMode(mode === "build" ? undefined : "build")}
        />
        <SettingsRow
          title={t`Browse recipes`}
          chevron={mode === "browse" ? "down" : "right"}
          disabled={busy}
          accessibilityState={{ expanded: mode === "browse" }}
          onPress={() => setMode(mode === "browse" ? undefined : "browse")}
        />
      </SettingsGroup>
      {mode === "build" ? (
        <>
          <SettingsGroup footer={scanError || scanStatus || undefined}>
            <SettingsRow
              title={t`Scan fridge or ingredients`}
              disabled={busy}
              onPress={() => request.run("camera")}
            />
            <SettingsRow
              title={t`Choose a photo`}
              disabled={busy}
              onPress={() => request.run("library")}
            />
          </SettingsGroup>
          <CoachField
            label={t`Ingredients`}
            multiline
            placeholder={t`Chickpeas, carrots, tomatoes…`}
            value={draft.ingredients}
            editable={!busy}
            maxLength={2400}
            onChangeText={(ingredients) => patch({ ingredients })}
          />
          <SettingsGroup>
            <MenuPicker
              label={t`Meal`}
              disabled={busy}
              value={draft.meal}
              choices={Object.entries(meals).map(([key, label]) => ({ key, label }))}
              onChange={(key) => patch({ meal: key as RecipeRequest["meal"] })}
            />
            {dietPicker(draft.diet, (diet) => patch({ diet }))}
            <SettingsSwitch
              label={t`High protein`}
              value={draft.highProtein}
              disabled={busy}
              onChange={(highProtein) => patch({ highProtein })}
            />
            <MenuPicker
              label={t`Servings`}
              value={String(draft.servings)}
              choices={Array.from({ length: 12 }, (_, i) => ({
                key: String(i + 1),
                label: String(i + 1),
              }))}
              disabled={busy}
              onChange={(key) => patch({ servings: Number(key) })}
            />
          </SettingsGroup>
          <CoachField
            label={t`Cuisine`}
            placeholder={t`Moroccan, Ethiopian or any other`}
            value={draft.cuisine}
            editable={!busy}
            maxLength={80}
            onChangeText={(cuisine) => patch({ cuisine })}
          />
          <CoachField
            label={t`Preferences or exclusions`}
            placeholder={t`No nuts, ready in 20 minutes…`}
            value={draft.notes}
            multiline
            editable={!busy}
            maxLength={600}
            onChangeText={(notes) => patch({ notes })}
          />
          <SettingsGroup
            footer={generating && request.error ? errorText(request.error) : undefined}
          >
            <SettingsRow
              title={busy && generating ? t`Creating recipe…` : t`Generate recipe`}
              disabled={busy || !draft.ingredients.trim()}
              onPress={() => request.run("generate")}
            />
          </SettingsGroup>
        </>
      ) : null}
      {mode === "browse" || (!mode && showIdeas) ? (
        <>
          {mode === "browse" ? (
            <>
              <CoachField
                label={t`Search recipes`}
                placeholder={t`Dish, cuisine or ingredient`}
                value={query}
                onChangeText={setQuery}
              />
              <SettingsGroup>{dietPicker(filter, setFilter)}</SettingsGroup>
            </>
          ) : null}
          {mode === "browse" && filter === "any" ? (
            <CoachDirectory
              key={query}
              botId={botId}
              kind="recipe"
              query={query}
              select={onDraft}
            />
          ) : null}
          <SettingsGroup label={mode ? undefined : t`Recipe ideas`}>
            {dishes.map((dish) => (
              <SettingsRow
                key={dish.name}
                title={dish.name}
                detail={dish.cuisine}
                value={t`${dish.minutes} min`}
                chevron="right"
                onPress={() => onDraft(coachLibraryRecipe(dish))}
              />
            ))}
            {!dishes.length ? (
              <SettingsRow
                title={t`No matches in the built-in collection`}
                onPress={() => {
                  setFilter("any");
                  setQuery("");
                }}
                detail={t`Clear filters`}
              />
            ) : null}
          </SettingsGroup>
        </>
      ) : null}
    </>
  );
}
