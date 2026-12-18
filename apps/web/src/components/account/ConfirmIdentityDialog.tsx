import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { AccountSecurity } from "@rakazo/contracts";
import { runWithIdentityConfirmation } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@rakazo/ui-web";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  confirmIdentity,
  fetchAccountSecurity,
  requestIdentityCode,
} from "../../lib/auth/account-security";
import { authClient } from "../../lib/auth/auth";
import { runSsoFlow } from "../../lib/auth/sso-flow";
import { selectedSpaceId } from "../../lib/query/rpc";
import { authErrorText, errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";

export function ConfirmIdentityDialog({
  onDone,
  isCurrent,
  signal,
}: {
  onDone: (confirmed: boolean) => void;
  isCurrent: () => boolean;
  signal: AbortSignal;
}) {
  const { t } = useLingui();
  const id = useId();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef(new AbortController());
  const busy = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const current = () => !controller.current.signal.aborted && !signal.aborted && isCurrent();
  useEffect(() => {
    const attempt = new AbortController();
    controller.current = attempt;
    const requestSignal = AbortSignal.any([attempt.signal, signal]);
    void fetchAccountSecurity(requestSignal)
      .then((value) => {
        if (requestSignal.aborted || !current()) return;
        setSecurity(value);
        if (
          !(value.hasPassword && value.passwordChangeEnabled !== false) &&
          !value.emailDeletion &&
          !value.sso
        )
          setError(t`Could not continue`);
      })
      .catch((cause) => {
        if (!requestSignal.aborted && current()) setError(errorText(cause, t`Could not continue`));
      });
    return () => attempt.abort();
  }, [signal]);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "hidden") done.current(false);
  });
  useTimeout(() => done.current(false), 60_000, signal);
  async function action(run: (signal: AbortSignal) => Promise<unknown>, after: () => void) {
    if (busy.current || !current()) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const requestSignal = AbortSignal.any([controller.current.signal, signal]);
    try {
      await run(requestSignal);
      if (!requestSignal.aborted && current()) after();
    } catch (cause) {
      if (current()) setError(errorText(cause, t`Could not continue`));
    } finally {
      busy.current = false;
      if (current()) setPending(false);
    }
  }
  const usePassword = Boolean(security?.hasPassword && security.passwordChangeEnabled !== false);
  const proof = usePassword ? password : sent && code.length === 6 ? code : "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDone(false);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm it's you</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!proof) return;
            const body = usePassword ? { password } : { code };
            setPassword("");
            setCode("");
            void action(
              (requestSignal) => confirmIdentity(body, requestSignal),
              () => onDone(true),
            );
          }}
        >
          {security ? (
            usePassword ? (
              <div>
                <Label htmlFor={`${id}-password`}>
                  <Trans>Current password</Trans>
                </Label>
                <Input
                  id={`${id}-password`}
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  disabled={pending}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            ) : (
              <>
                {security.sso ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    disabled={pending}
                    onClick={() =>
                      void action(
                        async () => {
                          const result = await runSsoFlow(
                            (disableRedirect, callbackURL) => {
                              if (!current()) throw new DOMException("Cancelled", "AbortError");
                              return authClient.signIn.social({
                                provider: "oidc",
                                disableRedirect,
                                additionalData: { reauthenticate: true },
                                callbackURL: callbackURL(window.location.href),
                                errorCallbackURL: callbackURL(window.location.href),
                              });
                            },
                            [window.location.href],
                          );
                          if (result.error)
                            throw new Error(authErrorText(result.error, t`Could not continue`));
                        },
                        () => onDone(true),
                      )
                    }
                  >
                    <Trans>Sign in again</Trans>
                  </Button>
                ) : null}
                {sent ? (
                  <div>
                    <Label htmlFor={`${id}-code`}>
                      <Trans>Confirmation code</Trans>
                    </Label>
                    <Input
                      id={`${id}-code`}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      autoFocus
                      value={code}
                      disabled={pending}
                      onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                ) : null}
                {security.emailDeletion ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    disabled={pending}
                    onClick={() =>
                      void action(requestIdentityCode, () => {
                        setCode("");
                        setSent(true);
                      })
                    }
                  >
                    <Trans>Send confirmation code</Trans>
                  </Button>
                ) : null}
              </>
            )
          ) : null}
          {error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
          {usePassword || sent ? (
            <Button type="submit" className="w-full" disabled={pending || !proof}>
              <Trans>Continue</Trans>
            </Button>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Only retries the protected action once, while its original owner remains current. */
export function useIdentityConfirmation() {
  const session = authClient.useSession();
  const owner = `${session.data?.user.id ?? ""}/${session.data?.session.id ?? ""}/${selectedSpaceId() ?? ""}`;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    lifetime.current = new AbortController();
    return () => lifetime.current.abort();
  }, [owner]);
  const [prompt, setPrompt] = useState<{ signal: AbortSignal; isCurrent: () => boolean } | null>(
    null,
  );
  const settle = useRef<((confirmed: boolean) => void) | null>(null);
  const onDone = useCallback((confirmed: boolean) => {
    settle.current?.(confirmed);
    settle.current = null;
    setPrompt(null);
  }, []);
  useEffect(
    () => () => {
      settle.current?.(false);
      settle.current = null;
    },
    [],
  );
  const withIdentityConfirmation = <T,>(
    action: () => Promise<T>,
    signal: AbortSignal = lifetime.current.signal,
    isCurrent: () => boolean = () =>
      ownerRef.current === owner &&
      `${session.data?.user.id ?? ""}/${session.data?.session.id ?? ""}/${selectedSpaceId() ?? ""}` ===
        owner,
  ) =>
    runWithIdentityConfirmation(
      () => {
        signal.throwIfAborted();
        if (!isCurrent()) throw new DOMException("Cancelled", "AbortError");
        return action();
      },
      () =>
        new Promise<boolean>((resolve) => {
          if (signal.aborted || !isCurrent()) {
            resolve(false);
            return;
          }
          settle.current?.(false);
          const cancel = () => onDone(false);
          signal.addEventListener("abort", cancel, { once: true });
          settle.current = (confirmed) => {
            signal.removeEventListener("abort", cancel);
            resolve(confirmed && !signal.aborted && isCurrent());
          };
          setPrompt({ signal, isCurrent });
        }),
    );
  return {
    withIdentityConfirmation,
    cancel: () => onDone(false),
    identityDialog: prompt ? (
      <ConfirmIdentityDialog onDone={onDone} isCurrent={prompt.isCurrent} signal={prompt.signal} />
    ) : null,
  };
}
