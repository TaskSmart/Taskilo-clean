import { useLingui } from "@lingui/react/macro";
import type { CoachCatalogItem } from "@rakazo/contracts";
import type { CoachFood, CoachRecipe } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";

type Props = { botId: string; query: string } & (
  | { kind: "food"; select: (food: CoachFood) => void }
  | { kind: "recipe"; select: (recipe: CoachRecipe) => void }
);
function choose(props: Props, item: CoachCatalogItem) {
  if (props.kind === "recipe" && item.entry.kind === "recipe") props.select(item.entry);
  if (props.kind === "food" && item.entry.kind === "food") props.select(item.entry);
}

export function CoachDirectory(props: Props) {
  const { t } = useLingui();
  const [rows, setRows] = useState<CoachCatalogItem[]>();
  const catalogs = useQuery(
    useSpaceQueries().coach.nutrition.catalogs.queryOptions({ input: { botId: props.botId } }),
  );
  const search = useSave({
    save: (query: string, rpc) =>
      rpc.coach.nutrition.lookup({ botId: props.botId, kind: props.kind, query }),
    onSaved: setRows,
  });
  const query = props.query.trim();
  const source = catalogs.data?.[props.kind];
  if (!source || query.length < 2 || query.length > 120) return null;
  const label = search.pending ? t`Searching…` : t`Search ${source.label}`;
  const note =
    props.kind === "recipe"
      ? t`Search by dish name. Check ingredients and servings before saving.`
      : t`Nutrition per 100 g`;
  return (
    <div className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={search.pending}
        onClick={() => search.run(query)}
      >
        {label}
      </Button>
      {search.error ? <p role="alert">{t`Search unavailable. Try again later.`}</p> : null}
      {rows?.length === 0 ? <p role="status">{t`No matches`}</p> : null}
      {rows?.length ? (
        <>
          <p className="text-muted-foreground text-body-sm">{note}</p>
          {rows.map((item) => (
            <div className="flex gap-2 items-center justify-between" key={item.url}>
              <button
                type="button"
                className="flex-1 text-start py-2 hover:underline"
                onClick={() => choose(props, item)}
              >
                {item.entry.name}
                {item.entry.kind === "food" && item.entry.kcal !== null ? (
                  <span className="ms-2 text-body-sm text-muted-foreground">{t`${Math.round(item.entry.kcal)} kcal`}</span>
                ) : null}
              </button>
              <a
                className="text-body-sm text-muted-foreground underline"
                href={item.url}
                target="_blank"
                rel="noreferrer"
              >
                {source.label}
              </a>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}
