import { useLingui } from "@lingui/react/macro";
import { COACH_PHOTO_MAX_BASE64 } from "@rakazo/contracts";
import type { CoachMeal } from "@rakazo/core";
import {
  addCoachFood,
  coachClock,
  coachServingKcal,
  editCoachMealItem,
  emptyCoachMealItem,
  ensureAiDataConsent,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useState } from "react";
import { View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { useSave } from "../../lib/query/query";
import { promptAiConsent } from "../../lib/settings/ai-consent";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachField, CoachNumber } from "./coach-native-fields";
import { NativeFoodSearch } from "./coach-native-food";
import { CoachTimeRow } from "./coach-reminders";
import { NativeItemSubstitute } from "./meals/coach-native-template-substitute";

export async function mealPhoto(source: "camera" | "library", side = 1200) {
  const picker = await import("expo-image-picker");
  if (source === "camera" && !(await picker.requestCameraPermissionsAsync()).granted)
    throw new Error("Allow camera access to take a meal photo.");
  const result =
    source === "camera"
      ? await picker.launchCameraAsync({ mediaTypes: ["images"], exif: false })
      : await picker.launchImageLibraryAsync({ mediaTypes: ["images"], exif: false });
  const image = result.assets?.[0];
  if (!image) return null;
  const [{ ImageManipulator, SaveFormat }, { File }] = await Promise.all([
    import("expo-image-manipulator"),
    import("expo-file-system"),
  ]);
  const context = ImageManipulator.manipulate(image.uri);
  if (image.width > side || image.height > side)
    context.resize(image.width > image.height ? { width: side } : { height: side });
  const output = await (await context.renderAsync()).saveAsync({
    base64: true,
    compress: 0.8,
    format: SaveFormat.JPEG,
  });
  try {
    new File(output.uri).delete();
  } catch {
    await bestEffort(
      "remove temporary meal photo",
      Promise.reject(new Error("Photo cache cleanup failed")),
    );
  }
  if (!output.base64 || output.base64.length > COACH_PHOTO_MAX_BASE64)
    throw new Error("Choose a smaller photo.");
  return output.base64;
}

export function NativeMealFields({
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
  const [search, setSearch] = useState(false);
  const { t } = useLingui();
  const [description, setDescription] = useState("");
  const estimate = useSave({
    save: async (source: "text" | "camera" | "library", send) => {
      const photo = source === "text" ? undefined : await mealPhoto(source);
      if (photo === null) return null;
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => send("aiConsent/status", { botId, uses: ["model"] }),
        allow: (input) => send("aiConsent/allow", input),
        prompt: promptAiConsent,
      });
      return send(
        "coach/mealEstimate",
        { botId, description, ...(photo ? { photo } : {}) },
        { timeoutMs: 50_000 },
      );
    },
    onSaved: (result, source) => {
      if (!result) return;
      change({
        ...result,
        kind: "meal",
        source: source === "text" ? "text_estimate" : "photo_estimate",
        time: entry.time,
      });
      setShowEstimate(false);
    },
  });
  const estimated = entry.source === "photo_estimate" || entry.source === "text_estimate";
  const estimateAction = !allowEstimate ? null : !showEstimate ? (
    <SettingsGroup>
      <SettingsRow
        title={t`Estimate from text or photo`}
        chevron="right"
        onPress={() => setShowEstimate(true)}
      />
    </SettingsGroup>
  ) : (
    <>
      <CoachField
        label={t`Describe the meal`}
        value={description}
        maxLength={2400}
        multiline
        editable={!estimate.pending}
        onChangeText={setDescription}
      />
      <SettingsGroup footer={estimate.error ? errorText(estimate.error) : undefined}>
        <SettingsRow
          title={estimate.pending ? t`Estimating…` : t`Estimate from description`}
          disabled={!description.trim() || estimate.pending}
          onPress={() => estimate.run("text")}
        />
        <SettingsRow
          title={t`Take photo`}
          disabled={estimate.pending}
          onPress={() => estimate.run("camera")}
        />
        <SettingsRow
          title={t`Choose photo`}
          disabled={estimate.pending}
          onPress={() => estimate.run("library")}
        />
        <SettingsRow
          title={t`Use manual entry`}
          disabled={estimate.pending}
          onPress={() => setShowEstimate(false)}
        />
      </SettingsGroup>
    </>
  );
  return (
    <>
      {showEstimate || !estimated ? estimateAction : null}
      {!showEstimate ? (
        <>
          <CoachField
            label={t`Meal name`}
            maxLength={120}
            value={entry.name}
            onChangeText={(name) => change({ ...entry, name })}
          />
          <SettingsGroup
            footer={estimated ? t`Check the food and portions before saving.` : undefined}
          >
            {entry.time ? (
              <CoachTimeRow
                title={t`Time eaten`}
                value={entry.time}
                onChange={(time) => change({ ...entry, time })}
              />
            ) : (
              <SettingsRow
                title={t`Add time eaten`}
                onPress={() => change({ ...entry, time: coachClock() })}
              />
            )}
          </SettingsGroup>
          <NativeFoodItems
            botId={botId}
            items={entry.items}
            source={entry.source}
            onChange={(items) => change({ ...entry, items })}
          />
          <SettingsGroup>
            <SettingsRow
              title={t`Find a saved food or barcode`}
              chevron={search ? "down" : "right"}
              accessibilityState={{ expanded: search }}
              onPress={() => setSearch(!search)}
            />
          </SettingsGroup>
          {search ? (
            <NativeFoodSearch
              botId={botId}
              onAdd={(foodId, food) =>
                change({ ...entry, items: addCoachFood(entry.items, foodId, food) })
              }
            />
          ) : null}
          {estimated ? estimateAction : null}
        </>
      ) : null}
    </>
  );
}

