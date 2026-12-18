import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { coachItemTotals } from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "../coach-fields";

type Meal = RpcOutput<"coach/nutrition/reviewMenu">["meals"][number];

/** About what a meal of the drafted recipe holds at its servings, or null when unknown. */
function mealKcal({ recipe, servings }: Meal) {
  const { value, missing } = coachItemTotals(recipe.items).kcal;
  return value === null
    ? null
    : { kcal: Math.round((value * servings) / recipe.servings), missing };
}

/** Reviews a drafted menu; confirming saves its new recipes and a planned meal per date. */
export default function CoachMenuReview({
  botId,
  messageId,
  draftId,
  onClose,
}: {
  botId: string;
  messageId: string;
  draftId: string;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const kcalText = (estimate: ReturnType<typeof mealKcal>) =>
    estimate === null
      ? t`Calories unknown`
      : estimate.missing
        ? t`About ${estimate.kcal} kcal, some unknown`
        : t`About ${estimate.kcal} kcal`;
  const card = { botId, messageId, draftId };
  const review = useQuery(queries.coach.nutrition.reviewMenu.queryOptions({ input: card }));
  const [edited, setEdited] = useState<Meal[]>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const meals = edited ?? review.data?.meals ?? [];
  const write = useSave({
    save: (operation: "save" | "discard", rpc) =>
      operation === "save"
        ? rpc.coach.nutrition.saveMenu({ ...card, meals }).then(() => undefined)
        : rpc.coach.cancelDraft(card).then(() => undefined),
    stale: [
      queries.coach.nutrition.reviewMenu.key(),
      queries.coach.reviewLog.key(),
      queries.coach.entries.key(),
      queries.coach.today.key(),
    ],
    onSaved: onClose,
  });
  const change = (index: number, meal: Meal | null) => {
    if (write.pending) return;
    setEdited(meals.flatMap((current, at) => (at !== index ? [current] : meal ? [meal] : [])));
  };
  const open = review.data?.status === "open";
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent size="lg" className="h-auto bg-dialog">
        <DialogHeader className="shrink-0 px-4 pt-4 sm:px-6">
          <DialogTitle>{review.data?.name ?? t`Review menu`}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 px-4 pb-4 sm:px-6">
          {review.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
          {review.error || (review.data && !open) ? (
            <p role="alert">{t`This draft is unavailable.`}</p>
          ) : null}
          {open
            ? meals.map((meal, index) => (
                <section
                  key={index}
                  aria-label={meal.recipe.name}
                  className="grid gap-3 rounded-xl border border-border bg-card p-4"
                >
                  <div className="flex items-start gap-2">
                    <div className="grid flex-1 gap-0.5">
                      <p className="text-label font-medium">{meal.recipe.name}</p>
                      <p className="text-body-sm text-muted-foreground">
                        {meal.recipeId ? t`Uses your saved recipe` : t`New recipe`}
                      </p>
                      {meal.recipeId ? null : (
                        <p className="text-body-sm text-muted-foreground tabular-nums">
                          {kcalText(mealKcal(meal))}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t`Remove ${meal.recipe.name}`}
                      disabled={write.pending || meals.length === 1}
                      onClick={() => change(index, null)}
                    >
                      <X />
                    </Button>
                  </div>
                  <FieldGroup>
                    <CoachTextField
                      label={t`Date`}
                      type="date"
                      value={meal.date}
                      onChange={(date) => date && change(index, { ...meal, date })}
                    />
                    <CoachNumberField
                      label={t`Servings`}
                      min={0.25}
                      value={meal.servings || null}
                      onChange={(servings) => change(index, { ...meal, servings: servings ?? 0 })}
                    />
                  </FieldGroup>
                </section>
              ))
            : null}
          {write.error ? <Notice tone="error">{errorText(write.error)}</Notice> : null}
          {open ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={write.pending || meals.some(({ servings }) => !servings)}
                onClick={() => write.run("save")}
              >
                {t`Save menu`}
              </Button>
              <Button type="button" variant="ghost" disabled={write.pending} onClick={onClose}>
                {t`Cancel`}
              </Button>
              <Button
                type="button"
                variant={confirmDiscard ? "destructive" : "ghost"}
                disabled={write.pending}
                onClick={() => (confirmDiscard ? write.run("discard") : setConfirmDiscard(true))}
              >
                {confirmDiscard ? t`Confirm discard` : t`Discard draft`}
              </Button>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
