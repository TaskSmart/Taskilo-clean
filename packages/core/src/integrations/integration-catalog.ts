import type {
  CapabilityInstall,
  ConnectionCatalogItem,
  IntegrationCatalogResult,
  IntegrationCatalogSurface,
  McpServer,
  McpSourcePreset,
  PluginMarketplaceEntry,
} from "@rakazo/contracts";
import {
  CATALOG_SEARCH_QUERY_MAX_LENGTH,
  CATALOG_SEARCH_QUERY_MIN_LENGTH,
  isLoopbackHost,
  McpRemoteEndpointSchema,
} from "@rakazo/contracts";
import { catalogItemKey } from "./connection-catalog.js";
import { FEATURED_CONNECTOR_LABELS } from "./featured-connectors.js";
import {
  comparePlugins,
  managedAppFor,
  matchesPluginQuery,
  matchesWordPrefixes,
  pluginCategory,
} from "./plugin-catalog.js";

type SourcePreset = Omit<McpSourcePreset, "logo"> & {
  logoPath?: string;
  /** Web origins the service accepts sign-in from, besides this machine. Omitted: any. */
  signInOrigins?: readonly string[];
};

const GITHUB_SOURCE = {
  id: "github",
  name: "GitHub",
  logoPath: "/assets/integration-logos/github.png",
  url: "https://api.githubcopilot.com/mcp/readonly",
  featured: true,
  credentialHelpUrl: "https://github.com/settings/personal-access-tokens/new",
} satisfies SourcePreset;

/** Decorative app logos for the Connect apps shortcut when the catalog supplies none. */
export const CONNECT_APPS_PREVIEW_MARKS = [
  { name: FEATURED_CONNECTOR_LABELS.gmail, logo: "/assets/integration-logos/gmail.svg" },
  { name: GITHUB_SOURCE.name, logo: GITHUB_SOURCE.logoPath },
  {
    name: FEATURED_CONNECTOR_LABELS["google-calendar"],
    logo: "/assets/integration-logos/google-calendar.svg",
  },
] as const;

/** MCP services offered as one-step sources. A preset with a URL always connects there. */
export const MCP_SOURCE_PRESETS: SourcePreset[] = [
  GITHUB_SOURCE,
  {
    id: "linear",
    name: "Linear",
    logoPath: "/assets/integration-logos/linear.png",
    url: "https://mcp.linear.app/mcp",
    signIn: true,
    featured: true,
  },
  {
    id: "notion",
    name: "Notion",
    logoPath: "/assets/integration-logos/notion.png",
    url: "https://mcp.notion.com/mcp",
    signIn: true,
    featured: true,
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    logoPath: "/assets/integration-logos/deepwiki.png",
    url: "https://mcp.deepwiki.com/mcp",
    noAuthentication: true,
    featured: true,
  },
  {
    id: "exa",
    name: "Exa",
    logoPath: "/assets/integration-logos/exa.png",
    url: "https://mcp.exa.ai/mcp",
    noAuthentication: true,
    featured: true,
  },
  {
    id: "hugging-face",
    name: "Hugging Face",
    logoPath: "/assets/integration-logos/hugging-face.png",
    url: "https://huggingface.co/mcp",
    noAuthentication: true,
    featured: true,
  },
  {
    id: "microsoft-learn",
    name: "Microsoft Learn",
    logoPath: "/assets/integration-logos/microsoft-learn.png",
    url: "https://learn.microsoft.com/api/mcp",
    noAuthentication: true,
    featured: true,
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    logoPath: "/assets/integration-logos/cloudflare-docs.png",
    url: "https://docs.mcp.cloudflare.com/mcp",
    noAuthentication: true,
    featured: true,
  },
  {
    id: "zapier",
    name: "Zapier",
    logoPath: "/assets/integration-logos/zapier.png",
    url: "https://mcp.zapier.com/api/v1/connect",
    credentialHelpUrl:
      "https://docs.zapier.com/mcp/get-started/connect/other#connect-with-a-connection-token",
  },
  {
    id: "postiz",
    name: "Postiz",
    logoPath: "/assets/integration-logos/postiz.png",
    url: "https://api.postiz.com/mcp-oauth-dynamic",
    signIn: true,
    signInOrigins: ["https://app.rakazo.com"],
  },
  // A self-hosted Executor serves the same endpoint at its own origin, so the URL stays editable.
  {
    id: "executor",
    name: "Executor",
    logoPath: "/assets/integration-logos/executor.png",
    defaultUrl: "https://mcp.executor.sh/mcp",
    signIn: true,
  },
];

export function mcpSourcePresetAuth(preset: McpSourcePreset | null): "oauth" | "bearer" | "none" {
  if (!preset || preset.noAuthentication) return "none";
  return preset.signIn ? "oauth" : "bearer";
}

/** The presets a deployment at `webOrigin` can connect. */
export function mcpSourcePresetsFor(webOrigin: string): McpSourcePreset[] {
  const { origin, hostname } = new URL(webOrigin);
  return MCP_SOURCE_PRESETS.flatMap(({ signInOrigins, logoPath, ...preset }) => {
    if (signInOrigins && !signInOrigins.includes(origin) && !isLoopbackHost(hostname)) return [];
    return [logoPath ? { ...preset, logo: new URL(logoPath, origin).href } : preset];
  });
}

export type SignInMcpServer = { name: string; endpoint: string };

