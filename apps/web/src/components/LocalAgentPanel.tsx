import { Trans, useLingui } from "@lingui/react/macro";
import type { LocalAgentClient, LocalAgentSelection } from "@rakazo/chat-ui/local-agent";
import {
  approvalOpen,
  installationGuides,
  runActive,
  runtimeNames,
  useLocalAgent,
} from "@rakazo/chat-ui/local-agent";
import type { DesktopLocalAgentState } from "@rakazo/contracts";
import { Button, OptionSelect, Textarea } from "@rakazo/ui-web";
import { useEffect, useId, useState } from "react";
import { localAgentClient } from "../lib/local-agent-client";
import { desktopBridge } from "../lib/platform/desktop";
import { useSave } from "../lib/query/query";
import { selectedSpaceId } from "../lib/query/rpc";

export function LocalAgentPanel({
  client = localAgentClient,
  botId,
  conversationId,
}: {
  client?: LocalAgentClient;
  botId?: string;
  conversationId?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="rounded-xl border border-border bg-card text-body"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-4 py-3 font-medium">
        <Trans>Local coding agent</Trans>
      </summary>
      {open ? (
        <LocalAgentControls
          key={`${botId}:${conversationId}`}
          client={client}
          botId={botId}
          conversationId={conversationId}
        />
      ) : null}
    </details>
  );
}

