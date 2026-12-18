import { useLingui } from "@lingui/react/macro";
import type { RpcInput } from "@rakazo/contracts";
import { COACH_PHOTO_MAX_BASE64 } from "@rakazo/contracts";
import type { CoachMeal } from "@rakazo/core";
import {
  addCoachFood,
  editCoachMealItem,
  emptyCoachMealItem,
  ensureAiDataConsent,
} from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { promptDataConsent } from "../../../lib/calls/voice-consent";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachFoodSearch } from "./coach-food-search";
import { CoachItemSubstitute } from "./meals/coach-template-substitute";

export async function jpegForEstimate(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Choose a photo under 20 MB.");
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1200 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read this photo.");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
    if (!data || data.length > COACH_PHOTO_MAX_BASE64) throw new Error("Choose a smaller photo.");
    return data;
  } finally {
    image.close();
  }
}

export function CoachMealForm({
  botId,
  entry,
  change,
  allowEstimate = true,
  showEstimate,
  setShowEstimate,
}: {
  botId: string;
  entry: CoachMeal;
  change: (entry: CoachMeal) => void;
  allowEstimate?: boolean;
  showEstimate: boolean;
  setShowEstimate: (visible: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File>();
  const estimate = useSave({
    save: async (input: { description: string; file?: File }, rpc) => {
      const request: RpcInput<"coach/mealEstimate"> = {
        botId,
        description: input.description,
        ...(input.file ? { photo: await jpegForEstimate(input.file) } : {}),
      };
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => rpc.aiConsent.status({ botId, uses: ["model"] }),
        allow: (review) => rpc.aiConsent.allow({ ...review }),
        prompt: promptDataConsent,
      });
      return rpc.coach.mealEstimate(request);
    },
    onSaved: (result, input) => {
      change({
        ...result,
        kind: "meal",
        source: input.file ? "photo_estimate" : "text_estimate",
        time: entry.time,
      });
      setFile(undefined);
      setShowEstimate(false);
    },
  });

  return (
    <FieldGroup>
      {!allowEstimate ? null : !showEstimate ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setShowEstimate(true)}
        >{t`Estimate from text or photo`}</Button>
      ) : (
        <fieldset
          className="grid gap-3 rounded-lg border border-border p-3"
          disabled={estimate.pending}
        >
          <CoachTextField
            label={t`Describe the meal`}
            value={description}
            onChange={setDescription}
            multiline
            maxLength={2400}
          />
          <Field>
            <FieldLabel htmlFor={id}>{t`Meal photo`}</FieldLabel>
            <Input
              id={id}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(event) => setFile(event.currentTarget.files?.[0])}
            />
          </Field>
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={() => estimate.run({ description, file })}
              disabled={!file && !description.trim()}
            >
              {estimate.pending ? t`Estimating…` : t`Estimate`}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowEstimate(false)}
            >{t`Use manual entry`}</Button>
          </div>
          {estimate.error ? <Notice tone="error">{errorText(estimate.error)}</Notice> : null}
        </fieldset>
      )}
      {!showEstimate ? (
        <>
          {entry.source === "text_estimate" || entry.source === "photo_estimate" ? (
            <p className="text-body-sm text-muted-foreground">{t`Review the food, portions, and estimates before saving.`}</p>
          ) : null}
          <CoachTextField
            label={t`Meal name`}
            value={entry.name}
            onChange={(name) => change({ ...entry, name })}
            maxLength={120}
          />
          <CoachTextField
            label={t`Time eaten`}
            type="time"
            value={entry.time ?? ""}
            onChange={(time) => change({ ...entry, time: time || undefined })}
          />
          <CoachFoodSearch
            botId={botId}
            onAdd={(foodId, food) =>
              change({ ...entry, items: addCoachFood(entry.items, foodId, food) })
            }
          />
          <CoachFoodItems
            botId={botId}
            items={entry.items}
            source={entry.source}
            onChange={(items) => change({ ...entry, items })}
          />
        </>
      ) : null}
    </FieldGroup>
  );
}

export function CoachFoodItems({
  botId,
  items,
  onChange,
  recipe = false,
  source,
}: {
  /** Offers to swap an item for a saved food or another name. */
  botId?: string;
  items: CoachMeal["items"];
  /** Where the meal's values came from, labeled on each item not taken from a saved food. */
  source?: CoachMeal["source"];
  onChange: (items: CoachMeal["items"]) => void;
  recipe?: boolean;
}) {
  const { t } = useLingui();
  const [swapping, setSwapping] = useState<number>();
  function changeItem(index: number, field: Partial<CoachMeal["items"][number]>) {
    onChange(items.map((item, at) => (at === index ? editCoachMealItem(item, field) : item)));
  }
  return (
    <>
      {items.map((item, index) => (
        <fieldset key={index} className="grid gap-3 rounded-lg border border-border p-3">
          <CoachTextField
            label={recipe ? t`Ingredient` : t`Food`}
            value={item.name}
            onChange={(name) => changeItem(index, { name })}
            maxLength={120}
          />
          {item.foodId || (source && source !== "manual") ? (
            <p className="text-body-sm text-muted-foreground">
              {item.foodId
                ? t`From your saved foods`
                : source === "imported"
                  ? t`Imported`
                  : t`From the estimate`}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <CoachTextField
              label={recipe ? t`Amount for recipe` : t`Portion`}
              value={item.portion}
              onChange={(portion) => changeItem(index, { portion })}
              maxLength={120}
            />
            <CoachNumberField
              label={t`Calories (kcal)`}
              value={item.kcal}
              onChange={(kcal) => changeItem(index, { kcal })}
            />
          </div>
          <details>
            <summary className="cursor-pointer text-body-sm">{t`Macros`}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <CoachNumberField
                label={t`Protein (g)`}
                value={item.protein}
                onChange={(protein) => changeItem(index, { protein })}
              />
              <CoachNumberField
                label={t`Carbohydrates (g)`}
                value={item.carbs}
                onChange={(carbs) => changeItem(index, { carbs })}
              />
              <CoachNumberField
                label={t`Fat (g)`}
                value={item.fat}
                onChange={(fat) => changeItem(index, { fat })}
              />
            </div>
          </details>
          {botId && swapping === index ? (
            <CoachItemSubstitute
              botId={botId}
              item={item}
              onSwap={(swapped) => {
                onChange(items.map((current, at) => (at === index ? swapped : current)));
                setSwapping(undefined);
              }}
              onCancel={() => setSwapping(undefined)}
            />
          ) : (
            <div className="flex gap-2">
              {botId && item.name ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setSwapping(index)}>
                  {t`Swap`}
                </Button>
              ) : null}
              {items.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSwapping(undefined);
                    onChange(items.filter((_, at) => index !== at));
                  }}
                >
                  {recipe ? t`Remove ingredient` : t`Remove food`}
                </Button>
              ) : null}
            </div>
          )}
        </fieldset>
      ))}
      {items.length < 30 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => onChange([...items, emptyCoachMealItem()])}
        >
          {recipe ? t`Add ingredient` : t`Add food`}
        </Button>
      ) : null}
    </>
  );
}
