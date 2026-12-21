import { useLingui } from "@lingui/react/macro";
import type { RpcInput } from "@rakazo/contracts";
import { COACH_PHOTO_MAX_BASE64 } from "@rakazo/contracts";
import type { CoachMeal } from "@rakazo/core";
import {
  addCoachFood,
  coachServingKcal,
  editCoachMealItem,
  emptyCoachMealItem,
  ensureAiDataConsent,
} from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { promptDataConsent } from "../../../lib/calls/voice-consent";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachFoodSearch } from "./coach-food-search";
import { CoachItemSubstitute } from "./meals/coach-template-substitute";

export async function jpegForEstimate(file: File, side = 1200): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Choose a photo under 20 MB.");
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, side / Math.max(image.width, image.height));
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

  const estimated = entry.source === "photo_estimate" || entry.source === "text_estimate";
  const estimateAction = !allowEstimate ? null : !showEstimate ? (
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
  );
  return (
    <FieldGroup>
      {showEstimate || !estimated ? estimateAction : null}
      {!showEstimate ? (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
            {" "}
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
          </div>{" "}
          {estimated ? (
            <p className="text-body-sm text-muted-foreground">{t`Review the food, portions, and estimates before saving.`}</p>
          ) : null}
          <CoachFoodItems
            botId={botId}
            items={entry.items}
            source={entry.source}
            onChange={(items) => change({ ...entry, items })}
          />
          <details>
            <summary className="cursor-pointer text-body-sm font-medium">{t`Find a saved food or barcode`}</summary>
            <div className="pt-3">
              <CoachFoodSearch
                botId={botId}
                onAdd={(foodId, food) =>
                  change({ ...entry, items: addCoachFood(entry.items, foodId, food) })
                }
              />
            </div>
          </details>
          {estimated ? estimateAction : null}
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
  servings,
  source,
}: {
  /** Offers to swap an item for a saved food or another name. */
  botId?: string;
  items: CoachMeal["items"];
  /** Where the meal's values came from, labeled on each item not taken from a saved food. */
  source?: CoachMeal["source"];
  onChange: (items: CoachMeal["items"]) => void;
  recipe?: boolean;
  servings?: number;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<number>(() =>
    items.findIndex((item) => !item.name.trim()),
  );
  const estimate = coachServingKcal(items, servings);
  const total = !estimate
    ? t`Calories unknown`
    : estimate.missing
      ? t`${estimate.kcal} kcal, some unknown`
      : source === "photo_estimate" || source === "text_estimate"
        ? t`≈ ${estimate.kcal} kcal`
        : t`${estimate.kcal} kcal`;
  const heading = recipe ? t`Per serving` : t`Meal total`;
  const [swapping, setSwapping] = useState<number>();
  function select(index: number) {
    setEditing(index);
    setSwapping(undefined);
  }
  function changeItem(index: number, field: Partial<CoachMeal["items"][number]>) {
    onChange(items.map((item, at) => (at === index ? editCoachMealItem(item, field) : item)));
  }
  return (
    <>
      {items.some((item) => item.name.trim()) ? (
        <div className="flex flex-wrap justify-between gap-2 text-body-sm">
          <span className="text-muted-foreground">{heading}</span>
          <span className="font-medium tabular-nums">{total}</span>
        </div>
      ) : null}
      <div className="divide-y divide-border rounded-xl border border-border">
        {items.map((item, index) => (
          <div key={index}>
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-xl p-3 text-start hover:bg-muted"
              aria-expanded={editing === index}
              onClick={() => select(editing === index ? -1 : index)}
            >
              {editing === index ? (
                <ChevronDown className="size-4 shrink-0" />
              ) : (
                <ChevronRight className="size-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 break-words font-medium">
                {item.name.trim() || (recipe ? t`New ingredient` : t`New food`)}
                {item.portion ? (
                  <span className="block font-normal text-body-sm text-muted-foreground">
                    {item.portion}
                  </span>
                ) : null}
              </span>
              <span className="text-body-sm text-muted-foreground tabular-nums">
                {item.kcal === null ? "—" : t`${item.kcal} kcal`}
              </span>
            </button>
            {editing === index ? (
              <fieldset className="grid min-w-0 gap-3 p-3 pt-1">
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
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSwapping(index)}
                      >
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
                          setEditing(-1);
                          onChange(items.filter((_, at) => index !== at));
                        }}
                      >
                        {recipe ? t`Remove ingredient` : t`Remove food`}
                      </Button>
                    ) : null}
                  </div>
                )}
              </fieldset>
            ) : null}
          </div>
        ))}
      </div>
      {items.length < 30 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            select(items.length);
            onChange([...items, emptyCoachMealItem()]);
          }}
        >
          {recipe ? t`Add ingredient` : t`Add food`}
        </Button>
      ) : null}
    </>
  );
}
