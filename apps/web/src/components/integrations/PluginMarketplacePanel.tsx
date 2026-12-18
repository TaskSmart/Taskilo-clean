import { Trans, useLingui } from "@lingui/react/macro";
import type {
  CapabilityInstall,
  McpServer,
  PluginMarketplaceEntry,
  PluginPart,
  PluginPreview,
} from "@rakazo/contracts";
import { PluginPreviewSchema, submitPluginUrl } from "@rakazo/contracts";
import {
  CONNECTION_CATALOG_PAGE_SIZE,
  installedPluginParts,
  matchesPluginQuery,
  matchesWordPrefixes,
  PLUGIN_CATEGORIES,
  pluginCategory,
} from "@rakazo/core";
import { Button, Input, OptionSelect, Spinner } from "@rakazo/ui-web";
import { ArrowLeft, ArrowUpRight, FileText, Plug } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { authClient } from "../../lib/auth/auth";
import { connectMcpOauth } from "../../lib/integrations/mcp-connect";
import { useSave } from "../../lib/query/query";
import {
  currentSpaceSelectionGeneration,
  rpc,
  selectedSpaceId,
  subscribeSpaceSelection,
} from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";

type Selection = { source: string; installedSource: string; name: string };
type Props = {
  activeBotId?: string;
  onOpenMcp?: () => void;
  onChanged?: () => Promise<unknown>;
  initialSelection?: Selection;
  skillsOnly?: boolean;
  onBack?: () => void;
};

/** Every action belongs to one session and one Space selection, including away-and-back changes. */
export function PluginMarketplacePanel(props: Props) {
  const session = authClient.useSession();
  const owner = `${session.data?.user.id ?? ""}/${session.data?.session.id ?? ""}`;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const generation = useSyncExternalStore(
    subscribeSpaceSelection,
    currentSpaceSelectionGeneration,
    () => 0,
  );
  if (session.isPending || !session.data) return null;
  return (
    <MarketplaceActions
      key={`${owner}/${generation}/${props.activeBotId ?? ""}`}
      {...props}
      generation={generation}
      ownsSession={() => ownerRef.current === owner}
    />
  );
}

