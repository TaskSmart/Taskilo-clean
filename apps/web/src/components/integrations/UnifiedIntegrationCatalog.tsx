import { Trans, useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@rakazo/contracts";
import {
  browseIntegrationCatalog,
  buildFeaturedConnectorTiles,
  CONNECTION_CATALOG_PAGE_SIZE,
  catalogItemKey,
  integrationCatalogsReady,
  matchFeaturedConnectorId,
  mergeIntegrationCatalog,
  PLUGIN_CATEGORIES,
} from "@rakazo/core";
import { Button, Input, OptionSelect, Spinner } from "@rakazo/ui-web";
import { Plug } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { PluginMarketplacePanel } from "./PluginMarketplacePanel";
import { usePluginCatalog } from "./use-plugin-catalog";

type Props = {
  apps: ConnectionCatalogItem[];
  loading: boolean;
  failed: boolean;
  detail: ConnectionCatalogItem | null;
  renderDetail: (item: ConnectionCatalogItem) => ReactNode;
  renderTile: (
    item: ConnectionCatalogItem,
    label: string,
    logo: string | null,
    options: { tileTestId: boolean },
  ) => ReactNode;
  botId?: string;
  onOpenMcp?: () => void;
};
export function UnifiedIntegrationCatalog({
  apps,
  loading,
  failed,
  detail,
  renderDetail,
  renderTile,
  botId,
  onOpenMcp,
}: Props) {
  const { t } = useLingui(),
    feed = usePluginCatalog();
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [count, setCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  const [selection, setSelection] = useState<{
    entry: PluginMarketplaceEntry;
    skillsOnly: boolean;
  } | null>(null);
  const labels = {
    productivity: t`Productivity`,
    communication: t`Communication`,
    sales: t`Sales & CRM`,
    marketing: t`Marketing`,
    finance: t`Finance`,
    people: t`Recruiting & HR`,
    design: t`Design`,
    code: t`Developer`,
    data: t`Data`,
    ops: t`Security & Ops`,
    other: t`Other`,
  };
  const label = (name: string) => labels[name as keyof typeof labels] ?? name;
  const merged = mergeIntegrationCatalog(apps, feed.entries);
  if (selection)
    return (
      <PluginMarketplacePanel
        key={selection.entry.id}
        activeBotId={botId}
        onOpenMcp={onOpenMcp}
        initialSelection={{
          source: selection.entry.source,
          installedSource: selection.entry.installedSource,
          name: selection.entry.displayName,
        }}
        skillsOnly={selection.skillsOnly}
        onBack={() => setSelection(null)}
      />
    );
  if (detail) {
    const plugin = merged.pluginForApp.get(catalogItemKey(detail));
    return (
      <>
        {renderDetail(detail)}
        {plugin ? (
          <div className="mt-5 rounded-xl border p-4">
            <h3 className="font-medium">
              <Trans>Skills</Trans>
            </h3>
            <p className="my-2 text-body text-muted-foreground">{plugin.description}</p>
            <Button
              variant="outline"
              onClick={() => setSelection({ entry: plugin, skillsOnly: true })}
            >
              <Trans>View skills</Trans>
            </Button>
          </div>
        ) : null}
      </>
    );
  }
  const featured = !query.trim() && !category;
  const rows = browseIntegrationCatalog(apps, feed.entries, query, category, label).filter(
    (row) =>
      !featured ||
      row.kind === "plugin" ||
      (!matchFeaturedConnectorId(row.item.slug) && !matchFeaturedConnectorId(row.item.name)),
  );
  const ready = integrationCatalogsReady({
    catalogLoaded: !loading,
    catalogFailed: failed,
    pluginsLoaded: !feed.loading && !feed.failed,
    pluginsUnavailable: feed.unavailable,
  });
  return (
    <section className="space-y-5" aria-label={t`Integrations`}>
      <div className="flex flex-wrap gap-3">
        <Input
          className="min-w-0 flex-1"
          aria-label={t`Search apps`}
          placeholder={t`Search apps`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCount(CONNECTION_CATALOG_PAGE_SIZE);
          }}
        />
        <OptionSelect
          aria-label={t`Category`}
          value={category}
          onValueChange={(event) => {
            setCategory(event);
            setCount(CONNECTION_CATALOG_PAGE_SIZE);
          }}
          options={[
            { value: "", label: t`All` },
            ...PLUGIN_CATEGORIES.map((name) => ({ value: name, label: label(name) })),
            { value: "other", label: t`Other` },
          ]}
        />
      </div>
      {loading || feed.loading ? <Spinner aria-label={t`Loading…`} /> : null}
      {feed.failed || feed.unavailable ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 text-body text-muted-foreground"
        >
          <span>
            <Trans>Some plugin catalogs are unavailable. You can still import from GitHub.</Trans>
          </span>
          <Button variant="outline" size="sm" disabled={feed.loading} onClick={feed.reload}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : null}
      {featured && apps.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="featured-connectors">
          {buildFeaturedConnectorTiles(apps).flatMap((tile) =>
            tile.item
              ? [renderTile(tile.item, tile.label, tile.item.logo, { tileTestId: true })]
              : [],
          )}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {rows.slice(0, count).map((row) =>
          row.kind === "managed" ? (
            renderTile(row.item, row.item.name, row.item.logo, { tileTestId: true })
          ) : (
            <Button
              key={row.plugin.id}
              type="button"
              variant="ghost"
              className="h-auto min-w-0 items-start justify-start gap-3 rounded-xl px-2.5 py-3 text-start whitespace-normal"
              onClick={() => setSelection({ entry: row.plugin, skillsOnly: false })}
            >
              <Plug className="mt-1 size-5 shrink-0" />
              <span className="min-w-0">
                <span className="block break-words font-medium">{row.plugin.displayName}</span>
                <span className="mt-1 line-clamp-2 text-label text-muted-foreground">
                  {row.plugin.description}
                </span>
              </span>
            </Button>
          ),
        )}
      </div>
      {count < rows.length ? (
        <Button
          variant="secondary"
          onClick={() => setCount((value) => value + CONNECTION_CATALOG_PAGE_SIZE)}
        >
          <Trans>Show more</Trans>
        </Button>
      ) : null}
      {ready && rows.length === 0 && (!featured || apps.length === 0) ? (
        <p className="text-body text-muted-foreground">
          <Trans>No apps match your search.</Trans>
        </p>
      ) : null}
    </section>
  );
}
