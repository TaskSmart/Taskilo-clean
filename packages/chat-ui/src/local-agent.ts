import type {
  LocalAgentEvent,
  LocalAgentPresence,
  LocalAgentRuntimeId,
  LocalAgentRuntimeRecord,
} from "@rakazo/contracts";
import { LocalAgentEventSchema } from "@rakazo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

/** Client view boundary: no credentials, executable paths, or native session identifiers. */
export type LocalAgentFolder = {
  id: string;
  hostId: string;
  displayName: string;
  displayPath: string;
  revokedAt: string | null;
};
export type LocalAgentApproval = {
  id: string;
  summary: string;
  expiresAt: string;
  decision: "allow" | "deny" | null;
};
export type LocalAgentRunView = {
  id: string;
  hostId: string;
  runtimeId: LocalAgentRuntimeId;
  folderGrantId: string;
  state:
    | "queued"
    | "awaiting_host"
    | "starting"
    | "running"
    | "awaiting_approval"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted";
  cancellationRequested: boolean;
  output: string;
  approvals: LocalAgentApproval[];
  sequence?: number;
  errorCode?: string;
};
export type LocalAgentSelection = {
  hostId: string;
  runtimeId: LocalAgentRuntimeId;
  folderGrantId: string;
};
export interface LocalAgentClient {
  hosts(): Promise<LocalAgentPresence[]>;
  folders(input: { hostId: string; botId?: string }): Promise<LocalAgentFolder[]>;
  runs(input: { botId: string; conversationId: string }): Promise<LocalAgentRunView[]>;
  start(
    input: LocalAgentSelection & {
      botId: string;
      conversationId: string;
      prompt: string;
    },
  ): Promise<LocalAgentRunView>;
  cancel(input: { runId: string }): Promise<unknown>;
  approve(input: {
    runId: string;
    approvalId: string;
    decision: "allow" | "deny";
  }): Promise<unknown>;
  revokeFolder(input: { hostId: string; folderGrantId: string }): Promise<unknown>;
  freshSession?(input: { conversationId: string }): Promise<unknown>;
}

export const runtimeNames = { codex: "Codex CLI", claude: "Claude Code" } as const;
export const installationGuides = {
  codex: "https://developers.openai.com/codex/cli/",
  claude: "https://code.claude.com/docs/en/setup",
} as const;
export function runtimeReady(runtime?: LocalAgentRuntimeRecord): boolean {
  return (
    runtime?.availability === "ready" &&
    runtime.authentication === "authenticated" &&
    runtime.capabilities.cancellation
  );
}
export function runActive(run: LocalAgentRunView): boolean {
  return !["completed", "failed", "cancelled", "interrupted"].includes(run.state);
}
export function approvalOpen(
  run: LocalAgentRunView,
  approval: LocalAgentApproval,
  now = Date.now(),
) {
  return (
    run.state === "awaiting_approval" &&
    !run.cancellationRequested &&
    approval.decision === null &&
    Date.parse(approval.expiresAt) > now
  );
}

const listeners = new Set<(threadId: string, event: LocalAgentEvent) => void>();
/** Reuse the authenticated conversation stream; never open a second bridge connection. */
export function publishLocalAgentEvent(event: { threadId?: string | null; payload?: unknown }) {
  if (
    !event.threadId ||
    !event.payload ||
    typeof event.payload !== "object" ||
    !("localAgent" in event.payload)
  )
    return;
  const parsed = LocalAgentEventSchema.safeParse(event.payload.localAgent);
  if (parsed.success) for (const listener of listeners) listener(event.threadId, parsed.data);
}

function applyLiveEvent(run: LocalAgentRunView, event: LocalAgentEvent): LocalAgentRunView {
  const next = { ...run, sequence: event.sequence };
  if (event.type === "assistant.delta")
    next.output = (run.output + event.payload.text).slice(-65_536);
  if (event.type === "assistant.completed") next.output = event.payload.text;
  if (event.type === "approval.requested") {
    next.state = "awaiting_approval";
    next.approvals = [
      ...run.approvals.filter((item) => item.id !== event.payload.approvalId),
      {
        id: event.payload.approvalId,
        summary: event.payload.summary,
        expiresAt: event.payload.expiresAt,
        decision: null,
      },
    ];
  }
  if (event.type === "approval.resolved") {
    next.state = "running";
    next.approvals = run.approvals.map((item) =>
      item.id === event.payload.approvalId ? { ...item, decision: event.payload.decision } : item,
    );
  }
  if (event.type === "run.started") next.state = "running";
  if (event.type === "run.completed") next.state = "completed";
  if (event.type === "run.failed") next.state = "failed";
  if (event.type === "run.cancelled") next.state = "cancelled";
  if (event.type === "run.interrupted") next.state = "interrupted";
  return next;
}

