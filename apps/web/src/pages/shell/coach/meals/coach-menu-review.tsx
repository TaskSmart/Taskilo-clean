import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { coachMenuDate, coachMenuDays, coachServingKcal } from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "../coach-fields";

type Meal = RpcOutput<"coach/nutrition/reviewMenu">["meals"][number];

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
  const { t, i18n } = useLingui();
  const [expanded, setExpanded] = useState<number>();
  const queries = useSpaceQueries();
  const kcalText = (estimate: ReturnType<typeof coachServingKcal>) =>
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
  const detail = ({ recipe, recipeId, servings }: Meal) =>
    [
      servings === 1 ? t`1 serving` : t`${servings} servings`,
      kcalText(coachServingKcal(recipe.items, recipe.servings, servings)),
      recipeId ? t`Saved recipe` : undefined,
    ]
      .filter(Boolean)
      .join(", ");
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
    if (!meal) setExpanded(undefined);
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
        <div className="grid min-h-0 overflow-y-auto gap-4 px-4 pb-4 sm:px-6">
          {review.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
          {review.error || (review.data && !open) ? (
            <p role="alert">{t`This draft is unavailable.`}</p>
          ) : null}
          {open
            ? coachMenuDays(meals).map(({ date, rows }) => (
                <section key={date} className="grid gap-2">
                  <SectionHeading>{coachMenuDate(date, i18n.locale)}</SectionHeading>
                  <div className="divide-y divide-border rounded-xl border border-border bg-card">
                    {rows.map(({ meal, index }) => (
                      <div key={index}>
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 rounded-xl p-3 text-start hover:bg-muted"
                          aria-expanded={expanded === index}
                          onClick={() => setExpanded(expanded === index ? undefined : index)}
                        >
                          <span className="min-w-0 flex-1 break-words font-medium">
                            {meal.recipe.name}
                            <span className="block text-body-sm font-normal text-muted-foreground">
                              {detail(meal)}
                            </span>
                          </span>
                          <ChevronDown
                            className={expanded === index ? "size-4 rotate-180" : "size-4"}
                          />
                        </button>
                        {expanded === index ? (
                          <div className="grid gap-3 px-3 pb-3">
                            <SectionHeading>
                              {meal.recipe.servings === 1
                                ? t`Ingredients for 1 serving`
                                : t`Ingredients for ${meal.recipe.servings} servings`}
                            </SectionHeading>
                            <ul>
                              {meal.recipe.items.map((item, i) => (
                                <li
                                  key={i}
                                  className="flex justify-between gap-3 py-1 text-body-sm"
                                >
                                  <span>{item.name}</span>
                                  <span className="text-end text-muted-foreground">
                                    {item.portion}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {meal.recipe.instructions ? (
                              <p className="whitespace-pre-wrap text-body-sm">
                                {meal.recipe.instructions}
                              </p>
                            ) : null}

                            <FieldGroup className="grid gap-3 sm:grid-cols-2">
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
                                onChange={(servings) =>
                                  change(index, { ...meal, servings: servings ?? 0 })
                                }
                              />
                            </FieldGroup>
                            {meals.length > 1 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="justify-self-start text-destructive"
                                disabled={write.pending}
                                onClick={() => change(index, null)}
                              >{t`Remove meal`}</Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </section>
              ))
            : null}
          {write.error ? <Notice tone="error">{errorText(write.error)}</Notice> : null}
          {open ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  write.pending || meals.some(({ servings }) => servings < 0.25 || servings > 100)
                }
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
