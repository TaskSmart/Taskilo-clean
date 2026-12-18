import { t } from "@lingui/core/macro";
import type { AuthCapabilities } from "@rakazo/contracts";
import { hostMatchesPasskeyRpId, passkeyOfferDismissedKey, shouldOfferPasskey } from "@rakazo/core";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Alert, Platform } from "react-native";
import type * as NativePasskeys from "react-native-passkeys";
import {
  authHeaders,
  beginMobileAuthentication,
  currentApiBase,
  fetchMobileJson,
} from "../api/api";
import { authResponseErrorText, errorText } from "../api/user-error";
import { t as translate } from "../i18n/i18n";

import { passwordResetCapabilities } from "./api-auth";

export type MobilePasskey = {
  id: string;
  name: string | null;
  createdAt?: string;
};

type CreationOptions = Parameters<typeof NativePasskeys.create>[0];

type RequestOptions = Parameters<typeof NativePasskeys.get>[0];

let native: Promise<typeof NativePasskeys | null> | undefined;

function loadNative() {
  // OTA updates must remain usable on an older binary without this module.
  native ??= import("react-native-passkeys")
    .then((module) => (module.isSupported() ? module : null))
    .catch(() => null);
  return native;
}

function serverMatchesRp(apiBase: string, rpId: string | null | undefined) {
  const associated: unknown = Constants.expoConfig?.extra?.passkeyRpIds;
  if (!rpId || !Array.isArray(associated) || !associated.includes(rpId.toLowerCase())) return false;
  const url = new URL(apiBase);
  return url.protocol === "https:" && hostMatchesPasskeyRpId(url.hostname, rpId);
}

export async function passkeysAvailable(
  capabilities: Pick<AuthCapabilities, "passkeyRpId" | "nativePasskeys"> | null | undefined,
) {
  if (!serverMatchesRp(currentApiBase(), capabilities?.passkeyRpId)) return false;
  const platform = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : null;
  return Boolean(platform && capabilities?.nativePasskeys?.[platform] && (await loadNative()));
}

function httpsHostMatchesRp(url: string, rpId: string | undefined | null): boolean {
  if (!rpId) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    !parsed.username &&
    !parsed.password &&
    parsed.protocol === "https:" &&
    hostMatchesPasskeyRpId(parsed.hostname, rpId)
  );
}

function browserPasskeyUrl(
  apiBase: string,
  capabilities: Pick<AuthCapabilities, "passkeyRpId" | "passkeySignInUrl"> | null | undefined,
): string | null {
  const rpId = capabilities?.passkeyRpId;
  const signInUrl = capabilities?.passkeySignInUrl;
  if (!signInUrl || !httpsHostMatchesRp(apiBase, rpId) || !httpsHostMatchesRp(signInUrl, rpId)) {
    return null;
  }
  const url = new URL(signInUrl);
  return url.pathname === "/api/auth/mobile-passkey" && !url.search && !url.hash ? url.href : null;
}

type SignInCapabilities = Pick<
  AuthCapabilities,
  "passkeyRpId" | "nativePasskeys" | "passkeySignInUrl"
>;
export async function passkeySignInAvailable(capabilities: SignInCapabilities | null) {
  return (
    Boolean(browserPasskeyUrl(currentApiBase(), capabilities)) || passkeysAvailable(capabilities)
  );
}

