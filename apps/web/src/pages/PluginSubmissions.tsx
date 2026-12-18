import { Trans, useLingui } from "@lingui/react/macro";
import type {
  PluginSubmission,
  PluginSubmissionReview,
  PluginSubmissionStatus,
} from "@rakazo/contracts";
import { integrationPageUrl } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  OptionSelect,
  Spinner,
  Textarea,
} from "@rakazo/ui-web";
import { ArrowLeft, ArrowUpRight, Plug } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, Navigate } from "react-router-dom";
import { WindowChrome } from "../components/WindowChrome";
import { authClient } from "../lib/auth/auth";
import { useSave } from "../lib/query/query";
import {
  currentSpaceSelectionGeneration,
  rpc,
  selectedSpaceId,
  subscribeSpaceSelection,
} from "../lib/query/rpc";
import { errorText } from "../lib/query/user-error";

export function PluginSubmissionsPage() {
  const { t } = useLingui();
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Link to="/app" className="rounded-lg p-2" aria-label={t`Back`}>
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="font-medium">
          <Trans>Plugin submissions</Trans>
        </h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 py-6">
          <PluginSubmissionsPanel />
        </div>
      </main>
    </div>
  );
}

/** Recreate private review state for every account, session or Space generation. */
export function PluginSubmissionsPanel() {
  const session = authClient.useSession();
  const owner = `${session.data?.user.id ?? ""}/${session.data?.session.id ?? ""}`;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const generation = useSyncExternalStore(
    subscribeSpaceSelection,
    currentSpaceSelectionGeneration,
    () => 0,
  );
  if (session.isPending) return <Spinner />;
  if (!session.data) return null;
  return (
    <Reviews
      key={`${owner}/${generation}`}
      generation={generation}
      ownsSession={() => ownerRef.current === owner}
    />
  );
}

function ExternalLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex max-w-full items-center gap-1 break-all text-muted-foreground hover:text-foreground"
    >
      <span>{href.replace(/^https?:\/\//, "")}</span>
      <ArrowUpRight className="size-3 shrink-0" />
    </a>
  );
}

