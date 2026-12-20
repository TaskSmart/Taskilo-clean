import type { ApiRequestContext } from "./endpoint-session";
import {
  aiConsentCoalesceKey,
  aiConsentListeners,
  authHeaders,
  beginMobileAuthentication,
  clearStoredValue,
  currentApiBase,
  currentSpaceSelectionGeneration,
  endpointChanges,
  endpointGeneration,
  fetchMobileJson,
  noteServerReachable,
  RPC_TIMEOUT_MS,
  readMobileJson,
  requestError,
  selectedSpaceId,
  setSelectedSpace,
  spaceSelectionGeneration,
  spaceSelectionRequestGeneration,
  withMobileResponse,
  writeStoredValue,
} from "./endpoint-session";

export type { ApiRequestContext, PendingSignOut } from "./endpoint-session";
export {
  aiConsentCoalesceKey,
  authHeaders,
  beginMobileAuthentication,
  clearStoredValue,
  configureClientBuild,
  currentApiBase,
  currentApiEndpointGeneration,
  currentSpaceSelectionGeneration,
  deliverSignOutRecord,
  endpointChangeInProgress,
  fetchMobileJson,
  flushPendingSignOut,
  httpError,
  isServerReachable,
  MAX_MOBILE_AUTH_RESPONSE_BYTES,
  nextSpaceSelectionRequest,
  noteServerReachable,
  promotePendingSignOut,
  queueEndpointChange,
  rawSelectedSpaceId,
  removePendingSignOut,
  savePendingSignOut,
  selectedSpaceId,
  setCachedApiBase,
  setSelectedSpace,
  subscribeAiConsentGranted,
  subscribeApiBase,
  subscribeServerReachable,
  subscribeSpaceSelection,
  writeStoredValue,
} from "./endpoint-session";

