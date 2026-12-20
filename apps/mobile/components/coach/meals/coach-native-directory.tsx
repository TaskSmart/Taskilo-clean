import { useLingui } from "@lingui/react/macro";
import type { CoachCatalogItem } from "@rakazo/contracts";
import type { CoachFood, CoachRecipe } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useState } from "react";
import { Linking } from "react-native";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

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
  const catalogs = useScreenQuery(rpcQuery("coach/nutrition/catalogs", { botId: props.botId }));
  const search = useSave({
    save: (query: string, send) =>
      send("coach/nutrition/lookup", { botId: props.botId, kind: props.kind, query }),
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
    <SettingsGroup footer={rows?.length ? note : undefined}>
      <SettingsRow title={label} disabled={search.pending} onPress={() => search.run(query)} />
      {search.error ? <SettingsRow title={t`Search unavailable. Try again later.`} /> : null}
      {rows?.length === 0 ? <SettingsRow title={t`No matches`} /> : null}
      {rows?.map((item) => (
        <SettingsRow
          key={item.url}
          title={item.entry.name}
          chevron="right"
          value={
            item.entry.kind === "food" && item.entry.kcal !== null
              ? t`${Math.round(item.entry.kcal)} kcal`
              : undefined
          }
          onPress={() => choose(props, item)}
        />
      ))}
      {rows?.length ? (
        <SettingsRow
          title={source.label}
          onPress={() => bestEffort("Open catalog", Linking.openURL(source.site))}
        />
      ) : null}
    </SettingsGroup>
  );
}
