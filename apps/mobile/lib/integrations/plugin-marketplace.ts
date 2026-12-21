import type {
  CapabilityInstall,
  ConnectionCatalogItem,
  McpServer,
  PluginMarketplaceEntry,
  PluginPart,
  PluginPreview,
} from "@rakazo/contracts";

import { PluginPreviewSchema } from "@rakazo/contracts";
import { installedPluginParts, installedPluginSelection, pluginSite } from "@rakazo/core";

import { Linking } from "react-native";

import type { ApiRequestContext } from "../api/api";

import { captureApiRequestContext, rpc } from "../api/api";
import { errorText } from "../api/user-error";
import { mobileRequestOwner } from "../api-request-owner";
import { t } from "../i18n/i18n";
import { loadLastBotId } from "../inbox/last-bot";

type Selection = {
  source: string;
  installedSource: string;
  name: string;
};

export type MarketplaceSnapshot = {
  catalog: PluginMarketplaceEntry[];
  installs: CapabilityInstall[];
  servers: McpServer[];
  assigned: string[];
  connected: string[];
  botId: string;
  selection: Selection | null;
  preview: PluginPreview | null;
  recipe: {
    name: string;
    content: string | null;
  } | null;
  unavailable: boolean;
  loading: boolean;
  previewLoading: boolean;
  pending: boolean;
  error: string | null;
  reload: boolean;
};