import type { AccountSecurity, Me, RpcInput, RpcOutput, RpcPath } from "@rakazo/contracts";
import { accountSecuritySchema, legacyAccountSecurity } from "@rakazo/contracts";
import type { ThreadSnapshotEvent as ThreadEvent } from "@rakazo/core";
import {
  aiConsentTargets,
  aiDataUsesForProcedure,
  cancelResponseBody,
  ensureAiDataConsent,
  IDLE_TIMEOUT_MS,
  isServerUnreachable,
  isUnreachableStatus,
  MAX_RPC_RESPONSE_BYTES,
  readBoundedJsonResponse,
  withAbort,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { followSelectedSpace } from "../billing/referral";
import { t as translate } from "../i18n/i18n";
import { resumeLiveNotifications } from "../notifications/live-notifications";
import { promptAiConsent, promptPageRevisionConsent } from "../settings/ai-consent";
import { clearSpace } from "./api-server.js";
import {
  clearSessionToken,
  currentSessionGeneration,
  loadSessionToken,
  saveVerifiedScope,
} from "./session";

import { authErrorText, errorText } from "./user-error";

export const SPACE_KEY = "rakazo.space_id";

export const SPACE_ROLLBACK_KEY = "rakazo.space_rollback";

export const MAX_MOBILE_RPC_RESPONSE_BYTES = MAX_RPC_RESPONSE_BYTES;

/** Inbox bootstrap reads safe to replay without a Space header during auth recovery. */
const SPACE_AUTH_RECOVERY_SAFE_PROCS = new Set(["spaces/list", "me"]);

followSelectedSpace(selectedSpaceId);

/** Includes pending selections that have not claimed the in-memory space yet. */
export function spaceSelectionSeq(): number {
  return spaceSelectionRequestGeneration;
}

/** Saves the Allow of a consent prompt shown outside the permissions screen. */
export async function allowPromptedAiConsent(
  input: RpcInput<"aiConsent/allow">,
  requestContext?: ApiRequestContext,
): Promise<void> {
  await rpc("aiConsent/allow", input, { requestContext });
  for (const listener of aiConsentListeners) listener();
}

export async function captureApiRequestContext(
  spaceId: string | null = selectedSpaceId(),
): Promise<ApiRequestContext> {
  const generation = currentSessionGeneration();
  const apiBase = currentApiBase();
  const endpoint = endpointGeneration;
  const headers = await authHeaders(spaceId);
  if (apiBase !== currentApiBase() || endpoint !== endpointGeneration || endpointChanges > 0) {
    throw new Error(translate("The server changed while starting the request"));
  }
  if (generation !== currentSessionGeneration())
    throw new Error(translate("Something went wrong. Try again."));
  return { apiBase, headers, sessionGeneration: generation, endpointGeneration: endpoint };
}

async function authenticateWithEmail(
  action: "sign-in" | "sign-up" | "sign-in-code",
  input: {
    email: string;
    password?: string;
    name?: string;
    otp?: string;
  },
) {
  const flow = beginMobileAuthentication(action);
  const apiBase = flow.apiBase;
  const { response, body } = await fetchMobileJson<unknown>(
    `${apiBase}/api/auth/${action === "sign-in-code" ? "sign-in/email-otp" : `${action}/email`}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: "rakazo://" },
      body: JSON.stringify(input),
    },
    {},
  );
  return flow.accept(response, body);
}

export function signInWithCode(email: string, otp: string, name?: string) {
  return authenticateWithEmail("sign-in-code", { email, otp, ...(name ? { name } : {}) });
}

export async function requestSignInCode(email: string): Promise<void> {
  const apiBase = currentApiBase();
  const generation = endpointGeneration;
  if (endpointChanges > 0) throw new Error(translate("Could not continue"));
  const { response, body } = await fetchMobileJson<unknown>(
    `${apiBase}/api/auth/email-otp/send-verification-otp`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: "rakazo://" },
      body: JSON.stringify({ email, type: "sign-in" }),
    },
  );
  if (apiBase !== currentApiBase() || generation !== endpointGeneration || endpointChanges > 0)
    throw new Error(translate("Could not continue"));
  if (!response.ok) throw new Error(authErrorText(body, translate("Could not continue")));
}

/** Revoking other sessions also refuses this one until the replacement is saved. */
let passwordChangesInFlight = 0;

export function passwordChangeInFlight() {
  return passwordChangesInFlight > 0;
}

export async function fetchAuthenticatedAccountJson<T>(
  path: string,
  init: RequestInit,
  invalidJsonFallback: T,
): Promise<{
  response: Response;
  body: T;
  invalidJson?: boolean;
}> {
  const context = await captureApiRequestContext(null);
  return withMobileResponse(
    `${context.apiBase}${path}`,
    { ...init, headers: { origin: "rakazo://", ...context.headers } },
    context.apiBase,
    async (response, signal) => {
      if (
        response.status === 401 &&
        context.headers.authorization &&
        context.apiBase === currentApiBase() &&
        context.sessionGeneration === currentSessionGeneration() &&
        !passwordChangesInFlight
      ) {
        await rejectSession();
      }
      if (!response.ok || init.method === "DELETE") {
        cancelResponseBody(response);
        return { response, body: invalidJsonFallback };
      }
      return readMobileJson(response, signal, invalidJsonFallback);
    },
  );
}

export async function signOut() {
  await bestEffort("api rpc", rpc("notifications/unregisterPush"));
  const headers = await authHeaders();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    await bestEffort(
      "api with abort",
      withAbort(
        fetch(`${currentApiBase()}/api/auth/sign-out`, {
          redirect: "error",
          method: "POST",
          headers: { "content-type": "application/json", origin: "rakazo://", ...headers },
          body: "{}",
          signal: controller.signal,
        }),
        controller.signal,
      ),
    );
  } finally {
    clearTimeout(timer);
  }
  const sessionCleared = await clearSessionToken();
  const spaceCleared = await clearSpace();
  if (!sessionCleared || !spaceCleared)
    throw new Error(translate("Could not clear the local session"));
}

const sessionRejectedListeners = new Set<() => void>();

/** Runs after the server rejected the stored session and it was cleared. */
export function subscribeSessionRejected(listener: () => void): () => void {
  sessionRejectedListeners.add(listener);
  return () => {
    sessionRejectedListeners.delete(listener);
  };
}

async function rejectSession() {
  // The server ended the session; the user never asked to leave. Keep the unsent
  // queue, so the app can report those messages before a sign-in deletes them.
  await clearSessionToken({ keepUnsent: true });
  for (const listener of sessionRejectedListeners) listener();
}

export type RpcOptions = {
  signal?: AbortSignal;
  timeoutMs?: number | null;
  requestContext?: ApiRequestContext;
  skipSpaceAuthRecovery?: boolean;
};

/** The body may be left out when the procedure takes none or every field is optional. */
export type RpcArgs<P extends RpcPath> =
  undefined extends RpcInput<P>
    ? [body?: RpcInput<P>, options?: RpcOptions]
    : {} extends RpcInput<P>
      ? [body?: RpcInput<P>, options?: RpcOptions]
      : [body: RpcInput<P>, options?: RpcOptions];

export function rpc<P extends RpcPath>(proc: P, ...args: RpcArgs<P>): Promise<RpcOutput<P>>;
export function rpc<T>(proc: string, body?: unknown, options?: RpcOptions): Promise<T>;
export function rpc<T>(proc: string, body: unknown = {}, options: RpcOptions = {}): Promise<T> {
  return sendRpc<T>(proc, body, options);
}

async function sendRpc<T>(
  proc: string,
  body: unknown,
  options: RpcOptions,
  recoveringSpace = false,
): Promise<T> {
  const requestEndpointGeneration = endpointGeneration;
  const requestSpaceGeneration = spaceSelectionGeneration;
  const requestSessionGeneration = currentSessionGeneration();
  const requestApiBase = options.requestContext?.apiBase ?? currentApiBase();
  const uses = aiDataUsesForProcedure(proc, body);
  const consentContext =
    options.requestContext ?? (uses.length ? await captureApiRequestContext() : undefined);
  for (const consentTarget of aiConsentTargets(body, proc)) {
    await ensureAiDataConsent({
      uses,
      status: () =>
        rpc("aiConsent/status", { uses, ...consentTarget }, { requestContext: consentContext }),
      prompt: consentTarget.pageId ? promptPageRevisionConsent : promptAiConsent,
      allow: (input) =>
        allowPromptedAiConsent(
          consentTarget.pageId
            ? { ...input, pageId: consentTarget.pageId }
            : consentTarget.settingsScope
              ? { ...input, settingsScope: consentTarget.settingsScope }
              : input,
          consentContext,
        ),
      coalesceKey: consentContext ? aiConsentCoalesceKey(consentContext) : undefined,
    });
  }
  // Abort with an explicit reason so every consumer of the signal (the fetch, the bounded body
  // read, and nested recovery calls that share this signal) reports the same cause.
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal?.reason ?? new Error("Request canceled"));
  if (options.signal?.aborted) cancel();
  else options.signal?.addEventListener("abort", cancel, { once: true });
  const timer =
    options.timeoutMs === null
      ? undefined
      : setTimeout(
          () =>
            controller.abort(
              Object.defineProperty(new Error("Request timed out"), "name", {
                value: "TimeoutError",
              }),
            ),
          options.timeoutMs ?? RPC_TIMEOUT_MS,
        );
  try {
    // Bind recovery to the Space + selection epoch this request was sent with:
    // a 401 arriving after the user switched Spaces — including A → B → A —
    // belongs to a stale request and must not touch the current selection.
    const requestHeaders = recoveringSpace
      ? await authHeaders(null)
      : (consentContext?.headers ?? (await authHeaders()));
    const requestSpaceId = requestHeaders["x-rakazo-space-id"];
    const endpointCurrent = () =>
      endpointChanges === 0 &&
      requestApiBase === currentApiBase() &&
      requestEndpointGeneration === endpointGeneration &&
      (consentContext?.endpointGeneration === undefined ||
        consentContext.endpointGeneration === endpointGeneration);
    // The outgoing call is closed before its credentials and server are replaced.
    // Allow only the pinned hang-up to leave. Its response stays subject to the usual checks.
    const closingPinnedCall =
      proc === "threads/endCall" &&
      endpointChanges > 0 &&
      requestApiBase === currentApiBase() &&
      options.requestContext?.sessionGeneration === currentSessionGeneration() &&
      Boolean(options.requestContext.headers.authorization);
    if (!endpointCurrent() && !closingPinnedCall)
      throw new Error(translate("The server changed while starting the request"));
    if (
      consentContext?.sessionGeneration !== undefined &&
      consentContext.sessionGeneration !== currentSessionGeneration()
    )
      throw new Error(translate("Something went wrong. Try again."));
    let res: Response;
    try {
      res = await fetch(`${consentContext?.apiBase ?? currentApiBase()}/rpc/${proc}`, {
        redirect: "error",
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "rakazo://",
          ...requestHeaders,
        },
        body: JSON.stringify({ json: body }),
        signal: controller.signal,
      });
    } catch (error) {
      // The native fetch reports an aborted request with an implementation detail
      // ("FetchRequestCanceledException") and an unreachable server with a native stack
      // location; say what happened instead.
      throw requestError(error, controller.signal);
    }
    if (endpointCurrent() && requestSessionGeneration === currentSessionGeneration())
      noteServerReachable(!isUnreachableStatus(res.status));
    if (proc === "vault/import" && res.status === 404) {
      cancelResponseBody(res);
      throw new Error(translate("Update your server to import logins."));
    }
    if (proc === "aiConsent/status" && res.status === 404) {
      cancelResponseBody(res);
      throw new Error(
        translate("Update your server to use AI data sharing in this mobile version."),
      );
    }
    const parsed: {
      json?: T;
    } = await readBoundedJsonResponse<{
      json?: T;
    }>(res, MAX_MOBILE_RPC_RESPONSE_BYTES, controller.signal).catch((error: unknown) => {
      // A proxy, or a server without this procedure, can fail with a body that is not JSON.
      if (!res.ok && error instanceof SyntaxError) return {};
      throw requestError(error, controller.signal);
    });
    if (!endpointCurrent())
      throw new Error(translate("The server changed while starting the request"));
    if (!res.ok) {
      // oRPC sends a failure as `{ json: { code, status, message } }`; the message is the
      // server's user-facing copy.
      const error = parsed.json as
        | {
            message?: unknown;
          }
        | undefined;
      const message = errorText(typeof error?.message === "string" ? error.message : "");
      const unauthorized = res.status === 401;
      // Without a Space header a 401 means the server no longer accepts the
      // session itself; Space recovery below probes the same way. Clearing it
      // bumps the session generation, so only the first rejection of a session
      // acts, and a 401 sent before a newer sign-in or a password change on
      // this device cannot clear the session that replaced it.
      if (
        unauthorized &&
        !requestSpaceId &&
        requestHeaders.authorization &&
        !options.requestContext &&
        !passwordChangesInFlight &&
        requestSessionGeneration === currentSessionGeneration()
      ) {
        await rejectSession();
      }
      // After a delete where SecureStore could not clear the stale id, restart
      // reloads it and the first RPCs 401. Probe once without a Space header:
      // success means the selection was inaccessible (clear it); failure means
      // the session itself is bad (restore the selection; it stays until
      // sign-in resets it). Never replay a mutation against the default
      // Space — only safe reads may retry as themselves; other procs probe
      // with spaces/list, then fail the original call.
      const previousSpaceId = selectedSpaceId();
      // Clear stale selection records, then re-persist a Space selected while
      // cleanup was in flight: check-then-clear cannot be atomic on
      // SecureStore, so reconcile afterwards instead of trusting the check.
      const clearStaleSpaceSelection = async () => {
        await clearStoredValue(SPACE_KEY);
        await clearStoredValue(SPACE_ROLLBACK_KEY);
        const reselected = selectedSpaceId();
        if (!reselected) return;
        // Own the reconcile write by generation: a newer selection that
        // persists between snapshot and write must not be overwritten by
        // this stale id, and a write that lands stale heals once to live.
        const writeGeneration = spaceSelectionGeneration;
        await writeStoredValue(SPACE_KEY, reselected);
        if (spaceSelectionGeneration !== writeGeneration) {
          const live = selectedSpaceId();
          if (live) await writeStoredValue(SPACE_KEY, live);
        }
      };
      if (
        unauthorized &&
        previousSpaceId &&
        requestSpaceId &&
        selectedSpaceId() === requestSpaceId &&
        spaceSelectionGeneration === requestSpaceGeneration &&
        !options.requestContext &&
        !options.skipSpaceAuthRecovery
      ) {
        // Do not switch every concurrent caller to the default Space while the probe is pending.
        // A rejected session advances its own generation and leaves the selection untouched.
        if (requestSessionGeneration !== currentSessionGeneration()) throw new Error(message);
        const retrySameProc = SPACE_AUTH_RECOVERY_SAFE_PROCS.has(proc);
        const recoveryOptions: RpcOptions = {
          ...options,
          timeoutMs: null,
          signal: controller.signal,
          skipSpaceAuthRecovery: true,
        };
        const stillCurrent = () =>
          spaceSelectionGeneration === requestSpaceGeneration &&
          requestSessionGeneration === currentSessionGeneration() &&
          endpointCurrent();
        let result: T;
        try {
          result = await sendRpc<T>(
            retrySameProc ? proc : "spaces/list",
            retrySameProc ? body : {},
            recoveryOptions,
            true,
          );
        } catch (cause) {
          if (stillCurrent()) {
            // Supersede any pending notification resume for this selection before retrying it.
            setSelectedSpace(previousSpaceId);
            void bestEffort(
              "resume notifications after failed Space recovery",
              resumeSelectedSpaceNotifications(previousSpaceId, spaceSelectionGeneration),
            );
          }
          throw cause;
        }
        if (stillCurrent()) {
          setSelectedSpace("");
          await clearStaleSpaceSelection();
        }
        if (retrySameProc) return result;
        throw new Error(message);
      }
      throw Object.defineProperty(new Error(message), "status", { value: res.status });
    }
    const verifiedUser = parsed.json as {
      userId?: unknown;
      spaceId?: unknown;
    } | null;
    if (
      proc === "me" &&
      typeof verifiedUser?.userId === "string" &&
      typeof verifiedUser.spaceId === "string"
    ) {
      await saveVerifiedScope(requestSessionGeneration, {
        apiBase: requestApiBase,
        userId: verifiedUser.userId,
        spaceId: requestSpaceId || verifiedUser.spaceId,
        selectionId: requestSpaceId ?? null,
      });
    }
    return parsed.json as T;
  } catch (error) {
    if (
      requestSessionGeneration === currentSessionGeneration() &&
      endpointCurrent() &&
      isServerUnreachable(error)
    )
      noteServerReachable(false);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

export type { MobileBot, MobileGroup } from "./mobile-types";

export type MobileMe = Me;

export async function subscribeThread(
  target:
    | {
        botId: string;
      }
    | {
        groupId: string;
      },
  cursor: number,
  onEvent: (event: ThreadEvent) => void,
  signal: AbortSignal,
  requestContext?: ApiRequestContext,
) {
  const context = requestContext ?? (await captureApiRequestContext());
  const current = () =>
    context.apiBase === currentApiBase() &&
    (context.endpointGeneration === undefined ||
      context.endpointGeneration === endpointGeneration) &&
    endpointChanges === 0 &&
    context.sessionGeneration === currentSessionGeneration();
  if (signal.aborted) return;
  if (!current()) throw Object.assign(new Error(translate("Could not continue")), { status: 401 });
  const res = await fetch(`${context.apiBase}/rpc/threads/subscribe`, {
    redirect: "error",
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      origin: "rakazo://",
      ...context.headers,
    },
    body: JSON.stringify({ json: { ...target, cursor } }),
    signal,
  }).catch((error: unknown) => {
    if (current() && !signal.aborted && isServerUnreachable(error)) noteServerReachable(false);
    throw error;
  });
  if (current()) noteServerReachable(!isUnreachableStatus(res.status));
  if (!res.ok || !res.body)
    throw Object.assign(new Error(`rpc threads/subscribe failed (${res.status})`), {
      status: res.status,
    });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (!signal.aborted) {
    // A half-open socket never reports done, so give up on silence and let the caller reconnect.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = await Promise.race([
      reader.read().catch((error) => {
        if (current() && !signal.aborted && isServerUnreachable(error)) noteServerReachable(false);
        throw error;
      }),
      new Promise<"idle">((resolve) => {
        timer = setTimeout(() => resolve("idle"), IDLE_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (read === "idle") {
      void bestEffort("api cancel", reader.cancel());
      return;
    }
    const { done, value } = read;
    if (done) break;
    if (!current()) {
      await bestEffort("api cancel", reader.cancel());
      return;
    }
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("");
      if (!data || data === "[DONE]") continue;
      try {
        const parsed = JSON.parse(data) as {
          json?: ThreadEvent;
          error?: {
            message?: string;
          };
        };
        // Heartbeats prove liveness only; forwarding one would advance the caller's cursor.
        if (parsed.json?.type && parsed.json.type !== "heartbeat") onEvent(parsed.json);
      } catch {
        // ignore keepalives and partial frames
      }
    }
  }
}

export {
  apiBaseWarning,
  defaultApiBase,
  displayApiHost,
  normalizeApiBase,
  probeApiBase,
  usesCustomApiBase,
} from "./endpoint";

export { loadSessionToken };

type IdentityRequestOptions = {
  requestContext?: ApiRequestContext;
  signal?: AbortSignal;
};

async function captureIdentityContext(options: IdentityRequestOptions) {
  const flow = beginMobileAuthentication();
  const space = currentSpaceSelectionGeneration();
  const context = options.requestContext ?? (await captureApiRequestContext());
  const requireCurrent = () => {
    flow.requireCurrent();
    if (
      space !== currentSpaceSelectionGeneration() ||
      context.apiBase !== currentApiBase() ||
      (context.endpointGeneration !== undefined &&
        context.endpointGeneration !== endpointGeneration) ||
      (context.sessionGeneration !== undefined &&
        context.sessionGeneration !== currentSessionGeneration()) ||
      (context.headers["x-rakazo-space-id"] ?? null) !== selectedSpaceId()
    )
      throw new Error(translate("Could not continue"));
    if (options.signal?.aborted)
      throw options.signal.reason ?? new Error(translate("Could not continue"));
  };
  requireCurrent();
  return { context, requireCurrent };
}

export async function fetchAccountSecurity(
  options: IdentityRequestOptions = {},
): Promise<AccountSecurity> {
  const { context, requireCurrent } = await captureIdentityContext(options);
  const { response, body } = await fetchMobileJson<unknown>(
    `${context.apiBase}/api/auth/account-security`,
    { headers: { origin: "rakazo://", ...context.headers }, signal: options.signal },
    null,
  );
  requireCurrent();
  // Older servers support password accounts and the original change/delete endpoints.
  if (response.status === 404) return legacyAccountSecurity;
  if (!response.ok) throw new Error(translate("Could not load sign-in options"));
  try {
    return accountSecuritySchema.parse(body);
  } catch {
    throw new Error(translate("Could not load sign-in options"));
  }
}

export async function confirmIdentity(
  input: {
    password?: string;
    code?: string;
  },
  options: IdentityRequestOptions = {},
): Promise<void> {
  await identityRequest("confirm-identity", input, options);
}

export async function requestIdentityCode(options: IdentityRequestOptions = {}): Promise<void> {
  await identityRequest("request-identity-code", {}, options);
}

async function identityRequest(
  path: string,
  body: object,
  options: IdentityRequestOptions,
): Promise<void> {
  const { context, requireCurrent } = await captureIdentityContext(options);
  const result = await fetchMobileJson<unknown>(
    `${context.apiBase}/api/auth/${path}`,
    {
      method: "POST",
      headers: { ...context.headers, origin: "rakazo://", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: options.signal,
    },
    null,
  );
  requireCurrent();
  if (!result.response.ok)
    throw new Error(authErrorText(result.body, translate("Could not continue")));
}

export async function resumeSelectedSpaceNotifications(
  id: string,
  generation: number,
): Promise<void> {
  const apiBase = currentApiBase();
  const sessionGeneration = currentSessionGeneration();
  const token = await loadSessionToken();
  if (
    generation !== currentSpaceSelectionGeneration() ||
    sessionGeneration !== currentSessionGeneration() ||
    apiBase !== currentApiBase()
  )
    return;
  await bestEffort("resume Space notifications", resumeLiveNotifications(apiBase, token, id));
}

/** Marks a password change in flight; see passwordChangeInFlight. */
export function beginPasswordChange(): void {
  passwordChangesInFlight += 1;
}

export function endPasswordChange(): void {
  passwordChangesInFlight -= 1;
}

export { loadApiBase, resetApiBase, saveApiBase } from "./api-server";