function Reviews({ generation, ownsSession }: { generation: number; ownsSession: () => boolean }) {
  const { t } = useLingui();
  const [spaceId] = useState(selectedSpaceId);
  const [origin] = useState(() => window.location.origin);
  const ownerRef = useRef(ownsSession);
  ownerRef.current = ownsSession;
  const lifetime = useRef(new AbortController());
  const current = useCallback(
    (attempt: AbortController) =>
      attempt === lifetime.current &&
      !attempt.signal.aborted &&
      ownerRef.current() &&
      currentSpaceSelectionGeneration() === generation &&
      selectedSpaceId() === spaceId &&
      window.location.origin === origin,
    [generation, spaceId, origin],
  );
  const [authority, setAuthority] = useState<"loading" | "allowed" | "denied" | "error">("loading");
  const [retryAuthority, setRetryAuthority] = useState(0);
  const [status, setStatus] = useState<PluginSubmissionStatus>("pending");
  const [rows, setRows] = useState<PluginSubmission[]>([]);
  const [loading, setLoading] = useState(false);

  const [reload, setReload] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<PluginSubmission | null>(null);
  const [reason, setReason] = useState("");
  const listGeneration = useRef(0);
  const options = (attempt: AbortController) => ({ signal: attempt.signal, context: { spaceId } });

  useEffect(() => {
    const attempt = new AbortController();
    lifetime.current = attempt;

    setRejecting(null);
    setReload(false);
    setAuthority("loading");
    setRows([]);
    setError(null);
    void rpc
      .me(undefined, { signal: attempt.signal, context: { spaceId } })
      .then((me) => {
        if (current(attempt)) setAuthority(me.isDeploymentOwner ? "allowed" : "denied");
      })
      .catch((err) => {
        if (current(attempt)) {
          setAuthority("error");
          setError(errorText(err, t`Couldn't load submissions`));
        }
      });
    return () => attempt.abort();
  }, [current, spaceId, retryAuthority, t]);

  async function load() {
    const attempt = lifetime.current,
      ticket = ++listGeneration.current;
    if (!current(attempt)) return;
    setLoading(true);
    setError(null);
    try {
      const list = await rpc.marketplace.submissions({ status }, options(attempt));
      if (!current(attempt) || ticket !== listGeneration.current) return;
      setRows(list);
      setReload(false);
    } catch (err) {
      if (current(attempt) && ticket === listGeneration.current) {
        setRows([]);
        setReload(true);
        setError(errorText(err, t`Couldn't load submissions`));
      }
      throw err;
    } finally {
      if (current(attempt) && ticket === listGeneration.current) setLoading(false);
    }
  }
  // Each filter invalidates an earlier response, including a response from before Reload.
  useEffect(() => {
    if (authority === "allowed") void bestEffort("PluginSubmissions load", load());
    return () => {
      listGeneration.current++;
    };
  }, [authority, status]);

  const decision = useSave({
    save: async (input: PluginSubmissionReview, client) => {
      const attempt = lifetime.current;
      if (!current(attempt) || reload || loading) return;
      setError(null);
      try {
        await client.marketplace.review(input, options(attempt));
      } catch (err) {
        if (current(attempt)) {
          setReload(true);
          setError(
            errorText(
              err,
              input.decision === "approve"
                ? t`Could not approve plugin`
                : t`Could not reject plugin`,
            ),
          );
        }
        throw err;
      }
      if (!current(attempt)) return;
      setRejecting(null);
      setReason("");
      await load();
    },
  });
  const pending = decision.pending ? decision.input?.id : null;
  const review = decision.run;

  if (authority === "denied") return <Navigate to="/app" replace />;
  if (authority === "loading")
    return (
      <div className="grid place-items-center py-10">
        <Spinner aria-label={t`Loading…`} />
      </div>
    );
  return (
    <div className="space-y-5" data-testid="plugin-submissions">
      {authority === "allowed" ? (
        <OptionSelect
          aria-label={t`Plugin submissions`}
          value={status}
          disabled={pending !== null}
          onValueChange={(event) => {
            if (decision.pending) return;
            listGeneration.current++;
            setRows([]);
            setError(null);
            setStatus(event as PluginSubmissionStatus);
          }}
          options={[
            { value: "pending", label: t`Pending` },
            { value: "approved", label: t`Approved` },
            { value: "rejected", label: t`Rejected` },
          ]}
        />
      ) : null}
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-body text-destructive">
          <span>{error}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={loading || pending !== null}
            onClick={() =>
              authority === "error"
                ? setRetryAuthority((value) => value + 1)
                : void bestEffort("PluginSubmissions load", load())
            }
          >
            <Trans>Reload</Trans>
          </Button>
        </div>
      ) : null}
      {loading ? (
        <Spinner aria-label={t`Loading…`} />
      ) : authority === "allowed" && rows.length === 0 && !error ? (
        <p className="text-muted-foreground">
          <Trans>No submissions</Trans>
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-xl border border-border">
        {rows.map((row) => (
          <li
            key={row.id}
            aria-label={row.name}
            className="space-y-3 p-4"
            data-testid="plugin-submission"
          >
            <div className="flex flex-wrap items-start gap-3">
              <Plug className="size-6 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1 space-y-1 text-body-sm">
                <h2 className="break-words text-body-lg font-medium">{row.name}</h2>
                {row.source ? (
                  <div>
                    <ExternalLink href={row.source} />
                  </div>
                ) : null}
                {row.claim ? (
                  <div>
                    <ExternalLink href={integrationPageUrl(row.claim, window.location.origin)} />
                  </div>
                ) : null}
                {row.website ? (
                  <div>
                    <ExternalLink href={row.website} />
                  </div>
                ) : null}
                <p className="break-all text-muted-foreground">{row.email}</p>
              </div>
              {row.status === "pending" ? (
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={pending !== null || reload || loading}
                    onClick={() => {
                      setReason("");
                      setRejecting(row);
                    }}
                  >
                    <Trans>Reject</Trans>
                  </Button>
                  <Button
                    size="sm"
                    disabled={pending !== null || reload || loading}
                    onClick={() =>
                      void review({ id: row.id, revision: row.revision, decision: "approve" })
                    }
                  >
                    {pending === row.id ? <Trans>Approving…</Trans> : <Trans>Approve</Trans>}
                  </Button>
                </div>
              ) : null}
            </div>
            {row.description ? (
              <p className="whitespace-pre-wrap break-words text-body" dir="auto">
                {row.description}
              </p>
            ) : null}
            {row.testing ? (
              <details className="text-body-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  <Trans>Testing</Trans>
                </summary>
                <p className="mt-2 whitespace-pre-wrap break-words" dir="auto">
                  {row.testing}
                </p>
              </details>
            ) : null}
            {row.reason ? (
              <p
                className="whitespace-pre-wrap break-words text-body-sm text-destructive"
                dir="auto"
              >
                {row.reason}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open && pending === null) setRejecting(null);
        }}
      >
        <DialogContent>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (rejecting && reason.trim())
                void review({
                  id: rejecting.id,
                  revision: rejecting.revision,
                  decision: "reject",
                  reason: reason.trim(),
                });
            }}
          >
            <DialogHeader>
              <DialogTitle>
                <Trans>Reject submission</Trans>
              </DialogTitle>
            </DialogHeader>
            <Textarea
              aria-label={t`Reason`}
              placeholder={t`Reason`}
              value={reason}
              maxLength={1000}
              required
              autoFocus
              disabled={pending !== null}
              onChange={(event) => setReason(event.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={pending !== null}
                onClick={() => setRejecting(null)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button type="submit" disabled={!reason.trim() || pending !== null || reload}>
                <Trans>Reject</Trans>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
