import { Trans, useLingui } from "@lingui/react/macro";
import type { Space } from "@rakazo/contracts";
import { isIdentityConfirmationRequired } from "@rakazo/contracts";
import {
  cancelResponseBody,
  ResponseBodyTooLargeError,
  readBoundedJsonResponse,
} from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useLayoutEffect, useRef, useState } from "react";

import { authClient } from "../../lib/auth/auth";
import { reportClientError } from "../../lib/platform/monitoring";
import { useSave } from "../../lib/query/query";
import {
  recheckSessionOnUnauthorized,
  selectedSpaceId,
  subscribeSpaceSelection,
  withSpaceHeaders,
} from "../../lib/query/rpc";

import { errorText } from "../../lib/query/user-error";

import { useIdentityConfirmation } from "../account/ConfirmIdentityDialog";

import { SuccessPop } from "../ai/primitives";

import { SettingsRow } from "./SettingsRows";

export function AccountDataSettings({
  onImported,
  onImportAgent,
}: {
  onImported?: (spaces: Space[]) => Promise<void> | void;
  onImportAgent?: () => void;
}) {
  const { t } = useLingui();
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const fileInput = useRef<HTMLInputElement>(null);
  const session = authClient.useSession();
  const spaceId = selectedSpaceId();
  const owner = session.data?.user.id;
  const sessionId = session.data?.session.id;
  const active = useRef<AbortController | null>(null);
  const [imported, setImported] = useState<"done" | "reload" | null>(null);
  useLayoutEffect(() => {
    setImported(null);
    const stop = () => {
      active.current?.abort();
      active.current = null;
    };
    const unsubscribe = subscribeSpaceSelection(stop);
    return () => {
      unsubscribe();
      stop();
    };
  }, [owner, sessionId, spaceId]);
  const transfer = useSave({
    save: async (action: "export" | File, rpc) => {
      const attempt = new AbortController();
      active.current = attempt;
      const { signal } = attempt;
      const current = () => !signal.aborted && spaceId === selectedSpaceId();
      const options = { context: { spaceId }, signal };
      try {
        if (action === "export") {
          const { token } = await withIdentityConfirmation(
            () => rpc.export.accountToken(undefined, options),
            signal,
            current,
          );
          if (!current()) return null;
          const link = document.createElement("a");
          link.href = `/api/account/export?token=${encodeURIComponent(token)}`;
          link.download = "";
          link.click();
          return null;
        }
        if (!action.size || action.size > 4 * 1024 ** 3)
          throw new Error(t`Invalid account archive`);
        let response: Response;
        try {
          response = await fetch("/api/account/import", {
            method: "POST",
            headers: withSpaceHeaders({ "content-type": "application/zip" }, spaceId),
            credentials: "include",
            redirect: "error",
            signal,
            body: action,
          });
        } catch {
          if (!current()) return null;
          throw new Error(t`Could not reach the server`);
        }
        if (!current()) {
          cancelResponseBody(response);
          return null;
        }
        recheckSessionOnUnauthorized(response.status);
        if (!response.ok) {
          let body: unknown;
          try {
            body = await readBoundedJsonResponse<unknown>(response, 64 * 1024, signal);
          } catch (error) {
            if (!(error instanceof SyntaxError || error instanceof ResponseBodyTooLargeError))
              throw error;
          }
          throw new Error(
            body && typeof body === "object" && "error" in body && typeof body.error === "string"
              ? body.error
              : t`Could not continue`,
          );
        }
        cancelResponseBody(response);
        // Refresh failure must never replay an import that already committed.
        if (onImported) {
          try {
            const { spaces } = await rpc.spaces.list(undefined, options);
            if (!current()) return null;
            await onImported(spaces);
          } catch (error) {
            if (!current()) return null;
            reportClientError(error, "account.import.refresh");
            return "reload" as const;
          }
        }
        return current() ? ("done" as const) : null;
      } catch (error) {
        if (!current()) return null;
        throw error;
      } finally {
        if (active.current === attempt) active.current = null;
      }
    },
    onSaved: setImported,
  });
  const pending = transfer.pending ? (transfer.input === "export" ? "export" : "import") : null;
  const error =
    !transfer.error || isIdentityConfirmationRequired(transfer.error)
      ? null
      : errorText(transfer.error, t`Could not continue`);

  function start(action: "export" | File) {
    if (pending) return;
    setImported(null);
    transfer.run(action);
  }
  return (
    <>
      <SettingsRow
        label={<Trans>Your data</Trans>}
        control={
          <>
            {imported ? <SuccessPop label={t`Done`} /> : null}
            <Button
              variant="secondary"
              size="sm"
              aria-label={t`Export data`}
              data-testid="account-export"
              disabled={pending !== null}
              aria-busy={pending === "export"}
              onClick={() => start("export")}
            >
              {pending === "export" ? <Spinner aria-hidden /> : null}
              <Trans>Export</Trans>
            </Button>
            {imported === "reload" ? (
              <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
                <Trans>Reload</Trans>
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                aria-label={t`Import data`}
                data-testid="account-import"
                disabled={pending !== null}
                aria-busy={pending === "import"}
                onClick={() => fileInput.current?.click()}
              >
                {pending === "import" ? <Spinner aria-hidden /> : null}
                <Trans>Import</Trans>
              </Button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".zip,application/zip"
              hidden
              data-testid="account-import-file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) start(file);
              }}
            />
          </>
        }
      >
        {error ? (
          <p role="alert" className="mt-2 text-body-sm text-destructive">
            {error}
          </p>
        ) : null}
      </SettingsRow>
      {onImportAgent ? (
        <SettingsRow
          label={<Trans>Agent from another app</Trans>}
          control={
            <Button
              variant="secondary"
              size="sm"
              aria-label={t`Import an agent`}
              data-testid="agent-import-open"
              disabled={pending !== null}
              onClick={onImportAgent}
            >
              <Trans>Import</Trans>
            </Button>
          }
        />
      ) : null}
      {identityDialog}
    </>
  );
}