function MarketplaceActions({
  activeBotId,
  onOpenMcp,
  onChanged,
  initialSelection,
  skillsOnly = false,
  onBack,
  generation,
  ownsSession,
}: Props & { generation: number; ownsSession: () => boolean }) {
  const { t } = useLingui();
  const controller = useRef(new AbortController());
  const ownsSessionRef = useRef(ownsSession);
  ownsSessionRef.current = ownsSession;
  const [spaceId] = useState(selectedSpaceId);
  const [origin] = useState(() => window.location.origin);
  const current = useCallback(
    () =>
      !controller.current.signal.aborted &&
      ownsSessionRef.current() &&
      currentSpaceSelectionGeneration() === generation &&
      selectedSpaceId() === spaceId &&
      window.location.origin === origin,
    [generation, spaceId, origin],
  );
  const sourceId = useId();

  const previewRequest = useRef<AbortController | null>(null);
  const previewGeneration = useRef(0);
  const refreshGeneration = useRef(0);
  const browseGeneration = useRef(0);
  const recipeGeneration = useRef(0);
  const [catalog, setCatalog] = useState<PluginMarketplaceEntry[]>([]);
  const [installs, setInstalls] = useState<CapabilityInstall[]>([]);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [connected, setConnected] = useState(new Set<string>());
  const [assigned, setAssigned] = useState(new Set<string>());
  const [unavailable, setUnavailable] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  const [category, setCategory] = useState("");
  const [source, setSource] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [preview, setPreview] = useState<PluginPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  type PluginAction =
    | { kind: "mutate"; next: PluginPart[] }
    | { kind: "reload" }
    | { kind: "enable" | "signIn"; server: McpServer };
  const { pending, run } = useSave({
    save: async (action: PluginAction, client) => {
      if (action.kind === "mutate") return updateParts(action.next, client);
      if (action.kind === "reload") return refreshCatalog();
      if (action.kind === "enable") return enableTools(action.server, client);
      return connectServer(action.server);
    },
  });
  function mutate(next: PluginPart[]) {
    run({ kind: "mutate", next });
  }
  function reloadData() {
    run({ kind: "reload" });
  }
  function signIn(server: McpServer) {
    run({ kind: "signIn", server });
  }
  function enable(server: McpServer) {
    run({ kind: "enable", server });
  }
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(false);
  const [confirm, setConfirm] = useState<PluginPart | "all" | null>(null);
  const [recipe, setRecipe] = useState<{ name: string; content: string | null } | null>(null);
  const options = () => ({ signal: controller.current.signal, context: { spaceId } });

  async function refresh() {
    const attempt = controller.current;
    const ticket = ++refreshGeneration.current;
    const [rows, mcp, assignments] = await Promise.all([
      rpc.capabilities.list(undefined, options()),
      rpc.mcp.servers.list(undefined, options()),
      activeBotId
        ? rpc.mcp.assignments.list({ botId: activeBotId }, options())
        : Promise.resolve([]),
    ]);
    if (!current() || attempt.signal.aborted || ticket !== refreshGeneration.current) return;
    setInstalls(rows.filter((row) => row.kind === "plugin"));
    setServers(mcp);
    setAssigned(new Set(assignments.map((row) => row.serverId)));
  }
  async function browse() {
    const attempt = controller.current;
    const ticket = ++browseGeneration.current;
    const result = await rpc.marketplace.catalog({ query: "" }, options());
    if (current() && !attempt.signal.aborted && ticket === browseGeneration.current) {
      setCatalog(result.entries);
      setUnavailable(result.unavailableRegistries.length > 0);
    }
  }
  useEffect(() => {
    const attempt = new AbortController();
    controller.current = attempt;
    setLoading(true);
    void Promise.all([refresh(), initialSelection ? Promise.resolve() : browse()])
      .then(() => {
        if (current() && !attempt.signal.aborted) {
          setReload(false);
          if (initialSelection) void open(initialSelection);
        }
      })
      .catch((cause: unknown) => {
        if (current() && !attempt.signal.aborted) {
          setError(errorText(cause, t`Could not load plugins`));
          setReload(true);
        }
      })
      .finally(() => {
        if (current() && !attempt.signal.aborted) setLoading(false);
      });
    return () => {
      attempt.abort();
      previewRequest.current?.abort();
    };
  }, []);

  function closeDetail() {
    if (pending || !current()) return;
    if (initialSelection && onBack) {
      onBack();
      return;
    }
    previewRequest.current?.abort();
    previewGeneration.current++;
    recipeGeneration.current++;
    setSelection(null);
    setPreview(null);
    setRecipe(null);
    setError(null);
    setConfirm(null);
    setPreviewLoading(false);
  }
  async function open(next: Selection) {
    if (pending || !current()) return;
    previewRequest.current?.abort();
    const attempt = new AbortController();
    previewRequest.current = attempt;
    const ticket = ++previewGeneration.current;
    recipeGeneration.current++;
    setSelection(next);
    setPreview(null);
    setRecipe(null);
    setConfirm(null);
    setError(null);
    const saved = installs.find((row) => row.source === next.installedSource);
    if (saved && PluginPreviewSchema.safeParse(saved.config).success) {
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    try {
      const result = await rpc.capabilities.pluginPreview(
        { source: next.source },
        {
          signal: AbortSignal.any([attempt.signal, controller.current.signal]),
          context: { spaceId },
        },
      );
      if (current() && !attempt.signal.aborted && ticket === previewGeneration.current) {
        setSelection({ ...next, installedSource: result.installedSource ?? next.installedSource });
        setPreview(result);
      }
    } catch (cause) {
      if (current() && !attempt.signal.aborted && ticket === previewGeneration.current)
        setError(errorText(cause, t`Could not preview plugin`));
    } finally {
      if (current() && ticket === previewGeneration.current) setPreviewLoading(false);
    }
  }
  const install = selection
    ? installs.find(
        (row) =>
          row.source === selection.installedSource || row.source === preview?.installedSource,
      )
    : undefined;
  const saved = install ? PluginPreviewSchema.safeParse(install.config) : null;
  const detail = saved?.success ? saved.data : preview;
  const parts = install ? installedPluginParts(install.config) : [];
  const ownedServers = install ? servers.filter((server) => server.installId === install.id) : [];

  async function updateParts(next: PluginPart[], client: typeof rpc) {
    if (pending || !current() || reload || !detail || (!install && !preview?.pinnedSource)) return;

    setError(null);
    setConfirm(null);
    recipeGeneration.current++;
    setRecipe(null);
    let committed = false;
    try {
      if (install)
        await client.capabilities.pluginParts({ id: install.id, parts: next }, options());
      else
        await client.capabilities.install(
          {
            kind: "plugin",
            name: detail.name,
            source: preview!.pinnedSource!,
            pluginDigest: detail.digest,
            pluginParts: next,
            config: {},
          },
          options(),
        );
      committed = true;
      if (!current()) return;
      // A failed refresh must never repeat the committed installation.
      await refresh();
      if (current()) {
        setReload(false);
        setPreview(null);
        if (!next.length) {
          if (initialSelection && onBack) onBack();
          else setSelection(null);
        }
        await onChanged?.();
      }
    } catch (cause) {
      if (current()) {
        setError(
          errorText(cause, committed ? t`Could not refresh plugins` : t`Could not update plugin`),
        );
        setReload(true);
        if (!committed && !install) setPreview(null);
      }
    }
  }
  async function refreshCatalog() {
    if (pending || !current()) return;

    setError(null);
    try {
      await Promise.all([refresh(), browse()]);
      if (current()) {
        setReload(false);
        await onChanged?.();
      }
    } catch (cause) {
      if (current()) setError(errorText(cause, t`Could not refresh plugins`));
    }
  }
  async function connectServer(server: McpServer) {
    if (pending || !current() || reload) return;

    setError(null);
    try {
      const result = await connectMcpOauth(server.id, {
        signal: controller.current.signal,
        current,
        spaceId,
      });
      if (current() && result !== "cancelled") {
        setConnected((previous) => new Set([...previous, server.id]));
        await refresh();
      }
    } catch (cause) {
      if (current()) setError(errorText(cause, t`Could not sign in`));
    }
  }
  async function enableTools(server: McpServer, client: typeof rpc) {
    if (pending || !current() || reload || !activeBotId) return;

    setError(null);
    try {
      await client.mcp.assignments.approve({ botId: activeBotId, serverId: server.id }, options());
      if (current()) await refresh();
    } catch (cause) {
      if (current()) setError(errorText(cause, t`Could not enable tools`));
    }
  }
  async function readSkill(name: string) {
    if (!current() || !install) return;
    const ticket = ++recipeGeneration.current;
    if (recipe?.name === name) {
      setRecipe(null);
      return;
    }
    setRecipe({ name, content: null });
    setError(null);
    try {
      const entry = (await rpc.agentSkills.list(undefined, options())).find(
        (row) => row.source === "plugin" && row.name.toLowerCase() === name.toLowerCase(),
      );
      if (!current() || ticket !== recipeGeneration.current) return;
      if (!entry) throw new Error(t`Could not load skill`);
      const result = await rpc.agentSkills.get({ skillId: entry.id }, options());
      if (current() && ticket === recipeGeneration.current)
        setRecipe({ name, content: result.content });
    } catch (cause) {
      if (current() && ticket === recipeGeneration.current) {
        setRecipe(null);
        setError(errorText(cause, t`Could not load skill`));
      }
    }
  }
  const visibleInstalls = installs.filter(
    (row) =>
      (!skillsOnly || (Array.isArray(row.config.skills) && row.config.skills.length > 0)) &&
      (!query || matchesWordPrefixes(row.name, query)),
  );
  const categoryLabels = {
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
  };
  const visibleCatalog = catalog.filter((entry) => {
    const name = pluginCategory(entry);
    return (
      (!skillsOnly || entry.skillCount > 0) &&
      (!category || (category === "other" ? !name : name === category)) &&
      matchesPluginQuery(entry, query, name ? categoryLabels[name] : "")
    );
  });
  const toggle = (part: PluginPart) =>
    parts.includes(part) ? setConfirm(part) : void mutate([...parts, part]);

  return (
    <section className="space-y-5" aria-label={t`Plugin marketplace`}>
      {(!initialSelection && !skillsOnly) || reload ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!initialSelection && !skillsOnly ? (
            <h2 className="text-heading3 font-semibold">
              <Trans>Plugin marketplace</Trans>
            </h2>
          ) : null}
          {reload ? (
            <Button variant="outline" disabled={pending} onClick={() => void reloadData()}>
              <Trans>Reload</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 p-3 text-body text-destructive"
        >
          {error}
        </p>
      ) : null}
      {selection ? (
        <>
          <Button variant="ghost" disabled={pending} onClick={closeDetail}>
            <ArrowLeft size={16} />
            <Trans>Back</Trans>
          </Button>
          <div className="rounded-2xl border border-border p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="break-words text-heading2 font-semibold">
                {detail?.name ?? selection.name}
              </h3>
              {install && !skillsOnly ? (
                <Button
                  variant="outline"
                  disabled={pending || reload}
                  onClick={() => setConfirm("all")}
                >
                  <Trans>Remove plugin</Trans>
                </Button>
              ) : null}
            </div>
            {previewLoading ? <Spinner aria-label={t`Loading…`} /> : null}
            {!detail && !previewLoading ? (
              <Button variant="outline" disabled={pending} onClick={() => void open(selection)}>
                <Trans>Preview</Trans>
              </Button>
            ) : null}
            {detail ? (
              <>
                <p className="break-words text-body text-muted-foreground">{detail.description}</p>
                <div className="flex flex-wrap items-center gap-3 text-label text-muted-foreground">
                  <code>{detail.resolvedSha.slice(0, 12)}</code>
                  <a
                    className="inline-flex items-center gap-1 underline"
                    href={sourceLink(
                      preview?.installedSource ?? install?.source ?? selection.installedSource,
                      detail.resolvedSha,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Trans>View source</Trans>
                    <ArrowUpRight size={12} />
                  </a>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {!skillsOnly ? (
                    <div className="rounded-xl bg-muted/40 p-4 space-y-3">
                      <h4 className="flex items-center gap-2 font-medium">
                        <Plug size={16} />
                        <Trans>Tools</Trans>
                      </h4>
                      {detail.mcpServers.map((server) => (
                        <p key={server.name} className="break-all text-label text-muted-foreground">
                          {server.name}
                          <br />
                          {server.endpoint}
                        </p>
                      ))}
                      <Button
                        disabled={
                          pending ||
                          !detail.mcpServers.length ||
                          (!install && !preview?.pinnedSource) ||
                          reload
                        }
                        variant={parts.includes("connector") ? "outline" : "default"}
                        onClick={() => toggle("connector")}
                      >
                        {parts.includes("connector") ? (
                          <Trans>Remove tools</Trans>
                        ) : (
                          <Trans>Connect tools</Trans>
                        )}
                      </Button>
                    </div>
                  ) : null}
                  <div className="rounded-xl bg-muted/40 p-4 space-y-3">
                    <h4 className="flex items-center gap-2 font-medium">
                      <FileText size={16} />
                      <Trans>Skills</Trans>
                    </h4>
                    {detail.skills.map((skill) => (
                      <div key={skill.name}>
                        <p className="text-body font-medium">{skill.name}</p>
                        <p className="text-label text-muted-foreground">{skill.description}</p>
                        {skill.files?.length ? (
                          <ul className="mt-1 text-label text-muted-foreground">
                            {skill.files.map((path) => (
                              <li key={path} className="break-all">
                                {path}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {install && parts.includes("skills") ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void readSkill(skill.name)}
                          >
                            <Trans>View skill</Trans>
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    <Button
                      disabled={
                        pending ||
                        !detail.skills.length ||
                        (!install && !preview?.pinnedSource) ||
                        reload
                      }
                      variant={parts.includes("skills") ? "outline" : "default"}
                      onClick={() => toggle("skills")}
                    >
                      {parts.includes("skills") ? (
                        <Trans>Remove skills</Trans>
                      ) : (
                        <Trans>Add skills</Trans>
                      )}
                    </Button>
                  </div>
                </div>
                {detail.skipped.length || detail.builtinNames?.length ? (
                  <div className="rounded-xl border border-border p-3">
                    <p className="text-body font-medium">
                      <Trans>Not added</Trans>
                    </p>
                    <ul className="mt-1 space-y-1 text-label text-muted-foreground">
                      {detail.skipped.map((item, index) => (
                        <li key={`${item.name}/${index}`} className="break-words">
                          {item.name}: {item.reason}
                        </li>
                      ))}
                      {detail.builtinNames?.map((name) => (
                        <li key={name}>
                          {name} — <Trans>Built-in skill</Trans>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            ) : null}
            {confirm ? (
              <fieldset
                aria-label={t`Confirm removal`}
                className="flex flex-wrap gap-2 rounded-xl border border-border p-3"
              >
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() =>
                    void mutate(confirm === "all" ? [] : parts.filter((part) => part !== confirm))
                  }
                >
                  <Trans>Confirm removal</Trans>
                </Button>
                <Button variant="ghost" disabled={pending} onClick={() => setConfirm(null)}>
                  <Trans>Cancel</Trans>
                </Button>
              </fieldset>
            ) : null}
            {!skillsOnly &&
              ownedServers.map((server) => (
                <div
                  key={server.id}
                  className="flex flex-wrap items-center gap-2 border-t border-border pt-3"
                >
                  <p className="min-w-0 flex-1 break-words text-body">{server.name}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      pending ||
                      reload ||
                      connected.has(server.id) ||
                      server.oauthStatus === "connected"
                    }
                    onClick={() => void signIn(server)}
                  >
                    {connected.has(server.id) ? <Trans>Connected</Trans> : <Trans>Sign in</Trans>}
                  </Button>
                  {activeBotId ? (
                    <Button
                      size="sm"
                      disabled={pending || reload || assigned.has(server.id)}
                      onClick={() => void enable(server)}
                    >
                      {assigned.has(server.id) ? (
                        <Trans>Added</Trans>
                      ) : (
                        <Trans>Use in this bot</Trans>
                      )}
                    </Button>
                  ) : null}
                  {onOpenMcp ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() => {
                        if (current()) onOpenMcp();
                      }}
                    >
                      <Trans>Manage MCP servers</Trans>
                    </Button>
                  ) : null}
                </div>
              ))}
            {recipe ? (
              <div className="rounded-xl bg-muted/40 p-4">
                <h4 className="font-medium">{recipe.name}</h4>
                {recipe.content === null ? (
                  <Spinner aria-label={t`Loading…`} />
                ) : (
                  <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-label">
                    {recipe.content}
                  </pre>
                )}
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (source.trim())
                void open({
                  source: source.trim(),
                  installedSource: source.trim(),
                  name: source.trim(),
                });
            }}
          >
            <label htmlFor={sourceId} className="min-w-0 flex-1 space-y-1 text-body">
              <span>
                <Trans>From GitHub</Trans>
              </span>
              <Input
                id={sourceId}
                value={source}
                onChange={(event) => setSource(event.target.value)}
                placeholder="https://github.com/owner/repository"
                maxLength={2048}
                disabled={pending}
              />
            </label>
            <Button type="submit" variant="outline" disabled={pending || !source.trim()}>
              <Trans>Preview</Trans>
            </Button>
          </form>
          <a
            href={submitPluginUrl(window.location.origin)}
            target="_blank"
            rel="noreferrer"
            className="text-body text-muted-foreground underline"
          >
            <Trans>Submit a plugin</Trans>
          </a>
          <Input
            aria-label={t`Search plugins`}
            placeholder={t`Search plugins`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisibleCount(CONNECTION_CATALOG_PAGE_SIZE);
            }}
          />
          <OptionSelect
            aria-label={t`Category`}
            value={category}
            onValueChange={(event) => {
              setCategory(event);
              setVisibleCount(CONNECTION_CATALOG_PAGE_SIZE);
            }}
            options={[
              { value: "", label: t`All` },
              ...PLUGIN_CATEGORIES.map((name) => ({ value: name, label: categoryLabels[name] })),
              { value: "other", label: t`Other` },
            ]}
          />
          {loading ? <Spinner aria-label={t`Loading…`} /> : null}
          {unavailable ? (
            <p className="text-label text-muted-foreground">
              <Trans>Some plugin catalogs are unavailable. You can still import from GitHub.</Trans>
            </p>
          ) : null}
          {visibleInstalls.length ? (
            <div className="space-y-2">
              <h3 className="font-medium">
                <Trans>Installed plugins</Trans>
              </h3>
              {visibleInstalls.map((row) => (
                <button
                  type="button"
                  key={row.id}
                  className="w-full rounded-xl border border-border p-3 text-start hover:bg-muted/40"
                  onClick={() =>
                    void open({ source: row.source, installedSource: row.source, name: row.name })
                  }
                >
                  <span className="text-body font-medium">{row.name}</span>
                  <span className="ms-2 text-label text-muted-foreground">
                    <Trans>Added</Trans>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {visibleCatalog.slice(0, visibleCount).map((entry) => (
              <button
                type="button"
                key={entry.id}
                className="rounded-xl border border-border p-4 text-start hover:bg-muted/40"
                onClick={() =>
                  void open({
                    source: entry.source,
                    installedSource: entry.installedSource,
                    name: entry.displayName,
                  })
                }
              >
                <p className="font-medium">{entry.displayName}</p>
                <p className="mt-1 line-clamp-2 text-label text-muted-foreground">
                  {entry.description}
                </p>
                <p className="mt-2 text-label text-muted-foreground">
                  {pluginCategory(entry) ? categoryLabels[pluginCategory(entry)!] : entry.registry}
                </p>
              </button>
            ))}
          </div>
          {visibleCatalog.length > visibleCount ? (
            <Button
              variant="outline"
              onClick={() => setVisibleCount((count) => count + CONNECTION_CATALOG_PAGE_SIZE)}
            >
              <Trans>Show more</Trans>
            </Button>
          ) : null}
          {!loading && !visibleCatalog.length && !visibleInstalls.length ? (
            <p className="text-body text-muted-foreground">
              <Trans>No plugins found</Trans>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
function sourceLink(source: string, sha: string): string {
  try {
    const [base, subdir] = source.split("#");
    const url = new URL(base!.replace(/@[a-f0-9]{40}$/, ""));
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password)
      return "https://github.com";
    return `${url.origin}${url.pathname}/tree/${sha}${subdir ? `/${subdir.split("/").map(encodeURIComponent).join("/")}` : ""}`;
  } catch {
    return "https://github.com";
  }
}