/** Remote MCP servers a person can connect by signing in, without pasting a key first. */
export function signInMcpServers(results: readonly IntegrationCatalogResult[]): SignInMcpServer[] {
  return catalogMcpServers(results, { signInOnly: true }).map(({ name, source }) => ({
    name,
    endpoint: source,
  }));
}

export type CatalogMcpServer = {
  name: string;
  source: string;
  auth: IntegrationCatalogSurface["auth"];
};

export function catalogMcpServers(
  results: readonly IntegrationCatalogResult[],
  {
    signInOnly = false,
    excludedNames = [],
  }: { signInOnly?: boolean; excludedNames?: readonly string[] } = {},
): CatalogMcpServer[] {
  const excluded = new Set(excludedNames.map((name) => name.toLowerCase()));
  const servers = new Map<string, CatalogMcpServer>();
  for (const { name, surfaces } of results) {
    if (excluded.has(name.toLowerCase())) continue;
    for (const { kind, source, auth } of surfaces) {
      if (kind !== "mcp" || !source?.startsWith("https://")) continue;
      if (!McpRemoteEndpointSchema.safeParse(source).success || servers.has(source)) continue;
      if (signInOnly && (auth?.type === "bearer" || auth?.type === "header")) continue;
      if (auth?.type === "header" && !auth.headerName) continue;
      servers.set(source, { name, source, auth });
    }
  }
  return [...servers.values()];
}

/** Featured presets while browsing, and every preset whose name matches a search. */
export function browseMcpPresets(presets: readonly McpSourcePreset[], query: string) {
  const term = query.trim().toLowerCase();
  return presets.filter((preset) =>
    term ? preset.name.toLowerCase().includes(term) : preset.featured,
  );
}

/** Addresses already added through either of the remote MCP connection flows. */
export function addedMcpEndpoints(
  sources: readonly Pick<CapabilityInstall, "kind" | "source">[],
  servers: readonly Pick<McpServer, "endpoint">[],
): Set<string> {
  return new Set([
    ...sources.filter(({ kind }) => kind === "mcp").map(({ source }) => source),
    ...servers.map(({ endpoint }) => endpoint).filter((endpoint) => endpoint !== null),
  ]);
}

export function publicMcpCatalogQuery(value: string, requestedQuery: string | null) {
  const query = value.trim();
  const eligible =
    query.length >= CATALOG_SEARCH_QUERY_MIN_LENGTH &&
    query.length <= CATALOG_SEARCH_QUERY_MAX_LENGTH;
  return {
    input: { query, usePublicCatalog: true },
    eligible,
    requested: eligible && requestedQuery === query,
  };
}

/** One search/category order for web and native, with app name prefixes first. */
export function browseIntegrationCatalog(
  apps: readonly ConnectionCatalogItem[],
  entries: readonly PluginMarketplaceEntry[],
  query: string,
  category = "",
  categoryLabel: (name: string) => string = (name) => name,
): IntegrationBrowseRow[] {
  const { connectors, pluginForApp } = mergeIntegrationCatalog(apps, entries);
  const inCategory = (entry: PluginMarketplaceEntry) =>
    !category || (pluginCategory(entry) ?? "other") === category;
  const managed = apps.flatMap((item): IntegrationBrowseRow[] => {
    const plugin = pluginForApp.get(catalogItemKey(item));
    if (category && (!plugin || !inCategory(plugin))) return [];
    const plainMatch =
      !query.trim() ||
      `${item.name} ${item.slug} ${item.connectorId}`
        .toLowerCase()
        .includes(query.trim().toLowerCase());
    if (
      !plainMatch &&
      !(
        plugin &&
        matchesPluginQuery(plugin, query, categoryLabel(pluginCategory(plugin) ?? "other"))
      )
    )
      return [];
    return [{ kind: "managed", item, plugin }];
  });
  const plugins: IntegrationBrowseRow[] = connectors
    .filter(
      (entry) =>
        inCategory(entry) &&
        matchesPluginQuery(entry, query, categoryLabel(pluginCategory(entry) ?? "other")),
    )
    .map((plugin) => ({ kind: "plugin", plugin }));
  if (!query.trim()) return [...managed, ...plugins];
  const strong = managed.filter(
    (row) => row.kind === "managed" && matchesWordPrefixes(row.item.name, query),
  );
  const weak = managed.filter(
    (row) => row.kind === "managed" && !matchesWordPrefixes(row.item.name, query),
  );
  return [...strong, ...plugins, ...weak];
}

/** A managed brand owns its connection flow; matching plugin skills remain discoverable. */
export function mergeIntegrationCatalog(
  apps: readonly ConnectionCatalogItem[],
  entries: readonly PluginMarketplaceEntry[],
) {
  const pluginForApp = new Map<string, PluginMarketplaceEntry>();
  const connectors: PluginMarketplaceEntry[] = [];
  const skillPacks = entries.filter((entry) => entry.skillCount > 0).sort(comparePlugins);
  for (const entry of [...entries].sort(comparePlugins)) {
    const app = managedAppFor(entry, apps);
    if (app) {
      const key = catalogItemKey(app);
      if (entry.skillCount > 0 && !pluginForApp.has(key)) pluginForApp.set(key, entry);
    } else if (entry.hasConnector) connectors.push(entry);
  }
  return { connectors, pluginForApp, skillPacks };
}

export type IntegrationBrowseRow =
  | { kind: "managed"; item: ConnectionCatalogItem; plugin?: PluginMarketplaceEntry }
  | { kind: "plugin"; plugin: PluginMarketplaceEntry };