async function signInWithBrowserPasskey(
  flow: ReturnType<typeof beginMobileAuthentication>,
  expectedUrl: string,
): Promise<boolean> {
  const start = await fetchMobileJson<{ url?: string; verifier?: string }>(
    `${flow.apiBase}/api/auth/mobile-passkey/start`,
    { credentials: "omit", redirect: "error", method: "POST", headers: { origin: "rakazo://" } },
    {},
  );
  if (
    !start.response.ok ||
    start.invalidJson ||
    typeof start.body.url !== "string" ||
    typeof start.body.verifier !== "string" ||
    !start.body.verifier
  ) {
    throw new Error(passkeyErrorText(start.response.status, start.body, start.invalidJson));
  }
  flow.requireCurrent();
  const destination = new URL(start.body.url);
  if (!/^[A-Za-z0-9_-]{43}$/.test(destination.searchParams.get("challenge") ?? ""))
    throw new Error(t`Could not continue`);
  destination.searchParams.delete("challenge");
  if (destination.href !== expectedUrl) throw new Error(t`Could not continue`);
  const scheme = Constants.expoConfig?.scheme === "taskilo-staging" ? "taskilo-staging" : "taskilo";
  const { openAuthSessionAsync } = await import("expo-web-browser").catch(() => {
    throw new Error(t`Could not continue`);
  });
  flow.requireCurrent();
  const page = new URL(start.body.url);
  if (scheme === "taskilo-staging") page.searchParams.set("app", "staging");
  const result = await openAuthSessionAsync(page.href, `${scheme}://sign-in`, {
    preferEphemeralSession: true,
  });
  if (result.type !== "success") return false;
  const callback = new URL(result.url);
  if (
    callback.protocol !== `${scheme}:` ||
    callback.username ||
    callback.password ||
    callback.hash ||
    callback.searchParams.getAll("code").length !== 1 ||
    callback.host !== "sign-in" ||
    (callback.pathname && callback.pathname !== "/")
  ) {
    throw new Error(t`Could not continue`);
  }
  const code = callback.searchParams.get("code");
  if (!code) throw new Error(t`Could not continue`);
  flow.requireCurrent();
  const { response, body, invalidJson } = await fetchMobileJson<{ token?: string }>(
    `${flow.apiBase}/api/auth/mobile-passkey/exchange`,
    {
      credentials: "omit",
      redirect: "error",
      method: "POST",
      headers: { "content-type": "application/json", origin: "rakazo://" },
      body: JSON.stringify({ code, verifier: start.body.verifier }),
    },
    {},
  );
  if (!response.ok || invalidJson)
    throw new Error(passkeyErrorText(response.status, body, invalidJson));
  await flow.accept(response, body);
  return true;
}

function cancelled(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : "";
  const message = "message" in error ? error.message : "";
  return /cancel|NotAllowedError|AbortError/i.test(`${String(code)} ${String(message)}`);
}

let inFlight = false;

async function ceremony(
  register: boolean,
  capabilities?: SignInCapabilities | null,
): Promise<boolean> {
  if (inFlight) return false;
  inFlight = true;
  try {
    const flow = beginMobileAuthentication();
    if (!register && capabilities && !(await passkeysAvailable(capabilities))) {
      flow.requireCurrent();
      const url = browserPasskeyUrl(flow.apiBase, capabilities);
      if (!url) throw new Error(t`Could not continue`);
      return await signInWithBrowserPasskey(flow, url);
    }
    const module = await loadNative();
    if (!module) throw new Error(translate("Could not continue"));
    const headers = register ? await authHeaders() : {};
    flow.requireCurrent();
    // Keep the OS cookie jar out: iOS otherwise appends the challenge cookie twice.
    const request = { credentials: "omit" as const, headers: { origin: "rakazo://", ...headers } };
    const options = await fetchMobileJson<CreationOptions & RequestOptions>(
      `${flow.apiBase}/api/auth/passkey/generate-${register ? "register" : "authenticate"}-options`,
      request,
      {} as CreationOptions & RequestOptions,
    );
    if (!options.response.ok || options.invalidJson)
      throw new Error(passkeyErrorText(options.response.status, options.body, options.invalidJson));
    if (!serverMatchesRp(flow.apiBase, register ? options.body.rp?.id : options.body.rpId))
      throw new Error(translate("Could not continue"));
    const cookie = challengeCookie(options.response);
    flow.requireCurrent();
    let credential:
      | Awaited<ReturnType<typeof NativePasskeys.create>>
      | Awaited<ReturnType<typeof NativePasskeys.get>>;
    try {
      credential = register ? await module.create(options.body) : await module.get(options.body);
    } catch (error) {
      if (cancelled(error)) return false;
      throw new Error(translate("Could not continue"));
    }
    if (!credential) return false;
    flow.requireCurrent();
    const verified = await fetchMobileJson<unknown>(
      `${flow.apiBase}/api/auth/passkey/verify-${register ? "registration" : "authentication"}`,
      {
        credentials: "omit",
        method: "POST",
        headers: { "content-type": "application/json", origin: "rakazo://", cookie, ...headers },
        body: JSON.stringify({ response: credential }),
      },
      {},
    );
    if (register) flow.requireCurrent();
    if (!verified.response.ok || verified.invalidJson)
      throw new Error(
        passkeyErrorText(verified.response.status, verified.body, verified.invalidJson),
      );
    if (!register) await flow.accept(verified.response, verified.body);
    return true;
  } finally {
    inFlight = false;
  }
}

export const signInWithPasskey = (capabilities?: SignInCapabilities | null) =>
  ceremony(false, capabilities);

export const addPasskey = () => ceremony(true);