/** One focused native screen owns one fixed server/session/Space request context. */
export class PluginMarketplaceController {
  private readonly abort = new AbortController();
  private context: Promise<ApiRequestContext> | undefined;
  private readonly listeners = new Set<() => void>();
  private previewRequest: AbortController | null = null;
  private previewGeneration = 0;
  private recipeGeneration = 0;
  private refreshGeneration = 0;
  private loadGeneration = 0;
  private snapshot: MarketplaceSnapshot = {
    catalog: [],
    installs: [],
    servers: [],
    assigned: [],
    connected: [],
    botId: "",
    selection: null,
    preview: null,
    recipe: null,
    unavailable: false,
    loading: true,
    previewLoading: false,
    pending: false,
    error: null,
    reload: false,
  };
  constructor(private readonly owner = mobileRequestOwner()) {}
  current = () => !this.abort.signal.aborted && mobileRequestOwner() === this.owner;
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  dispose() {
    this.abort.abort();
    this.previewRequest?.abort();
    this.listeners.clear();
  }
  private update(patch: Partial<MarketplaceSnapshot>) {
    if (!this.current()) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private async call<T>(
    procedure: string,
    input: unknown = {},
    signal = this.abort.signal,
  ): Promise<T> {
    if (!this.current() || signal.aborted) throw new Error(t("Could not load plugins"));
    if (!this.context) this.context = captureApiRequestContext();
    const contextAttempt = this.context;
    let requestContext: ApiRequestContext;
    try {
      requestContext = await contextAttempt;
    } catch (cause) {
      if (this.context === contextAttempt) this.context = undefined;
      throw cause;
    }
    if (!this.current() || signal.aborted) throw new Error(t("Could not load plugins"));
    return rpc<T>(procedure, input, { requestContext, signal, skipSpaceAuthRecovery: true });
  }
  get install() {
    const { selection, preview, installs } = this.snapshot;
    return selection
      ? installs.find(
          (row) =>
            row.source === selection.installedSource || row.source === preview?.installedSource,
        )
      : undefined;
  }
  get detail(): PluginPreview | null {
    const saved = this.install ? PluginPreviewSchema.safeParse(this.install.config) : null;
    return saved?.success ? saved.data : this.snapshot.preview;
  }
  get parts(): PluginPart[] {
    return this.install ? installedPluginParts(this.install.config) : [];
  }
  private async refresh() {
    const ticket = ++this.refreshGeneration;
    const { botId } = this.snapshot;
    const [installs, servers, assignments] = await Promise.all([
      this.call<CapabilityInstall[]>("capabilities/list"),
      this.call<McpServer[]>("mcp/servers/list"),
      botId
        ? this.call<
            {
              serverId: string;
            }[]
          >("mcp/assignments/list", { botId })
        : Promise.resolve([]),
    ]);
    if (ticket !== this.refreshGeneration) return;
    this.update({
      installs: installs.filter((row) => row.kind === "plugin"),
      servers,
      assigned: assignments.map((row) => row.serverId),
    });
  }
  async load() {
    if (!this.current() || this.snapshot.pending) return;
    const ticket = ++this.loadGeneration;
    this.update({ loading: true, pending: true, error: null });
    try {
      const botId = await loadLastBotId();
      if (!this.current()) return;
      this.update({ botId: botId ?? "" });
      await Promise.all([
        this.refresh(),
        this.call<{
          entries: PluginMarketplaceEntry[];
          unavailableRegistries: string[];
        }>("marketplace/catalog", { query: "" }).then((catalog) => {
          if (ticket === this.loadGeneration)
            this.update({
              catalog: catalog.entries,
              unavailable: catalog.unavailableRegistries.length > 0,
            });
        }),
      ]);
      this.update({ reload: false });
    } catch (cause) {
      this.update({ error: errorText(cause, t("Could not load plugins")), reload: true });
    } finally {
      this.update({ loading: false, pending: false });
    }
  }
  close() {
    if (!this.current() || this.snapshot.pending) return;
    this.previewRequest?.abort();
    this.previewGeneration++;
    this.recipeGeneration++;
    this.update({
      selection: null,
      preview: null,
      recipe: null,
      error: null,
      previewLoading: false,
    });
  }
  async open(selection: Selection) {
    if (!this.current() || this.snapshot.pending) return;
    this.previewRequest?.abort();
    const attempt = new AbortController();
    this.previewRequest = attempt;
    const ticket = ++this.previewGeneration;
    this.recipeGeneration++;
    this.update({ selection, preview: null, recipe: null, error: null });
    if (this.install && PluginPreviewSchema.safeParse(this.install.config).success) {
      this.update({ previewLoading: false });
      return;
    }
    this.update({ previewLoading: true });
    try {
      const preview = await this.call<PluginPreview>(
        "capabilities/pluginPreview",
        { source: selection.source },
        attempt.signal,
      );
      if (ticket === this.previewGeneration && !attempt.signal.aborted)
        this.update({
          preview,
          selection: {
            ...selection,
            installedSource: preview.installedSource ?? selection.installedSource,
          },
        });
    } catch (cause) {
      if (ticket === this.previewGeneration && !attempt.signal.aborted)
        this.update({ error: errorText(cause, t("Could not preview plugin")) });
    } finally {
      if (ticket === this.previewGeneration) this.update({ previewLoading: false });
    }
  }
  async setParts(parts: PluginPart[]) {
    const { pending, reload, preview } = this.snapshot;
    const install = this.install;
    const detail = this.detail;
    if (!this.current() || pending || reload || !detail || (!install && !preview?.pinnedSource))
      return;
    this.recipeGeneration++;
    this.update({ pending: true, error: null, recipe: null });
    let committed = false;
    try {
      if (install) await this.call("capabilities/pluginParts", { id: install.id, parts });
      else
        await this.call("capabilities/install", {
          kind: "plugin",
          name: detail.name,
          source: preview!.pinnedSource!,
          pluginDigest: detail.digest,
          pluginParts: parts,
          config: {},
        });
      committed = true;
      if (!this.current()) return;
      await this.refresh();
      this.update({ reload: false, preview: null, ...(!parts.length ? { selection: null } : {}) });
    } catch (cause) {
      this.update({
        error: errorText(
          cause,
          committed ? t("Could not refresh plugins") : t("Could not update plugin"),
        ),
        reload: true,
        ...(!committed && !install ? { preview: null } : {}),
      });
    } finally {
      this.update({ pending: false });
    }
  }
  async readSkill(name: string) {
    if (!this.current() || !this.install || this.snapshot.pending) return;
    const ticket = ++this.recipeGeneration;
    if (this.snapshot.recipe?.name === name) {
      this.update({ recipe: null });
      return;
    }
    this.update({ recipe: { name, content: null }, error: null });
    try {
      const entries =
        await this.call<
          {
            id: string;
            name: string;
            source: string;
          }[]
        >("agentSkills/list");
      if (!this.current() || ticket !== this.recipeGeneration) return;
      const entry = entries.find(
        (row) => row.source === "plugin" && row.name.toLowerCase() === name.toLowerCase(),
      );
      if (!entry) throw new Error(t("Could not load skill"));
      const skill = await this.call<{
        content: string;
      }>("agentSkills/get", { skillId: entry.id });
      if (ticket === this.recipeGeneration)
        this.update({ recipe: { name, content: skill.content } });
    } catch (cause) {
      if (ticket === this.recipeGeneration)
        this.update({ recipe: null, error: errorText(cause, t("Could not load skill")) });
    }
  }
  async signIn(server: McpServer) {
    if (!this.current() || this.snapshot.pending || this.snapshot.reload) return;
    this.update({ pending: true, error: null });
    try {
      const setup = await this.call<{
        webUrl: string;
      }>("integrationSetup/get");
      if (!this.current()) return;
      const started = await this.call<{
        status: string;
        authorizationUrl?: string;
      }>("mcp/oauth/begin", {
        serverId: server.id,
        redirectUri: new URL("/mcp/oauth/callback", setup.webUrl).toString(),
      });
      if (!this.current()) return;
      if (started.status === "authorization_required") {
        const url = new URL(started.authorizationUrl!);
        if (url.protocol !== "https:" && url.protocol !== "http:")
          throw new Error(t("Could not sign in"));
        await Linking.openURL(url.href);
      } else {
        this.update({ connected: [...this.snapshot.connected, server.id] });
        await this.refresh();
      }
    } catch (cause) {
      this.update({ error: errorText(cause, t("Could not sign in")) });
    } finally {
      this.update({ pending: false });
    }
  }
  async enable(server: McpServer) {
    const { botId, pending, reload } = this.snapshot;
    if (!this.current() || pending || reload || !botId) return;
    this.update({ pending: true, error: null });
    try {
      await this.call("mcp/assignments/approve", { botId, serverId: server.id });
      if (this.current()) await this.refresh();
    } catch (cause) {
      this.update({ error: errorText(cause, t("Could not enable tools")) });
    } finally {
      this.update({ pending: false });
    }
  }
}

export function pluginSourceHref(source: string, sha: string): string | null {
  try {
    const [base, subdir] = source.split("#");
    const url = new URL(base!.replace(/@[a-f0-9]{40}$/, ""));
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.username ||
      url.password ||
      !/^[a-f0-9]{40}$/.test(sha)
    )
      return null;
    return `${url.origin}${url.pathname}/tree/${sha}${subdir ? `/${subdir.split("/").map(encodeURIComponent).join("/")}` : ""}`;
  } catch {
    return null;
  }
}

