import { useLingui } from "@lingui/react/macro";
import { CoachPayload } from "@rakazo/contracts";
import type { CoachFood } from "@rakazo/core";
import { coachDate, coachMealForReview, newCoachFood } from "@rakazo/core";
import { Button, Field, FieldLabel, Input, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { newClientId } from "../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "./coach-fields";
import { CoachDirectory } from "./meals/coach-directory";

export function CoachFoodFields({
  food,
  change,
}: {
  food: CoachFood;
  change: (food: CoachFood) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <CoachTextField
        label={t`Food`}
        value={food.name}
        maxLength={120}
        onChange={(name) => change({ ...food, name })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <CoachTextField
          label={t`Portion`}
          value={food.portion}
          maxLength={120}
          onChange={(portion) => change({ ...food, portion })}
        />
        <CoachTextField
          label={t`Barcode`}
          value={food.barcode ?? ""}
          maxLength={14}
          onChange={(barcode) => change({ ...food, barcode: barcode.trim() || undefined })}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <CoachNumberField
          label={t`Calories (kcal)`}
          value={food.kcal}
          onChange={(kcal) => change({ ...food, kcal })}
        />
        <CoachNumberField
          label={t`Protein (g)`}
          value={food.protein}
          onChange={(protein) => change({ ...food, protein })}
        />
        <CoachNumberField
          label={t`Carbohydrates (g)`}
          value={food.carbs}
          onChange={(carbs) => change({ ...food, carbs })}
        />
        <CoachNumberField
          label={t`Fat (g)`}
          value={food.fat}
          onChange={(fat) => change({ ...food, fat })}
        />
      </div>
    </>
  );
}

export function CoachFindAndLog({
  botId,
  onLog,
}: {
  botId: string;
  onLog: (meal: ReturnType<typeof coachMealForReview>) => void;
}) {
  return (
    <CoachFoodSearch
      inLibrary
      botId={botId}
      onAdd={(id, food) => onLog(coachMealForReview(id, food))}
    />
  );
}

/** Finds one of the owner's saved foods by name or barcode, or saves a new one, to add to a meal. */
export function CoachFoodSearch({
  inLibrary = false,
  botId,
  onAdd,
}: {
  botId: string;
  inLibrary?: boolean;
  onAdd: (id: string, food: CoachFood) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [creating, setCreating] = useState<CoachFood>();
  const [invalid, setInvalid] = useState(false);
  const results = useQuery({
    ...queries.coach.foods.queryOptions({ input: { botId, query: searched } }),
    enabled: searched !== "",
  });
  const create = useSave({
    save: (food: CoachFood, rpc) =>
      rpc.coach.save({
        botId,
        id: newClientId(),
        date: coachDate(),
        expectedRevision: 0,
        entry: food,
      }),
    stale: [queries.coach.foods.key(), queries.coach.entries.key()],
    onSaved: (record) => {
      if (record?.entry.kind === "food") add(record.id, record.entry);
    },
  });
  const add = (foodId: string, food: CoachFood) => {
    onAdd(foodId, food);
    setCreating(undefined);
    setQuery("");
    setSearched("");
  };
  const search = () => {
    setCreating(undefined);
    setSearched(query.trim());
  };
  const foods = searched ? (results.data?.foods ?? []) : [];
  return (
    <div className="grid gap-2">
      <Field>
        <FieldLabel htmlFor={id}>{inLibrary ? t`Find food` : t`Saved foods`}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id={id}
            type="search"
            value={query}
            maxLength={120}
            placeholder={t`Name or barcode`}
            disabled={!!creating}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setSearched("");
              setCreating(undefined);
              setInvalid(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              search();
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!query.trim() || !!creating}
            onClick={search}
          >
            {t`Search`}
          </Button>
        </div>
      </Field>
      {results.isFetching ? <Spinner aria-label={t`Loading…`} /> : null}
      {results.error ? <Notice tone="error">{t`Could not search your foods.`}</Notice> : null}
      {foods.length ? (
        <ul className="grid gap-1">
          {foods.map(({ id: foodId, entry }) =>
            entry.kind === "food" ? (
              <li key={foodId}>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-between"
                  onClick={() => add(foodId, entry)}
                >
                  <span className="truncate">{entry.name}</span>
                  <span className="flex gap-3 text-muted-foreground tabular-nums">
                    {entry.portion ? <span>{entry.portion}</span> : null}
                    {entry.kcal === null ? null : <span>{t`${entry.kcal} kcal`}</span>}
                  </span>
                </Button>
              </li>
            ) : null,
          )}
        </ul>
      ) : null}
      {searched && results.isSuccess && !foods.length && !creating ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-body-sm text-muted-foreground">
            {t`No saved food matches.`}
          </p>
          {!inLibrary ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreating(newCoachFood(searched))}
            >
              {t`New food`}
            </Button>
          ) : null}
        </div>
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
        <fieldset className="grid gap-3 rounded-lg border border-border p-3">
          <legend className="px-1 text-label font-medium">{t`New food`}</legend>
          <CoachFoodFields
            food={creating}
            change={(food) => {
              setInvalid(false);
              setCreating(food);
            }}
          />
          {invalid || create.error ? (
            <Notice tone="error">
              {invalid
                ? t`Enter a food name. A barcode has 8 to 14 digits.`
                : create.error && errorText(create.error)}
            </Notice>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={create.pending}
              onClick={() => {
                if (CoachPayload.safeParse(creating).success) create.run(creating);
                else setInvalid(true);
              }}
            >
              {t`Save food`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setCreating(undefined)}>
              {t`Cancel`}
            </Button>
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
