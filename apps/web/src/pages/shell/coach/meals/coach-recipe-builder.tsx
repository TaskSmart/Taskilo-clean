import { useLingui } from "@lingui/react/macro";
import type { CoachRecipe, RecipeRequest } from "@rakazo/core";
import {
  browseCoachRecipes,
  coachLibraryRecipe,
  defaultRecipeRequest,
  ensureAiDataConsent,
  mergeScannedIngredients,
} from "@rakazo/core";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Switch,
} from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { promptDataConsent } from "../../../../lib/calls/voice-consent";
import { useSave } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachTextField } from "../coach-fields";
import { jpegForEstimate } from "../coach-meal-form";
import { CoachDirectory } from "./coach-directory";

function Choice<T extends string>({
  label,
  values,
  value,
  change,
}: {
  label: string;
  values: Record<T, string>;
  value: T;
  change: (v: T) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <OptionSelect
        id={id}
        value={value}
        options={(Object.keys(values) as T[]).map((key) => ({ value: key, label: values[key] }))}
        onValueChange={(key) => change(key as T)}
      />
    </Field>
  );
}

export function CoachRecipeBuilder({
  botId,
  onDraft,
  showIdeas,
}: {
  showIdeas: boolean;
  botId: string;
  onDraft: (recipe: CoachRecipe) => void;
}) {
  const photoId = useId();
  const proteinId = useId();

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
    save: async (input: File | "generate", rpc) => {
      const photo = input === "generate" ? undefined : await jpegForEstimate(input);
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => rpc.aiConsent.status({ botId, uses: ["model"] }),
        allow: (review) => rpc.aiConsent.allow({ ...review }),
        prompt: promptDataConsent,
      });
      return photo
        ? rpc.coach.scanIngredients({ botId, photo })
        : rpc.coach.generateRecipe({ botId, ...draft });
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

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          aria-expanded={mode === "build"}
          onClick={() => setMode(mode === "build" ? undefined : "build")}
        >{t`Create with Coach`}</Button>
        <Button
          variant="secondary"
          disabled={busy}
          aria-expanded={mode === "browse"}
          onClick={() => setMode(mode === "browse" ? undefined : "browse")}
        >{t`Browse recipes`}</Button>
      </div>
      {mode === "build" ? (
        <fieldset disabled={busy} className="min-w-0 rounded-xl border border-border p-4">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={photoId}>{t`Scan a fridge or ingredient photo`}</FieldLabel>
              <Input
                id={photoId}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) {
                    setFeedback("");
                    request.run(file);
                  }
                }}
              />
              {scanError ? (
                <Notice tone="error">{scanError}</Notice>
              ) : scanStatus ? (
                <p role="status" className="text-body-sm text-muted-foreground">
                  {scanStatus}
                </p>
              ) : null}
            </Field>
            <CoachTextField
              label={t`Ingredients`}
              multiline
              value={draft.ingredients}
              maxLength={2400}
              onChange={(ingredients) => patch({ ingredients })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice
                label={t`Meal`}
                values={meals}
                value={draft.meal}
                change={(meal) => patch({ meal })}
              />
              <Choice
                label={t`Diet`}
                values={diets}
                value={draft.diet}
                change={(diet) => patch({ diet })}
              />
              <CoachTextField
                label={t`Cuisine`}
                value={draft.cuisine}
                maxLength={80}
                onChange={(cuisine) => patch({ cuisine })}
              />
              <Choice
                label={t`Servings`}
                value={String(draft.servings)}
                values={Object.fromEntries(
                  Array.from({ length: 12 }, (_, i) => [String(i + 1), String(i + 1)]),
                )}
                change={(n) => patch({ servings: Number(n) })}
              />
            </div>
            <Field orientation="horizontal">
              <Switch
                id={proteinId}
                checked={draft.highProtein}
                onCheckedChange={(highProtein) => patch({ highProtein })}
              />
              <FieldLabel htmlFor={proteinId}>{t`High protein`}</FieldLabel>
            </Field>
            <CoachTextField
              label={t`Preferences or exclusions`}
              value={draft.notes}
              maxLength={600}
              onChange={(notes) => patch({ notes })}
            />
            {generating && request.error ? (
              <Notice tone="error">{errorText(request.error)}</Notice>
            ) : null}
            <Button
              disabled={busy || !draft.ingredients.trim()}
              onClick={() => request.run("generate")}
            >
              {busy && generating ? t`Creating recipe…` : t`Generate recipe`}
            </Button>
          </FieldGroup>
        </fieldset>
      ) : null}
      {mode === "browse" || (!mode && showIdeas) ? (
        <>
          {mode === "browse" ? (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <CoachTextField
                label={t`Dish, cuisine or ingredient`}
                type="search"
                value={query}
                onChange={setQuery}
              />
              <Choice label={t`Diet`} values={diets} value={filter} change={setFilter} />
            </div>
          ) : (
            <SectionHeading>{t`Recipe ideas`}</SectionHeading>
          )}
          {mode === "browse" && filter === "any" ? (
            <CoachDirectory
              key={query}
              botId={botId}
              kind="recipe"
              query={query}
              select={onDraft}
            />
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {dishes.map((dish) => (
              <button
                type="button"
                key={dish.name}
                className="rounded-xl border border-border p-3 text-start hover:bg-muted"
                onClick={() => onDraft(coachLibraryRecipe(dish))}
              >
                <span className="block font-medium">{dish.name}</span>
                <span className="text-body-sm text-muted-foreground">
                  <span>{dish.cuisine}</span>
                  <span className="ms-3 tabular-nums">{t`${dish.minutes} min`}</span>
                </span>
              </button>
            ))}
            {!dishes.length ? (
              <p className="text-body-sm text-muted-foreground">{t`No matches in the built-in collection.`}</p>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
