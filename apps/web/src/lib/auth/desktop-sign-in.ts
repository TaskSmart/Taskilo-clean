import { t } from "@lingui/core/macro";
import type { RakazoDesktop } from "@rakazo/contracts";
import {
  DESKTOP_SIGN_IN_CALLBACK_PATH,
  DESKTOP_SIGN_IN_EXCHANGE_PATH,
  DESKTOP_SIGN_IN_PORT_MIN,
  SSO_CALLBACK_PATH,
} from "@rakazo/contracts";
import { requestDeadline, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { SsoResult } from "./sso-flow";

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

export async function runDesktopSignIn(
  oauth: RakazoDesktop["oauth"],
  begin: (disableRedirect: boolean, callbackURL: (url: string) => string) => Promise<SsoResult>,
  callbackURLs: readonly string[],
  signal: AbortSignal,
): Promise<SsoResult> {
  const failure = t`Could not continue`;
  const origin = window.location.origin;
  if (!oauth.open || !origin.startsWith("https:") || !crypto.subtle) throw new Error(failure);
  const state = crypto.randomUUID();
  const port = DESKTOP_SIGN_IN_PORT_MIN + (crypto.getRandomValues(new Uint16Array(1))[0]! % 16_384);
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const callbackURL = (destination: string) => {
    const callback = new URL(SSO_CALLBACK_PATH, origin);
    callback.searchParams.set("returnTo", new URL(destination, window.location.href).href);
    callback.searchParams.set("nonce", state);
    callback.searchParams.set("desktopPort", String(port));
    callback.searchParams.set("desktopChallenge", challenge);
    return callback.href;
  };
  const deadline = requestDeadline(5 * 60_000, failure, signal);
  let unsubscribe: (() => void) | undefined;
  let browserURL: string | undefined;
  try {
    deadline.signal.throwIfAborted();
    const result = await withAbort(begin(true, callbackURL), deadline.signal);
    if (result.error) return result;
    const authorization = URL.parse(result.data?.url ?? "");
    if (authorization?.protocol !== "https:" || !authorization.searchParams.get("state"))
      throw new Error(failure);
    const proxy = new URL("/api/auth/expo-authorization-proxy", origin);
    proxy.searchParams.set("authorizationURL", authorization.href);
    proxy.searchParams.set("state", state);
    proxy.searchParams.set(
      "redirect_uri",
      `http://127.0.0.1:${port}${DESKTOP_SIGN_IN_CALLBACK_PATH}`,
    );
    browserURL = proxy.href;
    const returned = new Promise<string>((resolve) => {
      unsubscribe = oauth.onCallback((callback) => {
        if (callback.state === state) resolve(callback.code);
      });
    });
    const [, code] = await withAbort(
      Promise.all([oauth.open(browserURL), returned]),
      deadline.signal,
    );
    const response = await fetch(`/api/auth${DESKTOP_SIGN_IN_EXCHANGE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, state, verifier }),
      signal: deadline.signal,
    });
    if (!response.ok) throw new Error(failure);
    const body: { destination?: string } = await response.json();
    const destination = URL.parse(body.destination ?? "");
    if (
      !destination ||
      destination.origin !== origin ||
      !callbackURLs.some(
        (url) => new URL(url, window.location.href).pathname === destination.pathname,
      )
    )
      throw new Error(failure);
    deadline.signal.throwIfAborted();
    window.location.assign(destination.href);
    return result;
  } finally {
    deadline.dispose();
    unsubscribe?.();
    if (browserURL && oauth.cancel)
      await bestEffort("close desktop sign-in listener", oauth.cancel(browserURL));
  }
}