/** Poll only an open surface. Failed refreshes fail closed; drafts never auto-replay. */
export function useLocalAgent(
  client: LocalAgentClient,
  target?: { botId: string; conversationId: string },
) {
  const [hosts, setHosts] = useState<LocalAgentPresence[]>([]);
  const [folders, setFolders] = useState<LocalAgentFolder[]>([]);
  const [runs, setRuns] = useState<LocalAgentRunView[]>([]);
  const [selection, setSelection] = useState<LocalAgentSelection>({
    hostId: "",
    runtimeId: "codex",
    folderGrantId: "",
  });
  const [loading, setLoading] = useState(true);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState(false);
  const [failure, setFailure] = useState<"refresh" | "action" | "submission">("refresh");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const restored = useRef(false);
  const revision = useRef(0);
  const current = useRef(selection);
  current.current = selection;
  const botId = target?.botId;
  const conversationId = target?.conversationId;
  const live = useRef(new Map<string, LocalAgentRunView>());

  const refresh = useCallback(async () => {
    const request = ++revision.current;
    try {
      const [nextHosts, nextFolders, nextRuns] = await Promise.all([
        client.hosts(),
        selection.hostId
          ? client.folders({ hostId: selection.hostId, botId })
          : Promise.resolve([]),
        botId && conversationId ? client.runs({ botId, conversationId }) : Promise.resolve([]),
      ]);
      if (request !== revision.current) return;
      setHosts(nextHosts);
      setFolders(
        nextFolders.filter((folder) => folder.hostId === selection.hostId && !folder.revokedAt),
      );
      setRuns(
        nextRuns.map((run) => {
          const overlay = live.current.get(run.id);
          if (!overlay) return run;
          return {
            ...run,
            cancellationRequested: run.cancellationRequested || overlay.cancellationRequested,
            output: run.output || overlay.output,
            approvals: run.approvals.length ? run.approvals : overlay.approvals,
            ...((overlay.sequence ?? 0) > (run.sequence ?? 0)
              ? { state: overlay.state, sequence: overlay.sequence }
              : {}),
          };
        }),
      );
      setFresh(true);
      setError(false);
      if (!restored.current && nextRuns[0]) {
        restored.current = true;
        const run = nextRuns[0];
        const previous = {
          hostId: run.hostId,
          runtimeId: run.runtimeId,
          folderGrantId: run.folderGrantId,
        };
        current.current = previous;
        setSelection(previous);
        setFresh(false);
      }
    } catch {
      if (request !== revision.current) return;
      setFresh(false);
      setError(true);
      setFailure("refresh");
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, [client, selection.hostId, botId, conversationId]);

  useEffect(() => {
    setFresh(false);
    setLoading(true);
    void refresh();
    const timer = setInterval(() => void refresh(), 10_000);
    return () => {
      clearInterval(timer);
      revision.current++;
    };
  }, [refresh]);

  useEffect(() => {
    if (!conversationId) return;
    const receive = (threadId: string, event: LocalAgentEvent) => {
      if (threadId !== conversationId) return;
      setRuns((previous) =>
        previous.map((run) => {
          if (run.id !== event.runId || (live.current.get(run.id)?.sequence ?? 0) >= event.sequence)
            return run;
          const next = applyLiveEvent(run, event);
          live.current.set(run.id, next);
          return next;
        }),
      );
    };
    listeners.add(receive);
    return () => {
      listeners.delete(receive);
      live.current.clear();
    };
  }, [conversationId]);

  const host = hosts.find((item) => item.hostId === selection.hostId);
  const runtime = host?.runtimes.find((item) => item.runtimeId === selection.runtimeId);
  const folder = folders.find((item) => item.id === selection.folderGrantId);
  const active = runs.some(runActive);
  const ready = fresh && host?.state === "online" && runtimeReady(runtime) && !!folder && !active;

  const choose = (next: LocalAgentSelection) => {
    revision.current++;
    if (next.hostId !== selection.hostId) {
      setFresh(false);
      setFolders([]);
    }
    current.current = next;
    setSelection(next);
  };
  const perform = async (
    action: () => Promise<unknown>,
    kind: "action" | "submission" = "action",
  ) => {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError(false);
    try {
      await action();
      await refresh();
      return true;
    } catch {
      setError(true);
      setFailure(kind);
      setFresh(false);
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return {
    hosts,
    host,
    runtime,
    folders,
    folder,
    runs,
    selection,
    choose,
    loading,
    fresh,
    error,
    failure,
    pending,
    ready,
    active,
    refresh,
    start: (prompt: string) => {
      if (!ready || !botId || !conversationId || !prompt.trim()) return Promise.resolve(false);
      const selected = current.current;
      return perform(async () => {
        const run = await client.start({
          ...selected,
          botId,
          conversationId,
          prompt: prompt.trim(),
        });
        setRuns((previous) => [run, ...previous.filter((item) => item.id !== run.id)]);
      }, "submission");
    },
    cancel: (run: LocalAgentRunView) =>
      perform(async () => {
        if (!runActive(run) || run.cancellationRequested) return;
        await client.cancel({ runId: run.id });
        live.current.set(run.id, { ...run, cancellationRequested: true });
        // A successful request does not mean the host has stopped the process.
        setRuns((previous) =>
          previous.map((item) =>
            item.id === run.id ? { ...item, cancellationRequested: true } : item,
          ),
        );
      }),
    approve: (run: LocalAgentRunView, approval: LocalAgentApproval, decision: "allow" | "deny") =>
      perform(async () => {
        if (
          !fresh ||
          !approvalOpen(run, approval) ||
          hosts.find((item) => item.hostId === run.hostId)?.state !== "online"
        )
          return;
        await client.approve({ runId: run.id, approvalId: approval.id, decision });
        const updated = {
          ...run,
          approvals: run.approvals.map((item) =>
            item.id === approval.id ? { ...item, decision } : item,
          ),
        };
        live.current.set(run.id, updated);
        setRuns((previous) => previous.map((item) => (item.id === run.id ? updated : item)));
      }),
    revokeFolder: (grant: LocalAgentFolder) =>
      perform(async () => {
        await client.revokeFolder({ hostId: grant.hostId, folderGrantId: grant.id });
        choose({ ...selection, folderGrantId: "" });
      }),
    freshSession: () => {
      if (!conversationId || !client.freshSession || active) return Promise.resolve(false);
      return perform(() => client.freshSession!({ conversationId }));
    },
  };
}