export function NativeFoodItems({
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
  const [expandedMacros, setExpandedMacros] = useState<number>();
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
    setExpandedMacros(undefined);
  }
  const itemChange = (index: number, patch: Partial<CoachMeal["items"][number]>) =>
    onChange(items.map((item, at) => (at === index ? editCoachMealItem(item, patch) : item)));
  return (
    <>
      {items.some((item) => item.name.trim()) ? (
        <SettingsGroup>
          <SettingsRow title={heading} value={total} prominent />
        </SettingsGroup>
      ) : null}
      {items.map((item, index) => (
        <View key={index} style={{ gap: 8 }}>
          <SettingsGroup>
            <SettingsRow
              title={item.name.trim() || (recipe ? t`New ingredient` : t`New food`)}
              detail={item.portion || undefined}
              value={item.kcal === null ? "—" : t`${item.kcal} kcal`}
              accessibilityState={{ expanded: editing === index }}
              chevron={editing === index ? "down" : "right"}
              onPress={() => select(index === editing ? -1 : index)}
            />
          </SettingsGroup>
          {editing === index ? (
            <>
              <CoachField
                label={recipe ? t`Ingredient` : t`Food`}
                maxLength={120}
                value={item.name}
                onChangeText={(name) => itemChange(index, { name })}
              />
              {item.foodId || (source && source !== "manual") ? (
                <SettingsGroup>
                  <SettingsRow
                    title={
                      item.foodId
                        ? t`From your saved foods`
                        : source === "imported"
                          ? t`Imported`
                          : t`From the estimate`
                    }
                  />
                </SettingsGroup>
              ) : null}
              <CoachField
                label={recipe ? t`Amount for recipe` : t`Portion`}
                maxLength={120}
                value={item.portion}
                onChangeText={(portion) => itemChange(index, { portion })}
              />
              <CoachNumber
                label={t`Calories (kcal)`}
                value={item.kcal}
                onChange={(kcal) => itemChange(index, { kcal })}
              />
              <SettingsGroup>
                <SettingsRow
                  title={t`Macros`}
                  chevron={expandedMacros === index ? "down" : "right"}
                  accessibilityState={{ expanded: expandedMacros === index }}
                  onPress={() => setExpandedMacros(expandedMacros === index ? undefined : index)}
                />
                {botId && item.name && swapping !== index ? (
                  <SettingsRow title={t`Swap`} onPress={() => setSwapping(index)} />
                ) : null}
                {items.length > 1 ? (
                  <SettingsRow
                    destructive
                    title={recipe ? t`Remove ingredient` : t`Remove food`}
                    onPress={() => {
                      setExpandedMacros(undefined);
                      setSwapping(undefined);
                      setEditing(-1);
                      onChange(items.filter((_, at) => at !== index));
                    }}
                  />
                ) : null}
              </SettingsGroup>
              {botId && swapping === index ? (
                <NativeItemSubstitute
                  botId={botId}
                  item={item}
                  onSwap={(swapped) => {
                    onChange(items.map((current, at) => (at === index ? swapped : current)));
                    setSwapping(undefined);
                  }}
                  onCancel={() => setSwapping(undefined)}
                />
              ) : null}
              {expandedMacros === index ? (
                <>
                  <CoachNumber
                    label={t`Protein (g)`}
                    value={item.protein}
                    onChange={(protein) => itemChange(index, { protein })}
                  />
                  <CoachNumber
                    label={t`Carbohydrates (g)`}
                    value={item.carbs}
                    onChange={(carbs) => itemChange(index, { carbs })}
                  />
                  <CoachNumber
                    label={t`Fat (g)`}
                    value={item.fat}
                    onChange={(fat) => itemChange(index, { fat })}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </View>
      ))}
      {items.length < 30 ? (
        <SettingsGroup>
          <SettingsRow
            title={recipe ? t`Add ingredient` : t`Add food`}
            onPress={() => {
              select(items.length);
              onChange([...items, emptyCoachMealItem()]);
            }}
          />
        </SettingsGroup>
      ) : null}
    </>
  );
}