function challengeCookie(response: Response) {
  const match = response.headers
    .get("set-cookie")
    ?.match(/(?:^|,\s*)((?:__Secure-)?better-auth\.better-auth-passkey)=([^;,]*)/);
  if (!match?.[2]) throw new Error(translate("Could not continue"));
  return `${match[1]}=${match[2]}`;
}

function passkeyErrorText(status: number, body: unknown, invalidJson?: boolean): string {
  const code = body && typeof body === "object" && "code" in body ? body.code : undefined;
  if (code === "SESSION_NOT_FRESH") return t`Sign in again`;
  return authResponseErrorText(status, body, invalidJson);
}

async function passkeyRequest(path: string, body?: unknown) {
  const flow = beginMobileAuthentication();
  const headers = await authHeaders();
  flow.requireCurrent();
  const result = await fetchMobileJson<unknown>(
    `${flow.apiBase}/api/auth/passkey/${path}`,
    {
      credentials: "omit",
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", origin: "rakazo://", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    {},
  );
  flow.requireCurrent();
  if (!result.response.ok || result.invalidJson)
    throw new Error(passkeyErrorText(result.response.status, result.body, result.invalidJson));
  return result.body;
}

export async function listPasskeys(): Promise<MobilePasskey[]> {
  const result = await passkeyRequest("list-user-passkeys");
  if (!Array.isArray(result)) throw new Error(translate("Could not continue"));
  return result.flatMap((key) =>
    key && typeof key.id === "string"
      ? [
          {
            id: key.id,
            name: typeof key.name === "string" && key.name.trim() ? key.name : null,
            createdAt: typeof key.createdAt === "string" ? key.createdAt : undefined,
          },
        ]
      : [],
  );
}

export async function renamePasskey(id: string, name: string): Promise<void> {
  await passkeyRequest("update-passkey", { id, name });
}

export async function deletePasskey(id: string): Promise<void> {
  await passkeyRequest("delete-passkey", { id });
}

const offered = new Set<string>();

/** Whether this account should see the one-time offer: right after signup, never after dismissal. */
async function passkeyOfferDue(userId: string): Promise<boolean> {
  const capabilities = await passwordResetCapabilities();
  if (!(await passkeysAvailable(capabilities))) return false;
  if ((await SecureStore.getItemAsync(passkeyOfferDismissedKey(userId))) === "1") return false;
  const { response, body } = await fetchMobileJson<{
    user?: {
      id?: string;
      createdAt?: string;
    };
    session?: {
      createdAt?: string;
    };
  } | null>(
    `${currentApiBase()}/api/auth/get-session`,
    { headers: { origin: "rakazo://", ...(await authHeaders()) } },
    null,
  );
  if (!response.ok || body?.user?.id !== userId || !body.user.createdAt || !body.session?.createdAt)
    return false;
  // Skip the list unless the session is the account's first one.
  const firstSession = {
    userCreatedAt: body.user.createdAt,
    sessionCreatedAt: body.session.createdAt,
    dismissed: false,
  };
  if (!shouldOfferPasskey({ ...firstSession, passkeyCount: 0 })) return false;
  return shouldOfferPasskey({ ...firstSession, passkeyCount: (await listPasskeys()).length });
}

/** Offers a passkey once after signup with a native alert; either answer ends the offer for good. */
/** Resolves true when it asked. */
export async function offerPasskeyOnce(userId: string, isActive: () => boolean): Promise<boolean> {
  if (offered.has(userId)) return false;
  offered.add(userId);
  let due: boolean;
  try {
    due = await passkeyOfferDue(userId);
  } catch {
    // A failed check decides nothing, so the next visit to the inbox asks again.
    offered.delete(userId);
    return false;
  }
  if (!due) return false;
  if (!isActive()) {
    offered.delete(userId);
    return false;
  }
  const dismiss = () =>
    void SecureStore.setItemAsync(passkeyOfferDismissedKey(userId), "1").catch(() => undefined);
  Alert.alert(t`Add a passkey for faster sign-in?`, undefined, [
    { text: t`Not now`, style: "cancel", onPress: dismiss },
    {
      text: t`Add passkey`,
      onPress: () => {
        dismiss();
        addPasskey().catch((error: unknown) =>
          Alert.alert(errorText(error, t`Could not continue`)),
        );
      },
    },
  ]);
  return true;
}

/** Test-only: forget the loaded native module and in-process offer state. */
export function resetPasskeysForTests(): void {
  native = undefined;
  inFlight = false;
  offered.clear();
}
