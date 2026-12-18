import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { AgentSkill, AgentSkillCatalogEntry, MemoryDocument } from "@rakazo/contracts";
import { isDeletableMemoryDocument, isEmptyBotMemory } from "@rakazo/contracts";
import {
  activeOrganizationForSpace,
  canShareWithOrganization,
  DEFAULT_AGENT_SKILL_TEMPLATE,
} from "@rakazo/core";
import { fetchFresh, writeSaved } from "@rakazo/core/query";
import {
  Badge,
  Button,
  Checkbox,
  Field,
  FieldLabel,
  SectionHeading,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@rakazo/ui-web";

import { Tooltip, TooltipContent, TooltipTrigger } from "@rakazo/ui-web/components/ui/tooltip";

import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";

import { Download } from "lucide-react";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import {
  AvailabilityControl,
  AvailabilityLabel,
} from "../../components/integrations/space-availability";
import { authClient } from "../../lib/auth/auth";

import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { spaceQueries, useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import {
  createSpaceRpc,
  currentSpaceSelectionGeneration,
  selectedSpaceId,
  subscribeSpaceSelection,
} from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { useOrganizations } from "../../lib/spaces/organizations";

const NO_DOCS: MemoryDocument[] = [];

const fieldClass = "mt-2 w-full font-mono text-body-sm leading-relaxed";

function rowClass(open: boolean): string {
  return `h-auto w-full justify-start whitespace-normal px-2.5 py-2.5 text-start ${open ? "bg-muted" : ""}`;
}

/**
 * Bot memory and the current user's skills in this space.
 * User-scoped memory shared across bots lives in the Memory settings overlay.
 */
export function KnowledgeSection({
  botId,
  onSkillsChange,
}: {
  botId: string;
  onSkillsChange?: (skills: AgentSkillCatalogEntry[]) => void;
}) {
  const { t } = useLingui();
  if (!onSkillsChange)
    return (
      <MemoryDocumentList
        compact
        key={botId}
        input={{ botId, scope: "bot" }}
        testId="bot-knowledge-memory"
      />
    );
  return (
    <section className="mt-6" data-testid="bot-knowledge">
      <Tabs defaultValue="memory">
        <TabsList aria-label={t`Knowledge`}>
          <TabsTrigger value="memory">
            <Trans>Memory</Trans>
          </TabsTrigger>
          <TabsTrigger value="skills">
            <Trans>Shared skills</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="memory">
          <MemoryDocumentList
            key={botId}
            input={{ botId, scope: "bot" }}
            testId="bot-knowledge-memory"
          />
        </TabsContent>
        <TabsContent value="skills">
          <AgentSkills onSkillsChange={onSkillsChange} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

/** The space's shared memory documents, mounted in the Memory settings overlay. */
export function SpaceMemorySection() {
  return (
    <section className="space-y-3" data-testid="space-memory-documents">
      {/* Inset like the card's rows, so the heading starts where their text does. */}
      <div className="px-4">
        <SectionHeading variant="heading">
          <Trans>Shared memory</Trans>
        </SectionHeading>
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>Every bot in this space reads these notes and keeps them up to date.</Trans>
        </p>
      </div>
      <MemoryDocumentList input={{ scope: "user" }} testId="space-memory-list" />
    </section>
  );
}

type MemoryChange = {
  kind: "save" | "remove" | "download";
  doc: MemoryDocument;
};

function isConflict(error: unknown): boolean {
  return error instanceof ORPCError && error.code === "CONFLICT";
}

type MemoryListProps = {
  input: {
    botId?: string;
    scope: "bot" | "user";
  };
  testId: string;
  compact?: boolean;
};

function MemoryDocumentList(props: MemoryListProps) {
  const userId = useQueryUserId();
  const bound = useBoundSpaceId();
  const selected = useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId, () => null);
  const spaceId = bound === undefined ? selected : bound;
  return (
    <ScopedMemoryDocumentList
      key={JSON.stringify([userId, spaceId, props.input.botId])}
      {...props}
      isCurrent={() => bound !== undefined || selectedSpaceId() === spaceId}
    />
  );
}

function ScopedMemoryDocumentList({
  input,
  testId,
  compact = false,
  isCurrent,
}: MemoryListProps & { isCurrent: () => boolean }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.memory.list.queryOptions({ input });
  // Bots write memory as they run, so every open refreshes behind the cached list.
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const docs = listQuery.data ?? NO_DOCS;
  const loading = listQuery.isPending;
  const budgetInput = input.scope === "bot" && input.botId ? { botId: input.botId } : null;
  const budgetOptions = budgetInput
    ? queries.memory.budget.queryOptions({ input: budgetInput })
    : null;
  const budgetQuery = useQuery(
    budgetOptions ?? { queryKey: ["memory-budget", "none"], queryFn: skipToken },
  );
  const budget = budgetInput && budgetQuery.data ? budgetQuery.data : null;
  const bytesLeftOut = budget
    ? budget.omitted.reduce((sum, entry) => sum + entry.totalBytes, 0) +
      budget.documents.reduce((sum, entry) => sum + entry.totalBytes - entry.includedBytes, 0)
    : 0;
  const kb = Math.ceil(bytesLeftOut / 1024);
  const [showAll, setShowAll] = useState(false);
  // Once shown, memory stays visible while the panel is open, even if emptied.
  const [memoryShown, setMemoryShown] = useState(false);
  const memoryVisible = memoryShown || docs.some((doc) => !isEmptyBotMemory(doc));
  if (memoryVisible && !memoryShown) setMemoryShown(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loadedRevision, setLoadedRevision] = useState<number | undefined>();
  const [conflicted, setConflicted] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const change = useSave({
    save: async ({ kind, doc }: MemoryChange, rpc) => {
      if (!isCurrent()) throw new Error("Space changed");
      if (kind === "download") {
        const latest = (await fetchFresh(queryClient, list)).find((entry) => entry.id === doc.id);
        if (!latest) throw new Error("Document unavailable");
        downloadArtifactBytes(
          latest.path.split("/").at(-1) ?? latest.path,
          "text/markdown",
          new TextEncoder().encode(latest.content),
        );
        return;
      }
      if (kind === "remove") {
        await rpc.memory.remove({ documentId: doc.id });
        await setDocs((current) => current.filter((entry) => entry.id !== doc.id));
        return;
      }
      const updated = await rpc.memory.update({
        documentId: doc.id,
        content: draft,
        expectedRevision: loadedRevision,
      });
      await setDocs((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
    },
    stale: ({ kind }) =>
      kind === "download"
        ? []
        : [list.queryKey, ...(budgetOptions ? [budgetOptions.queryKey] : [])],
    onSaved: (_saved, { kind }) => {
      if (kind !== "download") closeDoc();
    },
    onFailed: async (failure, { kind }) => {
      if (kind !== "save" || !isConflict(failure)) return;
      setConflicted(true);
      try {
        await fetchFresh(queryClient, list);
      } catch {
        // Keep the draft and conflict state even if refreshing fails.
      }
    },
  });
  const busy = change.pending;
  const actionError =
    change.error && !(change.input?.kind === "save" && isConflict(change.error))
      ? change.input?.kind === "remove"
        ? t`Could not remove`
        : change.input?.kind === "save"
          ? t`Could not save`
          : t`Could not load`
      : null;
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);
  /** What the save confirmed shows at once, even when the list cannot be read again. */
  function setDocs(update: (current: MemoryDocument[]) => MemoryDocument[]) {
    return writeSaved(queryClient, list.queryKey, (current) => update(current ?? []));
  }
  function openDoc(doc: MemoryDocument) {
    setLoadedRevision(doc.revision);
    setConflicted(false);
    setOpenId(doc.id);
    setDraft(doc.content);
    change.reset();
    setConfirmingDelete(false);
  }
  function closeDoc() {
    setOpenId(null);
    setConflicted(false);
    setConfirmingDelete(false);
  }
  function remove(doc: MemoryDocument) {
    if (confirmingDelete) change.run({ kind: "remove", doc });
    else setConfirmingDelete(true);
  }
  if (compact && !memoryVisible && !error) return null;
  return (
    <section className={compact ? "mt-6" : undefined}>
      {compact ? (
        <SectionHeading variant="label" className="mb-2">
          <Trans>Memory</Trans>
        </SectionHeading>
      ) : null}
      <div
        data-testid={testId}
        className={compact ? "rounded-xl bg-muted/50 p-4" : "rounded-xl bg-muted/50 px-4 py-1.5"}
      >
        {error ? <div className="pb-2 text-body-sm text-destructive">{error}</div> : null}
        {kb > 0 ? (
          <p className="pb-2 text-body-sm text-muted-foreground" data-testid="memory-budget-note">
            {t`About ${kb} KB of memory no longer reaches the bot.`}
          </p>
        ) : null}
        {conflicted ? (
          <div className="pb-2 text-body-sm text-destructive">
            <Trans>Document changed. Reopen to edit the latest version.</Trans>
          </div>
        ) : null}
        {loading ? <Skeleton className="h-10 w-full" /> : null}
        {!compact && !loading && docs.length === 0 && !error ? (
          <div className="py-1 text-body-sm text-muted-foreground">
            <Trans>Nothing remembered yet</Trans>
          </div>
        ) : null}
        <div>
          {(compact && !showAll ? docs.slice(0, 5) : docs).map((doc) => (
            <div key={doc.id} className="border-b border-border last:border-0">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => (openId === doc.id ? closeDoc() : openDoc(doc))}
                  className="-ms-2 h-auto min-w-0 flex-1 justify-start whitespace-normal px-2 py-2.5 text-start"
                >
                  <span
                    className="min-w-0 truncate text-body font-normal text-foreground"
                    dir="auto"
                  >
                    {doc.path}
                  </span>
                </Button>
                <Tooltip>
                  <TooltipTrigger
                    render={<Button variant="ghost" size="icon" />}
                    aria-label={t`Download`}
                    disabled={busy}
                    onClick={() => change.run({ kind: "download", doc })}
                  >
                    <Download className="size-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <Trans>Download</Trans>
                  </TooltipContent>
                </Tooltip>
              </div>
              {openId === doc.id ? (
                <div className="pb-2">
                  <Textarea
                    aria-label={doc.path}
                    disabled={busy}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    rows={Math.min(16, Math.max(4, draft.split("\n").length + 1))}
                    className={fieldClass}
                    dir="auto"
                  />
                  <div className="mt-2 flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={busy || conflicted || draft === doc.content}
                      onClick={() => change.run({ kind: "save", doc })}
                    >
                      <Trans>Save</Trans>
                    </Button>
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={closeDoc}
                      size="sm"
                    >
                      <Trans>Cancel</Trans>
                    </Button>
                    {isDeletableMemoryDocument(doc.path) ? (
                      <Button
                        variant="ghost"
                        type="button"
                        disabled={busy}
                        onClick={() => remove(doc)}
                        size="sm"
                        className="ml-auto text-destructive"
                      >
                        {confirmingDelete ? <Trans>Confirm delete</Trans> : <Trans>Delete</Trans>}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
        {compact && docs.length > 5 && !showAll ? (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            <Trans>Show more</Trans>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function SkillSourceBadge({ source }: { source: AgentSkillCatalogEntry["source"] }) {
  if (source !== "builtin" && source !== "plugin") return null;
  return (
    <Badge
      variant="secondary"
      className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
    >
      {source === "builtin" ? <Trans>Built-in</Trans> : <Trans>Plugin</Trans>}
    </Badge>
  );
}

export function AgentSkills(props: {
  onSkillsChange?: (skills: AgentSkillCatalogEntry[]) => void;
}) {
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
    <ScopedAgentSkills
      key={`${owner}/${generation}`}
      {...props}
      userId={session.data.user.id}
      spaceGeneration={generation}
      ownsSession={() => ownerRef.current === owner}
    />
  );
}

function ScopedAgentSkills({
  onSkillsChange,
  userId,
  spaceGeneration,
  ownsSession,
}: {
  onSkillsChange?: (skills: AgentSkillCatalogEntry[]) => void;
  userId: string;
  spaceGeneration: number;
  ownsSession: () => boolean;
}) {
  const lifetime = useRef(new AbortController());
  const ownerRef = useRef(ownsSession);
  ownerRef.current = ownsSession;
  const [spaceId] = useState(selectedSpaceId),
    [origin] = useState(() => window.location.origin);
  const currentOwner = () =>
    !lifetime.current.signal.aborted &&
    ownerRef.current() &&
    currentSpaceSelectionGeneration() === spaceGeneration &&
    selectedSpaceId() === spaceId &&
    window.location.origin === origin;
  const [rpc] = useState(() =>
    createSpaceRpc(spaceId, {
      origin,
      getSignal: () => lifetime.current.signal,
      isCurrent: currentOwner,
    }),
  );
  const organizationList = useOrganizations();
  const canShare = canShareWithOrganization(activeOrganizationForSpace(organizationList));
  const organizationScopeId = useId();
  const [forOrganization, setForOrganization] = useState(false);
  const { t } = useLingui();
  const client = useQueryClient();
  const [listKey] = useState(() => spaceQueries(userId, spaceId).agentSkills.list.queryKey());
  const [skills, setSkills] = useState(() => client.getQueryData(listKey));
  const loading = skills === undefined;
  const visibleSkills = (skills ?? []).filter(
    (entry) => onSkillsChange || entry.source !== "plugin",
  );
  const [open, setOpen] = useState<AgentSkill | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const generation = useRef(0);
  const selection = useRef(0);
  const mutation = useRef(false);
  async function refresh() {
    if (!currentOwner()) return [];
    const current = ++generation.current;
    const list = await rpc.agentSkills.list();
    if (current !== generation.current || !currentOwner()) return [];
    client.setQueryData(listKey, list);
    setSkills(list);
    onSkillsChange?.(list);
    return list;
  }
  useEffect(() => {
    const attempt = new AbortController();
    lifetime.current = attempt;
    const current = ++generation.current;
    void rpc.agentSkills
      .list()
      .then((list) => {
        if (current !== generation.current || !currentOwner()) return;
        client.setQueryData(listKey, list);
        setSkills(list);
      })
      .catch(() => {
        if (current !== generation.current || !currentOwner()) return;
        setSkills([]);
        setError(t`Could not load`);
      });
    return () => {
      attempt.abort();
      generation.current += 1;
      selection.current += 1;
    };
  }, [client, listKey, t]);
  async function openSkill(entry: AgentSkillCatalogEntry) {
    if (busy || mutation.current || !currentOwner()) return;
    const current = ++selection.current;
    setCreating(false);
    setConfirmingDelete(false);
    setError(null);
    try {
      const skill = await rpc.agentSkills.get({ skillId: entry.id });
      // A slower response must not clobber a newer selection or a fresh draft.
      if (current !== selection.current) return;
      setOpen(skill);
      setDraft(skill.content);
    } catch {
      if (current !== selection.current) return;
      setError(t`Could not load skill`);
    }
  }
  async function save() {
    if (busy || mutation.current || !currentOwner() || !draft.trim()) return;
    mutation.current = true;
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await rpc.agentSkills.create({
          content: draft,
          ...(forOrganization ? { organization: true } : {}),
        });
      } else if (open) {
        await rpc.agentSkills.update({ skillId: open.id, content: draft });
      }
      setOpen(null);
      setCreating(false);
      setConfirmingDelete(false);
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not save skill`);
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  async function remove(skill: AgentSkill) {
    if (busy || mutation.current || !currentOwner()) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    mutation.current = true;
    const skillId = skill.id;
    setBusy(true);
    setError(null);
    try {
      await rpc.agentSkills.remove({ skillId });
      if (open?.id === skillId) {
        setOpen(null);
        setConfirmingDelete(false);
      }
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not delete skill`);
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  const editorOpen = creating || open;
  return (
    <div data-testid="bot-knowledge-skills">
      {error ? <div className="px-2.5 pb-2 text-body-sm text-destructive">{error}</div> : null}
      {loading ? <Skeleton className="h-10 w-full" /> : null}
      {!loading && visibleSkills.length === 0 && !editorOpen && !error ? (
        <div className="px-2.5 py-1 text-body text-muted-foreground">
          <Trans>No skills yet</Trans>
        </div>
      ) : null}
      {!editorOpen
        ? visibleSkills.map((entry) => (
            <Button
              variant="ghost"
              key={entry.id}
              type="button"
              disabled={busy}
              onClick={() => void openSkill(entry)}
              className={`${rowClass(false)} block`}
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span className="min-w-0 truncate text-body text-foreground" dir="auto">
                  {entry.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <AvailabilityLabel availability={entry.availability} />
                  {entry.organization ? (
                    <Trans>Organization</Trans>
                  ) : (
                    <SkillSourceBadge source={entry.source} />
                  )}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-body-sm text-muted-foreground" dir="auto">
                {entry.description}
              </span>
            </Button>
          ))
        : null}
      {creating && (canShare || forOrganization) ? (
        <Field orientation="horizontal" className="mb-3">
          <Checkbox
            id={organizationScopeId}
            checked={forOrganization}
            onCheckedChange={setForOrganization}
            disabled={busy}
          />
          <FieldLabel htmlFor={organizationScopeId}>
            <Trans>Share with organization</Trans>
          </FieldLabel>
        </Field>
      ) : null}
      {editorOpen ? (
        <div className="px-2.5 pb-2">
          {open ? (
            <div className="flex items-center gap-2 pb-1">
              <div className="min-w-0 truncate text-body text-foreground" dir="auto">
                {open.name}
              </div>
              {open.organization ? (
                <Trans>Organization</Trans>
              ) : (
                <SkillSourceBadge source={open.source} />
              )}
              {open.source === "user" && !open.organization ? (
                <div className="ms-auto">
                  <AvailabilityControl
                    kind="skill"
                    id={open.id}
                    availability={open.availability}
                    onChanged={async () => {
                      // Another skill may have been opened while this was saving; leave it alone.
                      const opened = selection.current;
                      // Narrowed away from this space, the skill can no longer be read here.
                      const here = (await refresh()).some((entry) => entry.id === open.id);
                      if (selection.current !== opened) return;
                      if (!here) {
                        selection.current += 1;
                        setOpen(null);
                        return;
                      }
                      const fresh = await rpc.agentSkills.get({ skillId: open.id });
                      if (selection.current === opened) setOpen(fresh);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          <Textarea
            aria-label="SKILL.md"
            disabled={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={Math.min(20, Math.max(8, draft.split("\n").length + 1))}
            readOnly={Boolean(open?.readOnly)}
            className={fieldClass}
            dir="auto"
          />
          <div className="mt-2 flex items-center gap-2">
            {!open?.readOnly ? (
              <Button
                variant="ghost"
                type="button"
                disabled={busy || !draft.trim() || (!creating && draft === open?.content)}
                onClick={() => void save()}
                className="rounded-lg bg-muted px-3 py-1.5 text-body-sm text-foreground disabled:opacity-50"
              >
                <Trans>Save</Trans>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                selection.current += 1;
                setOpen(null);
                setCreating(false);
                setConfirmingDelete(false);
              }}
              className="rounded-lg px-3 py-1.5 text-body-sm text-muted-foreground"
            >
              {open?.readOnly ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
            </Button>
            {open && !open.readOnly ? (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => void remove(open)}
                className={`ms-auto rounded-lg px-3 py-1.5 text-body-sm ${confirmingDelete ? "bg-destructive/10 text-destructive" : "text-destructive"}`}
              >
                {confirmingDelete ? <Trans>Confirm delete</Trans> : <Trans>Delete</Trans>}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <Button
          variant="ghost"
          type="button"
          disabled={busy}
          onClick={() => {
            selection.current += 1;
            setOpen(null);
            setForOrganization(false);
            setCreating(true);
            setConfirmingDelete(false);
            setDraft(DEFAULT_AGENT_SKILL_TEMPLATE);
            setError(null);
          }}
          className="mt-2 px-2.5 text-body-sm text-muted-foreground hover:text-foreground"
        >
          <Trans>New skill</Trans>
        </Button>
      )}
    </div>
  );
}