function LocalAgentControls({
  client,
  botId,
  conversationId,
}: {
  client: LocalAgentClient;
  botId?: string;
  conversationId?: string;
}) {
  const { t } = useLingui();
  const id = useId();
  const agent = useLocalAgent(
    client,
    botId && conversationId ? { botId, conversationId } : undefined,
  );
  const [prompt, setPrompt] = useState("");
  const [change, setChange] = useState<LocalAgentSelection | null>(null);
  const [revoke, setRevoke] = useState(false);
  const native = desktopBridge()?.localAgent;
  const [desktopState, setDesktopState] = useState<DesktopLocalAgentState | null>(null);

  useEffect(() => {
    let current = true;
    if (native)
      void native.state(selectedSpaceId()).then((value) => {
        if (current) setDesktopState(value);
      });
    return () => {
      current = false;
    };
  }, [native]);
  const { pending: desktopPending, run: runDesktop } = useSave({
    save: async (kind: "pair" | "folder") => {
      if (!native) return;
      if (kind === "pair") return native.pair(selectedSpaceId());
      if (botId) await native.selectFolder({ botId, spaceId: selectedSpaceId() });
    },
    onSaved: async (state) => {
      if (state) setDesktopState(state);
      await agent.refresh();
    },
  });
  const choose = (next: LocalAgentSelection) => {
    if (agent.runs.length) setChange(next);
    else agent.choose(next);
  };
  const runtimeUsable =
    agent.runtime?.availability === "ready" &&
    agent.runtime.authentication === "authenticated" &&
    agent.runtime.capabilities.cancellation;
  const runtimeStatus =
    !agent.runtime || agent.runtime.availability === "missing"
      ? t`Not installed`
      : agent.runtime.availability === "incompatible" || !agent.runtime.capabilities.cancellation
        ? t`Update required`
        : agent.runtime.availability !== "ready"
          ? t`Check required`
          : agent.runtime.authentication !== "authenticated"
            ? t`Sign in required`
            : agent.runtime.capabilities.fileChanges
              ? t`Ready`
              : t`Ready (restricted)`;
  const runStatus = {
    queued: t`Queued`,
    awaiting_host: t`Waiting for computer`,
    starting: t`Starting`,
    running: t`Running`,
    awaiting_approval: t`Approval required`,
    completed: t`Completed`,
    failed: t`Failed`,
    cancelled: t`Cancelled`,
    interrupted: t`Interrupted`,
  };
  return (
    <div
      data-testid="local-agent-controls"
      className="max-h-[55vh] space-y-3 overflow-y-auto border-t border-border p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">
          <Trans>Local coding agents</Trans>
        </h3>
        <Button
          variant="outline"
          size="sm"
          disabled={agent.pending || agent.loading}
          onClick={() => {
            void native?.refresh(selectedSpaceId()).then(setDesktopState);
            void agent.refresh();
          }}
        >
          <Trans>Check again</Trans>
        </Button>
      </div>
      {agent.loading ? (
        <p role="status">
          <Trans>Checking computers…</Trans>
        </p>
      ) : null}
      {agent.error ? (
        <p role="alert" className="text-destructive">
          {agent.failure === "submission" ? (
            <Trans>
              Request status is unknown. Check conversation history before sending again; changes
              may already have been made.
            </Trans>
          ) : agent.failure === "action" ? (
            <Trans>Could not complete this request. Check Taskilo desktop and try again.</Trans>
          ) : (
            <Trans>Could not refresh local agents. Check your connection and try again.</Trans>
          )}
        </p>
      ) : null}
      {!agent.loading && !agent.error && !agent.hosts.length ? (
        <div className="space-y-2">
          <p className="text-muted-foreground">
            <Trans>
              Open Taskilo desktop and sign in to pair a computer. Install and sign in to Codex CLI
              or Claude Code there.
            </Trans>
          </p>
          {native ? (
            <Button disabled={desktopPending} onClick={() => runDesktop("pair")}>
              <Trans>Pair this computer</Trans>
            </Button>
          ) : null}
          {desktopState?.message ? (
            <p role="alert" className="text-destructive">
              {desktopState.message}
            </p>
          ) : null}
        </div>
      ) : null}
      {agent.hosts.length ? (
        <>
          <label htmlFor={`${id}-host`} className="block">
            <Trans>Connected computer</Trans>
          </label>
          <OptionSelect
            id={`${id}-host`}
            value={agent.selection.hostId}
            disabled={agent.pending || agent.active}
            onValueChange={(event) =>
              choose({ ...agent.selection, hostId: event, folderGrantId: "" })
            }
            options={[
              { value: "", label: t`Choose a computer` },
              ...agent.hosts.map((host) => ({
                value: host.hostId,
                disabled: host.state === "revoked",
                label:
                  host.name +
                  " (" +
                  (host.state === "online"
                    ? t`Online`
                    : host.state === "revoked"
                      ? t`Revoked`
                      : t`Offline`) +
                  ")",
              })),
            ]}
          />
        </>
      ) : null}
      {agent.host ? (
        <>
          <p role="status" className="text-muted-foreground">
            {agent.host.name} ({agent.host.os})<br />
            {agent.host.state === "online"
              ? t`Online`
              : agent.host.state === "revoked"
                ? t`Revoked`
                : t`Offline`}
            <br />
            <Trans>Last seen</Trans>{" "}
            <time dateTime={agent.host.lastSeenAt}>
              {new Date(agent.host.lastSeenAt).toLocaleString()}
            </time>
          </p>
          {agent.host.state !== "online" ? (
            <p role="status">
              <Trans>
                Open Taskilo desktop on {agent.host.name} and reconnect it to run local tasks.
              </Trans>
            </p>
          ) : null}
          <label htmlFor={`${id}-runtime`} className="block">
            <Trans>Local coding agent</Trans>
          </label>
          <OptionSelect
            id={`${id}-runtime`}
            value={agent.selection.runtimeId}
            disabled={agent.pending || agent.active}
            onValueChange={(event) =>
              choose({
                ...agent.selection,
                runtimeId: event === "claude" ? "claude" : "codex",
              })
            }
            options={[
              { value: "codex", label: "Codex CLI" },
              { value: "claude", label: "Claude Code" },
            ]}
          />
          <p role="status">
            {runtimeNames[agent.selection.runtimeId]} {agent.runtime?.version}
            <br />
            <span className="block text-muted-foreground">{runtimeStatus}</span>
          </p>
          {agent.runtime?.checkedAt ? (
            <p className="text-label text-muted-foreground">
              <Trans>Last checked</Trans>{" "}
              <time dateTime={agent.runtime.checkedAt}>
                {new Date(agent.runtime.checkedAt).toLocaleString()}
              </time>
            </p>
          ) : null}
          {!runtimeUsable ? (
            <p className="text-muted-foreground">
              <Trans>Install, update, or sign in on {agent.host.name} using Taskilo desktop.</Trans>{" "}
              <a
                className="underline"
                href={installationGuides[agent.selection.runtimeId]}
                target="_blank"
                rel="noreferrer"
              >
                <Trans>Open installation guide</Trans>
              </a>
            </p>
          ) : null}
          {runtimeUsable && !agent.runtime?.capabilities.fileChanges ? (
            <p className="text-muted-foreground">
              <Trans>
                Restricted mode can inspect and plan in this folder. File changes stay disabled
                until native approval handling is available.
              </Trans>
            </p>
          ) : null}
          <label htmlFor={`${id}-folder`} className="block">
            <Trans>Working folder</Trans>
          </label>
          <OptionSelect
            id={`${id}-folder`}
            value={agent.selection.folderGrantId}
            disabled={agent.pending || agent.active || !agent.fresh}
            onValueChange={(event) => choose({ ...agent.selection, folderGrantId: event })}
            options={[
              { value: "", label: t`Choose an approved folder` },
              ...agent.folders.map((folder) => ({
                value: folder.id,
                label: `${folder.displayName} (${folder.displayPath})`,
              })),
            ]}
          />
          {!agent.folders.length ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">
                <Trans>Approve a working folder in Taskilo desktop on {agent.host.name}.</Trans>
              </p>
              {native && desktopState?.deviceId === agent.host.hostId && botId ? (
                <Button
                  disabled={desktopPending || agent.active}
                  onClick={() => runDesktop("folder")}
                >
                  <Trans>Choose folder on this computer</Trans>
                </Button>
              ) : null}
            </div>
          ) : null}
          {agent.folder ? (
            <div className="flex flex-wrap items-center gap-3">
              <p>
                {agent.runtime?.capabilities.fileChanges ? (
                  <Trans>Read and write</Trans>
                ) : (
                  <Trans>Restricted read-only</Trans>
                )}
                <br />
                <span className="block text-muted-foreground">
                  {agent.folder.displayName}
                  <br />
                  {agent.folder.displayPath}
                </span>
              </p>
              <Button
                variant="ghost"
                size="sm"
                disabled={agent.pending || agent.active}
                onClick={() => setRevoke(true)}
              >
                <Trans>Revoke folder access</Trans>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {change ? (
        <div role="alert" className="space-y-2 rounded-lg border border-border p-3">
          <p>
            <Trans>
              Changing computer, agent, or folder starts a new agent session. Taskilo history stays
              available.
            </Trans>
          </p>
          <Button
            size="sm"
            onClick={() => {
              agent.choose(change);
              setChange(null);
            }}
          >
            <Trans>Start a fresh session</Trans>
          </Button>{" "}
          <Button size="sm" variant="ghost" onClick={() => setChange(null)}>
            <Trans>Keep current session</Trans>
          </Button>
        </div>
      ) : null}
      {revoke && agent.folder ? (
        <div role="alert" className="space-y-2">
          <p>
            <Trans>Revoke access to {agent.folder.displayName}?</Trans>
          </p>
          <Button
            variant="destructive"
            disabled={agent.pending}
            onClick={() => {
              if (agent.folder) void agent.revokeFolder(agent.folder).then(() => setRevoke(false));
            }}
          >
            <Trans>Revoke access</Trans>
          </Button>{" "}
          <Button variant="ghost" onClick={() => setRevoke(false)}>
            <Trans>Keep access</Trans>
          </Button>
        </div>
      ) : null}
      {botId && conversationId ? (
        <>
          <label htmlFor={`${id}-prompt`} className="block">
            <Trans>Task for local coding agent</Trans>
          </label>
          <Textarea
            id={`${id}-prompt`}
            value={prompt}
            disabled={agent.pending}
            onChange={(event) => setPrompt(event.target.value)}
          />
          <p className="text-label text-muted-foreground">
            <Trans>Actions follow Taskilo approval policy.</Trans>
          </p>
          <Button
            disabled={!agent.ready || agent.pending || !prompt.trim()}
            onClick={() =>
              void agent.start(prompt).then((ok) => {
                if (ok) setPrompt("");
              })
            }
          >
            <Trans>Run on selected computer</Trans>
          </Button>
        </>
      ) : null}
      {agent.runs.map((run) => (
        <section
          key={run.id}
          aria-label={t`Local agent run`}
          className="space-y-2 rounded-lg border border-border p-3"
        >
          <p role="status">
            {runtimeNames[run.runtimeId]}
            <br />
            {agent.hosts.find((host) => host.hostId === run.hostId)?.name ??
              t`Computer unavailable`}
            <br />
            {run.cancellationRequested && runActive(run)
              ? t`Stop requested. Waiting for computer`
              : runStatus[run.state]}
          </p>
          <p className="text-muted-foreground">
            {agent.folders.find((folder) => folder.id === run.folderGrantId)?.displayName ??
              t`Previously approved folder`}
            <br />
            {agent.folders.find((folder) => folder.id === run.folderGrantId)?.displayPath}
          </p>
          {run.output ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans text-body">
              {run.output}
            </pre>
          ) : null}
          {run.state === "interrupted" || run.state === "failed" ? (
            <p>
              <Trans>
                Partial output is preserved. Review it before sending a new task; changes may
                already have been made.
              </Trans>
            </p>
          ) : null}
          {run.state === "awaiting_approval" && !run.approvals.length ? (
            <p role="status">
              <Trans>Open Taskilo desktop to review this approval.</Trans>
            </p>
          ) : null}
          {run.errorCode === "session_missing" && client.freshSession ? (
            <>
              <p>
                <Trans>
                  The agent session is missing. Start a fresh session to continue; Taskilo history
                  stays available.
                </Trans>
              </p>
              <Button
                disabled={agent.pending || agent.active}
                onClick={() => void agent.freshSession()}
              >
                <Trans>Start a fresh local-agent session</Trans>
              </Button>
            </>
          ) : null}
          {run.approvals.map((approval) => (
            <div key={approval.id} className="space-y-2">
              <p>{approval.summary}</p>
              {approvalOpen(run, approval) ? (
                <>
                  <Button
                    size="sm"
                    disabled={
                      agent.pending ||
                      !agent.fresh ||
                      agent.hosts.find((host) => host.hostId === run.hostId)?.state !== "online"
                    }
                    onClick={() => void agent.approve(run, approval, "allow")}
                  >
                    <Trans>Allow once</Trans>
                  </Button>{" "}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      agent.pending ||
                      !agent.fresh ||
                      agent.hosts.find((host) => host.hostId === run.hostId)?.state !== "online"
                    }
                    onClick={() => void agent.approve(run, approval, "deny")}
                  >
                    <Trans>Deny</Trans>
                  </Button>
                </>
              ) : (
                <p role="status">
                  {approval.decision === "allow"
                    ? t`Allowed once`
                    : approval.decision === "deny"
                      ? t`Denied`
                      : t`Approval expired or closed. No action was approved.`}
                </p>
              )}
            </div>
          ))}
          {runActive(run) ? (
            <Button
              variant="destructive"
              disabled={agent.pending || run.cancellationRequested}
              onClick={() => void agent.cancel(run)}
            >
              <Trans>Stop local agent</Trans>
            </Button>
          ) : null}
        </section>
      ))}
    </div>
  );
}