/** What the plugin screen needs, from a catalog entry or a pasted GitHub URL. */
export type PluginParams = {
  source: string;
  installedSource: string;
  installId?: string;
  organization?: "1";
  name: string;
  description?: string;
  logo?: string;
  site?: string;
  managedConnectorId?: string;
  managedSlug?: string;
  /** "1" when opened from Skills: only the plugin's skills are added there. */
  skillsOnly?: string;
};

export function pluginParams(entry: PluginMarketplaceEntry): PluginParams {
  const site = pluginSite(entry);
  return {
    source: entry.source,
    installedSource: entry.installedSource,
    name: entry.displayName,
    ...(entry.description ? { description: entry.description } : {}),
    ...(entry.logo ? { logo: entry.logo } : {}),
    ...(site ? { site } : {}),
  };
}

export function gitImportParams(url: string): PluginParams {
  const source = url.trim().replace(/\/$/, "");
  return { source, installedSource: source, name: source.split("/").pop() || source };
}

/** The plugin screen connects this managed app instead of the plugin's own connector. */
export function managedPluginParams(
  entry: PluginMarketplaceEntry,
  app: ConnectionCatalogItem,
): PluginParams {
  return {
    ...pluginParams(entry),
    name: app.name,
    ...(app.logo ? { logo: app.logo } : {}),
    managedConnectorId: app.connectorId,
    managedSlug: app.slug,
  };
}

export function hasPluginConnector(install: CapabilityInstall): boolean {
  return installedPluginParts(install.config).includes("connector");
}

/**
 * Where a plugin's source can be read: its repository, or the pinned subfolder in it. Null when
 * the source is not a web address, such as a bare name, so there is nothing to open.
 */
export function sourceHref(source: string, sha: string | undefined): string | null {
  const [repo = "", subdir] = source.split("#");
  if (!/^https?:\/\//i.test(repo)) return null;
  return subdir ? `${repo}/tree/${sha ?? "HEAD"}/${subdir}` : repo;
}

export function installedPluginParams(
  install: CapabilityInstall,
  entries: readonly PluginMarketplaceEntry[],
): PluginParams {
  const { organization, ...selection } = installedPluginSelection(install, entries);
  return { ...selection, ...(organization ? { organization: "1" } : {}) };
}
