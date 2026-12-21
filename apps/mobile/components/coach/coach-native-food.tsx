import { useLingui } from "@lingui/react/macro";
import type { CoachPayload as CoachPayloadType } from "@rakazo/contracts";
import { CoachPayload } from "@rakazo/contracts";
import type { CoachFood } from "@rakazo/core";
import { coachDate, coachMealForReview, newClientId, newCoachFood } from "@rakazo/core";
import { useState } from "react";
import { errorText } from "../../lib/api/user-error";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachField, CoachNumber } from "./coach-native-fields";
import { CoachDirectory } from "./meals/coach-native-directory";
import { ScanFoodBarcode } from "./scan-food-barcode";

export function NativeFoodFields({
  food,
  change,
}: {
  food: CoachFood;
  change: (food: CoachFood) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <CoachField
        label={t`Food`}
        maxLength={120}
        value={food.name}
        onChangeText={(name) => change({ ...food, name })}
      />
      <CoachField
        label={t`Portion`}
        maxLength={120}
        value={food.portion}
        onChangeText={(portion) => change({ ...food, portion })}
      />
      <CoachField
        label={t`Barcode`}
        maxLength={14}
        keyboardType="number-pad"
        value={food.barcode ?? ""}
        onChangeText={(barcode) => change({ ...food, barcode: barcode.trim() || undefined })}
      />
      <ScanFoodBarcode onCode={(barcode) => change({ ...food, barcode })} />
      <CoachNumber
        label={t`Calories (kcal)`}
        value={food.kcal}
        onChange={(kcal) => change({ ...food, kcal })}
      />
      <CoachNumber
        label={t`Protein (g)`}
        value={food.protein}
        onChange={(protein) => change({ ...food, protein })}
      />
      <CoachNumber
        label={t`Carbohydrates (g)`}
        value={food.carbs}
        onChange={(carbs) => change({ ...food, carbs })}
      />
      <CoachNumber
        label={t`Fat (g)`}
        value={food.fat}
        onChange={(fat) => change({ ...food, fat })}
      />
    </>
  );
}

export function NativeFindAndLog({
  botId,
  onLog,
}: {
  botId: string;
  onLog: (meal: ReturnType<typeof coachMealForReview>) => void;
}) {
  return (
    <NativeFoodSearch
      inLibrary
      botId={botId}
      onAdd={(id, food) => onLog(coachMealForReview(id, food))}
    />
  );
}

/** Finds one of the owner's saved foods by name or barcode, or saves a new one, to add to a meal. */
export function NativeFoodSearch({
  inLibrary = false,
  botId,
  onAdd,
}: {
  botId: string;
  inLibrary?: boolean;
  onAdd: (id: string, food: CoachFood) => void;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [creating, setCreating] = useState<CoachFood>();
  const [invalid, setInvalid] = useState(false);
  const results = useScreenQuery(rpcQuery("coach/foods", { botId, query: searched }), {
    enabled: searched !== "",
  });
  const add = (id: string, food: CoachFood) => {
    onAdd(id, food);
    setCreating(undefined);
    setQuery("");
    setSearched("");
  };
  const create = useSave({
    save: (food: CoachFood, send) =>
      send("coach/save", {
        botId,
        id: newClientId(),
        date: coachDate(),
        expectedRevision: 0,
        entry: food,
      }),
    onSaved: (record) => {
      if (record.entry.kind === "food") add(record.id, record.entry);
    },
  });
  const search = () => {
    setCreating(undefined);
    setSearched(query.trim());
  };
  const foods = searched ? (results.data?.foods ?? []) : [];
  return (
    <>
      <CoachField
        label={inLibrary ? t`Find food` : t`Saved foods`}
        placeholder={t`Name or barcode`}
        maxLength={120}
        returnKeyType="search"
        value={query}
        editable={!creating}
        onChangeText={(text) => {
          setQuery(text);
          setSearched("");
          setCreating(undefined);
          setInvalid(false);
        }}
        onSubmitEditing={search}
      />
      {!creating ? (
        <ScanFoodBarcode
          onCode={(code) => {
            setQuery(code);
            setSearched(code);
            setInvalid(false);
          }}
        />
      ) : null}
      {searched && (foods.length || results.error || results.isPending) ? (
        <SettingsGroup>
          {results.error ? <SettingsRow title={t`Could not search your foods.`} /> : null}
          {results.isPending ? <SettingsRow title={t`Loading…`} /> : null}
          {foods.map(({ id, entry }) =>
            entry.kind === "food" ? (
              <SettingsRow
                key={id}
                title={entry.name}
                detail={entry.portion || undefined}
                value={entry.kcal === null ? undefined : t`${entry.kcal} kcal`}
                onPress={() => add(id, entry)}
              />
            ) : null,
          )}
        </SettingsGroup>
      ) : null}
      {searched && results.isSuccess && !foods.length && !creating ? (
        <SettingsGroup>
          <SettingsRow title={t`No saved food matches.`} />
          {!inLibrary ? (
            <SettingsRow
              title={t`New food`}
              chevron="right"
              onPress={() => setCreating(newCoachFood(searched))}
            />
          ) : null}
        </SettingsGroup>
      ) : null}
      {searched && !creating ? (
        <CoachDirectory
          key={searched}
          botId={botId}
          kind="food"
          query={searched}
          select={setCreating}
        />
      ) : null}
      {creating ? (
        <>
          <NativeFoodFields
            food={creating}
            change={(food) => {
              setInvalid(false);
              setCreating(food);
            }}
          />
          <SettingsGroup>
            {invalid || create.error ? (
              <SettingsRow
                destructive
                title={
                  invalid
                    ? t`Enter a food name. A barcode has 8 to 14 digits.`
                    : create.error
                      ? errorText(create.error)
                      : ""
                }
              />
            ) : null}
            <SettingsRow
              title={t`Save food`}
              disabled={create.pending}
              onPress={() => {
                if (CoachPayload.safeParse(creating).success) create.run(creating);
                else setInvalid(true);
              }}
            />
            <SettingsRow title={t`Cancel`} onPress={() => setCreating(undefined)} />
          </SettingsGroup>
        </>
      ) : null}
      {!query && !creating ? null : (
        <SettingsGroup>
          <SettingsRow title={t`Search`} disabled={!query.trim()} onPress={search} />
        </SettingsGroup>
      )}
    </>
  );
}

type CoachTarget = Extract<CoachPayloadType, { kind: "nutrition_target" }>;

export function NativeTargetFields({
  target,
  change,
}: {
  target: CoachTarget;
  change: (target: CoachTarget) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <CoachNumber
        label={t`Calories per day (kcal)`}
        value={target.kcal}
        onChange={(kcal) => change({ ...target, kcal: kcal === null ? null : Math.round(kcal) })}
      />
      <CoachNumber
        label={t`Protein (g)`}
        value={target.protein}
        onChange={(protein) => change({ ...target, protein })}
      />
      <CoachNumber
        label={t`Carbohydrates (g)`}
        value={target.carbs}
        onChange={(carbs) => change({ ...target, carbs })}
      />
      <CoachNumber
        label={t`Fat (g)`}
        value={target.fat}
        onChange={(fat) => change({ ...target, fat })}
      />
      <CoachNumber
        label={t`Water per day (ml)`}
        value={target.waterMl ?? null}
        onChange={(waterMl) =>
          change({ ...target, waterMl: waterMl === null ? null : Math.round(waterMl) })
        }
      />
    </>
  );
}
