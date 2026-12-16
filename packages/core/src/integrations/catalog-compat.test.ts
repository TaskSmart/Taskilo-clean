import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@rakazo/contracts";
import { expect, it } from "vitest";
import {
  nextCatalogAccountLabel as accountLabel,
  browseIntegrationCatalog,
  catalogItemAccounts,
  catalogItemKey,
  integrationCatalogsReady,
  mergeIntegrationCatalog,
} from "../index.js";
import { managedAppFor } from "./plugin-catalog.js";

const nextCatalogAccountLabel = (
  item: ConnectionCatalogItem,
  connections: Parameters<typeof accountLabel>[0],
) => accountLabel(connections, item);

const app: ConnectionCatalogItem = {
  connectorId: "managed",
  slug: "fixture_app",
  name: "Fixture App",
  logo: null,
  connected: false,
  noAuth: false,
};
const plugin = (
  name: string,
  extra: Partial<PluginMarketplaceEntry> = {},
): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name,
  description: "",
  keywords: [],
  category: null,
  logo: null,
  homepage: null,
  domains: [],
  registry: "fixture",
  source: `https://github.com/example/${name}`,
  installedSource: `https://github.com/example/${name}`,
  hasConnector: true,
  skillCount: 0,
  ...extra,
});
it("presents one managed brand and attaches matching plugin skills", () => {
  const branded = plugin("fixture-app", { skillCount: 2 });
  const result = mergeIntegrationCatalog([app], [branded, plugin("other")]);
  expect(result.connectors.map((row) => row.id)).toEqual(["other"]);
  expect(result.pluginForApp.get(catalogItemKey(app))).toBe(branded);
  expect(result.skillPacks).toEqual([branded]);
});
it("keeps pure skill packs in Skills and connector-only managed duplicates out of both lists", () => {
  const result = mergeIntegrationCatalog(
    [app],
    [plugin("fixture-app"), plugin("guide", { hasConnector: false, skillCount: 1 })],
  );
  expect(result.connectors).toEqual([]);
  expect(result.pluginForApp.size).toBe(0);
  expect(result.skillPacks.map((row) => row.name)).toEqual(["guide"]);
});
it("never merges unrelated brands through an empty normalized Unicode name", () => {
  expect(
    managedAppFor(plugin("技能", { displayName: "技能" }), [{ slug: "应用", name: "应用" }]),
  ).toBeUndefined();
});
it("makes plugin skills searchable through the managed brand and its category", () => {
  const branded = plugin("fixture-app", {
    skillCount: 1,
    description: "Prepare project plans",
    category: "productivity",
  });
  const rows = browseIntegrationCatalog([app], [branded], "project", "productivity");
  expect(rows).toEqual([{ kind: "managed", item: app, plugin: branded }]);
  expect(browseIntegrationCatalog([app], [branded], "", "finance")).toEqual([]);
});
it("orders managed name prefixes, plugin matches, then weaker managed matches", () => {
  const later = { ...app, slug: "later", name: "Myfixture" };
  const rows = browseIntegrationCatalog([later, app], [plugin("fixture-plugin")], "fixture");
  expect(rows.map((row) => (row.kind === "managed" ? row.item.name : row.plugin.name))).toEqual([
    "Fixture App",
    "fixture-plugin",
    "Myfixture",
  ]);
});
it("retains unmatched plugin connectors when the managed catalog is empty", () => {
  const rows = browseIntegrationCatalog(
    [],
    [plugin("connector"), plugin("guide", { hasConnector: false, skillCount: 1 })],
    "",
  );
  expect(rows.map((row) => row.kind === "plugin" && row.plugin.name)).toEqual(["connector"]);
});
it.each(["catalogLoaded", "pluginsLoaded"] as const)(
  "does not claim an empty result before %s",
  (field) => {
    expect(
      integrationCatalogsReady({
        catalogLoaded: true,
        catalogFailed: false,
        pluginsLoaded: true,
        pluginsUnavailable: false,
        [field]: false,
      }),
    ).toBe(false);
  },
);
it.each(["catalogFailed", "pluginsUnavailable"] as const)(
  "does not claim an empty result while %s",
  (field) => {
    expect(
      integrationCatalogsReady({
        catalogLoaded: true,
        catalogFailed: false,
        pluginsLoaded: true,
        pluginsUnavailable: false,
        [field]: true,
      }),
    ).toBe(false);
  },
);
it("knows when both discovery sources are complete", () => {
  expect(
    integrationCatalogsReady({
      catalogLoaded: true,
      catalogFailed: false,
      pluginsLoaded: true,
      pluginsUnavailable: false,
    }),
  ).toBe(true);
});

const account = (
  displayName: string,
  status: "connected" | "pending" | "revoked" = "connected",
) => ({
  id: displayName,
  capabilities: [],
  createdAt: "2026-11-01T00:00:00Z",
  connectorId: app.connectorId,
  provider: app.slug,
  displayName,
  status,
});
it("keeps only active accounts for the exact managed connector", () => {
  const connected = account("One"),
    pending = account("Two", "pending");
  expect(
    catalogItemAccounts(
      [
        connected,
        pending,
        account("Old", "revoked"),
        { ...connected, connectorId: "other" },
        { ...connected, provider: "other" },
      ],
      app,
    ),
  ).toEqual([connected, pending]);
});
it("starts with the app name and reserves pending account labels", () => {
  expect(nextCatalogAccountLabel(app, [])).toBe(app.name);
  expect(nextCatalogAccountLabel(app, [account(app.name, "pending")])).toBe(`${app.name} 2`);
  expect(
    nextCatalogAccountLabel(app, [
      account(app.name),
      account(`${app.name} 2`, "pending"),
      account(`${app.name} 3`, "pending"),
    ]),
  ).toBe(`${app.name} 4`);
});
it("preserves connected account numbering and ignores revoked or unrelated labels", () => {
  expect(
    nextCatalogAccountLabel(app, [account("Personal"), account(`${app.name} 2`, "revoked")]),
  ).toBe(`${app.name} 2`);
  expect(nextCatalogAccountLabel(app, [{ ...account(app.name), connectorId: "other" }])).toBe(
    app.name,
  );
});

it("matches non-Latin brands without merging unrelated names", () => {
  const app = { slug: "应用", name: "应用" };
  expect(managedAppFor({ name: "应用", displayName: "应用" }, [app])).toBe(app);
  expect(managedAppFor({ name: "技能", displayName: "技能" }, [app])).toBeUndefined();
});
