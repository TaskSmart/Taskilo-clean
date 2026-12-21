import { CLIENT_UPDATE_REQUIRED_STATUS, parseServerHeaders } from "@rakazo/contracts";

import {
  parseRetryAfter,
  readBoundedJsonResponse,
  signupRequiresEmailVerification,
  withAbort,
} from "@rakazo/core";

import { bestEffort } from "@rakazo/logging/best-effort";

import * as SecureStore from "expo-secure-store";

import { selectedSpaceChanged } from "../billing/referral";

import { t as translate } from "../i18n/i18n";

import { clearUnsentSends } from "../thread/send/thread-feedback";

import { clearSpace } from "./api-server.js";

import type { EndpointResult } from "./endpoint";

import { defaultApiBase, normalizeApiBase } from "./endpoint";

import { fetchServer, serverHeaders } from "./server-headers";

import {
  clearSessionToken,
  currentSessionGeneration,
  loadSessionToken,
  saveSessionToken,
  sessionOnlyInMemory,
  sessionSaveInProgress,
  snapshotSessionToken,
  tokenFromAuthResponse,
} from "./session";

import { authErrorText, errorText } from "./user-error";

export const RPC_TIMEOUT_MS = 8000;

export const MAX_MOBILE_AUTH_RESPONSE_BYTES = 256 * 1024;

let cachedApiBase: string | undefined;

const apiBaseListeners = new Set<() => void>();

export function subscribeApiBase(listener: () => void): () => void {
  apiBaseListeners.add(listener);
  return () => {
    apiBaseListeners.delete(listener);
  };
}

export function setCachedApiBase(url: string): void {
  if (cachedApiBase !== undefined && cachedApiBase !== url) clearUnsentSends();
  cachedApiBase = url;
  for (const listener of apiBaseListeners) listener();
}

let cachedSpaceId = "";

/** Bumped on every in-memory Space selection change so a delayed response
 * cannot treat a later reselection of the same Space id as its own. */
export let spaceSelectionGeneration = 0;

/** Counts selectSpace attempts so one still cleaning up a rollback record
 * cannot claim the selection after a newer attempt has started. */
export let spaceSelectionRequestGeneration = 0;

const spaceSelectionListeners = new Set<() => void>();

let announcedSpaceId = "";

/** Runs `listener` whenever the in-memory selection moves to another Space. */
export function subscribeSpaceSelection(listener: () => void): () => void {
  spaceSelectionListeners.add(listener);
  return () => {
    spaceSelectionListeners.delete(listener);
  };
}

function bumpSpaceSelectionGeneration(): void {
  spaceSelectionGeneration += 1;
  // Another Space can belong to another organization, with its own invite link.
  selectedSpaceChanged();
  if (cachedSpaceId === announcedSpaceId) return;
  announcedSpaceId = cachedSpaceId;
  for (const listener of spaceSelectionListeners) listener();
}

export function queueEndpointChange(
  url: string,
  change: (previous: string, switching: boolean) => Promise<EndpointResult>,
): Promise<EndpointResult> {
  endpointChanges++;
  endpointGeneration++;
  const step = () => {
    const previous = currentApiBase();
    return change(previous, url !== previous);
  };
  const next = endpointWrites.then(step, step);
  endpointWrites = next.then(
    () => undefined,
    () => undefined,
  );
  return next.finally(() => {
    endpointChanges--;
  });
}

/** Keeps a timeout or cancel reason; turns transport and parsing detail into copy. */
export function requestError(error: unknown, signal: AbortSignal): unknown {
  return signal.aborted ? (signal.reason ?? error) : new Error(errorText(error), { cause: error });
}

let serverReachable = true;

const serverReachableListeners = new Set<() => void>();

/** False from a request that could not reach the server until the server answers again. */
export function isServerReachable(): boolean {
  return serverReachable;
}

/** Calls `listener` each time the server stops or starts answering. */
export function subscribeServerReachable(listener: () => void): () => void {
  serverReachableListeners.add(listener);
  return () => {
    serverReachableListeners.delete(listener);
  };
}

export function noteServerReachable(reachable: boolean): void {
  if (reachable !== serverReachable) {
    serverReachable = reachable;
    for (const listener of [...serverReachableListeners]) listener();
  }
  // Every answered request is also a connectivity window for a revocation still pending.
  if (reachable) void flushPendingSignOut();
}

export function currentApiBase() {
  const parsed = normalizeApiBase(cachedApiBase ?? defaultApiBase());
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.url;
}

export function selectedSpaceId(): string | null {
  return cachedSpaceId || null;
}

export async function clearStoredValue(key: string): Promise<boolean> {
  try {
    await SecureStore.deleteItemAsync(key);
    return true;
  } catch {
    return writeStoredValue(key, "");
  }
}

export async function writeStoredValue(key: string, value: string): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(key, value);
    return true;
  } catch {
    return false;
  }
}

let clientBuild: {
  headers: () => Record<string, string>;
  onUpdateRequired: () => void;
} = {
  headers: () => ({}),
  onUpdateRequired: () => {},
};

/** The app names its build on every request and decides what a refused build does. */
export function configureClientBuild(options: typeof clientBuild): void {
  clientBuild = options;
}

export async function authHeaders(
  spaceId: string | null = selectedSpaceId(),
): Promise<Record<string, string>> {
  const token = await loadSessionToken();
  return {
    ...serverHeaders(currentApiBase()),
    ...clientBuild.headers(),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
  };
}

export type ApiRequestContext = {
  endpointGeneration?: number;
  sessionGeneration?: number;
  apiBase: string;
  headers: Record<string, string>;
};

/** Keeps consent prompts separate across servers and the selected Space. */
export function aiConsentCoalesceKey(requestContext: ApiRequestContext): string {
  return [requestContext.apiBase, requestContext.headers["x-rakazo-space-id"] ?? ""].join("\u0000");
}

export const aiConsentListeners = new Set<() => void>();

/** Runs after a consent prompt's Allow is saved, so whatever shows the permissions reads them again. */
export function subscribeAiConsentGranted(listener: () => void): () => void {
  aiConsentListeners.add(listener);
  return () => {
    aiConsentListeners.delete(listener);
  };
}

/** A native credential ceremony is bound to its original server and session generation. */
export function beginMobileAuthentication(
  action: "sign-in" | "sign-up" | "sign-in-code" = "sign-in",
) {
  const apiBase = currentApiBase();
  const generation = currentSessionGeneration();
  const endpoint = endpointGeneration;
  const contextIsCurrent = (saved = false) =>
    endpointChanges === 0 &&
    endpoint === endpointGeneration &&
    apiBase === currentApiBase() &&
    currentSessionGeneration() === generation + (saved ? 1 : 0);
  if (!contextIsCurrent()) throw new Error(translate("Could not continue"));
  return {
    apiBase,
    requireCurrent() {
      if (!contextIsCurrent()) throw new Error(translate("Could not continue"));
    },
    async accept(response: Response, body: unknown) {
      if (!response.ok) {
        throw new Error(authErrorText(body, translate("Could not continue")));
      }
      const token = tokenFromAuthResponse(response, body);
      // Revoke only the session issued by this response, at its original server.
      // Never run signOut(), which could clear a newer account's local session.
      const discardIssuedSession = () => {
        if (!token) return;
        void bestEffort(
          "api fetch mobile json",
          fetchMobileJson<unknown>(
            `${apiBase}/api/auth/sign-out`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                origin: "rakazo://",
                authorization: `Bearer ${token}`,
              },
              body: "{}",
            },
            {},
          ),
        );
      };
      if (!contextIsCurrent()) {
        discardIssuedSession();
        throw new Error(translate("Could not continue"));
      }
      if (action === "sign-up" && signupRequiresEmailVerification(body))
        return { verificationRequired: true };
      if (!token)
        throw new Error(
          translate(
            action !== "sign-up"
              ? "Sign-in did not return a session"
              : "Sign-up did not return a session",
          ),
        );
      let savingToken = false;
      try {
        if (!(await clearSpace())) throw new Error(translate("Could not clear the previous space"));
        if (!contextIsCurrent()) throw new Error(translate("Could not continue"));
        savingToken = true;
        await saveSessionToken(token);
        if (!contextIsCurrent(true)) throw new Error(translate("Could not continue"));
        return { verificationRequired: false };
      } catch (error) {
        // The session write owns exactly one generation. Never clear a newer session.
        if (savingToken && currentSessionGeneration() === generation + 1) {
          await bestEffort("api clear session token", clearSessionToken());
        }
        discardIssuedSession();
        throw error;
      }
    },
  };
}

export async function fetchMobileJson<T>(
  input: Parameters<typeof fetch>[0],
  init: RequestInit,
  invalidJsonFallback?: T,
  apiBase = currentApiBase(),
): Promise<{
  response: Response;
  body: T;
  invalidJson?: boolean;
}> {
  return withMobileResponse(input, init, apiBase, (response, signal) =>
    readMobileJson(response, signal, invalidJsonFallback),
  );
}

export async function readMobileJson<T>(
  response: Response,
  signal: AbortSignal,
  invalidJsonFallback?: T,
): Promise<{
  response: Response;
  body: T;
  invalidJson?: boolean;
}> {
  try {
    const body = await readBoundedJsonResponse<T>(response, MAX_MOBILE_AUTH_RESPONSE_BYTES, signal);
    return { response, body };
  } catch (error) {
    if (invalidJsonFallback !== undefined && error instanceof SyntaxError) {
      return { response, body: invalidJsonFallback, invalidJson: true };
    }
    throw requestError(error, signal);
  }
}

export async function withMobileResponse<T>(
  input: Parameters<typeof fetch>[0],
  init: RequestInit,
  apiBase: string,
  read: (response: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const caller = init.signal;
  const cancel = () => controller.abort(caller?.reason ?? new Error("Request canceled"));
  if (caller?.aborted) throw caller.reason ?? new Error("Request canceled");
  caller?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), RPC_TIMEOUT_MS);
  try {
    const response = await withAbort(
      fetchServer(input, { ...init, signal: controller.signal }, apiBase),
      controller.signal,
      "Request timed out",
    ).catch((error: unknown) => {
      throw requestError(error, controller.signal);
    });
    return await read(response, controller.signal);
  } finally {
    caller?.removeEventListener("abort", cancel);
    clearTimeout(timer);
  }
}

const PENDING_SIGN_OUT_KEY = "rakazo.pending_sign_out";

/**
 * Better-auth expires a session 7 days after its last use, and the signed-out session is not used
 * again; 30 days also covers longer server overrides.
 */
const PENDING_SIGN_OUT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Answered-request retries wait at least this long, so a dead old server is not retried per request. */
const PENDING_SIGN_OUT_FLUSH_SPACING_MS = 60000;

/** Storage safety cap for the record list; with everything unexpired, the oldest go first. */
const PENDING_SIGN_OUT_LIMIT = 100;

/**
 * A sign-out or server switch whose revocation has not reached its server yet. Kept in the same
 * secure storage as the session, because the token is what the revocation must present.
 */
export type PendingSignOut = {
  apiBase: string;
  token: string;
  headers: Record<string, string>;
  /** When this record was written, so an age bound can retire undeliverable ones. */
  recordedAt: number;
  /** A server switch's record is deliverable only once the switch has committed. */
  provisional?: boolean;
};

/** Records are keyed by server and session, so each signed-out account keeps its own revocation. */
function samePendingSignOut(left: PendingSignOut, right: PendingSignOut): boolean {
  return left.apiBase === right.apiBase && left.token === right.token;
}

type PendingSignOutRead =
  | {
      ok: true;
      records: PendingSignOut[];
    }
  | {
      ok: false;
    };

/** Records whose session may still be alive on its server. */
function livePendingSignOuts(records: PendingSignOut[]): PendingSignOut[] {
  const now = Date.now();
  return records.filter((record) => now - record.recordedAt < PENDING_SIGN_OUT_MAX_AGE_MS);
}

/**
 * True once a retry confirmed no record is stored, so answered requests stop re-reading the store.
 * Unknown until then: a launch that cannot read the store leaves answered requests to retry it.
 */
let pendingSignOutAbsent = false;

/** When the last answered-request retry started; launch retries ignore it. */
let lastPendingSignOutFlushAt = 0;

/** The one in-flight flush; triggers that arrive meanwhile join it instead of starting their own. */
let flushingPendingSignOut: Promise<void> | undefined;

/** Delivery attempts in flight, keyed by the session each one revokes (server base, token). */
const deliveringSignOuts = new Map<string, Promise<void>>();

/** Orders every read-modify-write of the record list; network calls never run inside it. */
let pendingSignOutWrites: Promise<unknown> = Promise.resolve();

// Invalidate authentication before the first SecureStore await, including the gap
// after credentials are cleared and before the new endpoint is published.
export let endpointChanges = 0;

export let endpointGeneration = 0;

export function currentApiEndpointGeneration(): number {
  return endpointGeneration;
}

let endpointWrites: Promise<void> = Promise.resolve();

/** True from before a server switch clears the session until the new server is in place. */
export function endpointChangeInProgress(): boolean {
  return endpointChanges > 0;
}

function queuePendingSignOutWrite<T>(step: () => Promise<T>): Promise<T> {
  const result = pendingSignOutWrites.then(step, step);
  pendingSignOutWrites = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readPendingSignOuts(): Promise<PendingSignOutRead> {
  let stored: string | null = null;
  try {
    stored = await SecureStore.getItemAsync(PENDING_SIGN_OUT_KEY);
  } catch {
    // The store could not be read; the retry stays for a later connectivity window.
    return { ok: false };
  }
  if (!stored) return { ok: true, records: [] };
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error("not a record list");
    const records: PendingSignOut[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as {
        apiBase?: unknown;
        token?: unknown;
        headers?: unknown;
        recordedAt?: unknown;
        provisional?: unknown;
      };
      if (typeof record.apiBase !== "string" || !record.apiBase) continue;
      if (typeof record.token !== "string" || !record.token) continue;
      if (typeof record.recordedAt !== "number" || !Number.isFinite(record.recordedAt)) continue;
      records.push({
        apiBase: record.apiBase,
        token: record.token,
        headers: parseServerHeaders(record.headers) ?? {},
        recordedAt: record.recordedAt,
        ...(record.provisional === true ? { provisional: true } : {}),
      });
    }
    return { ok: true, records };
  } catch {
    // A list this app cannot read counts as empty, and the next write replaces it; the sessions
    // expire server-side regardless.
    return { ok: true, records: [] };
  }
}

function writePendingSignOuts(records: PendingSignOut[]): Promise<boolean> {
  return writeStoredValue(PENDING_SIGN_OUT_KEY, JSON.stringify(records));
}

/** Records a revocation to deliver later. False when the store could not be read or written. */
export async function savePendingSignOut(record: PendingSignOut): Promise<boolean> {
  return queuePendingSignOutWrite(async () => {
    const read = await readPendingSignOuts();
    if (!read.ok) return false;
    const kept = livePendingSignOuts(read.records).filter(
      (existing) => !samePendingSignOut(existing, record),
    );
    kept.unshift(record);
    if (!(await writePendingSignOuts(kept.slice(0, PENDING_SIGN_OUT_LIMIT)))) return false;
    pendingSignOutAbsent = false;
    // A fresh record gets its first retry at once, whatever an older record last attempted.
    lastPendingSignOutFlushAt = 0;
    return true;
  });
}

/**
 * Rewrites the stored records in the write queue, leaving an unreadable store alone. `transform`
 * returns the new list, or nothing when no record changes. A write that changes how many records
 * are stored also updates `pendingSignOutAbsent`.
 */
async function updatePendingSignOuts(
  transform: (records: PendingSignOut[]) => PendingSignOut[] | undefined,
): Promise<void> {
  await queuePendingSignOutWrite(async () => {
    const read = await readPendingSignOuts();
    if (!read.ok) return;
    const updated = transform(read.records);
    if (!updated) return;
    if ((await writePendingSignOuts(updated)) && updated.length !== read.records.length) {
      pendingSignOutAbsent = updated.length === 0;
    }
  });
}

/** Removes the captured record, preserving a newer sign-out that replaced a provisional one. */
export async function removePendingSignOut(record: PendingSignOut): Promise<void> {
  await updatePendingSignOuts((records) => {
    const kept = records.filter(
      (existing) =>
        !samePendingSignOut(existing, record) ||
        existing.recordedAt !== record.recordedAt ||
        Boolean(existing.provisional) !== Boolean(record.provisional),
    );
    return kept.length === records.length ? undefined : kept;
  });
}

/** Marks a switch's provisional record deliverable, once the switch has committed. */
export async function promotePendingSignOut(record: PendingSignOut): Promise<void> {
  await updatePendingSignOuts((records) => {
    let promoted = false;
    const kept = records.map((existing) => {
      if (!existing.provisional || !samePendingSignOut(existing, record)) return existing;
      promoted = true;
      const { provisional, ...committed } = existing;
      return committed;
    });
    return promoted ? kept : undefined;
  });
}

/**
 * Resolves records a dying server switch left behind. A provisional record whose session is still
 * the active one on its server belongs to a switch that never completed, and the session it would
 * revoke is still in use; every other provisional record is promoted for delivery. Everything is
 * revalidated inside the queued step — a switch may start, finish or roll back while this waits —
 * so a reconcile that raced a switch's start leaves its records alone.
 */
async function reconcileProvisionalSignOuts(): Promise<void> {
  await queuePendingSignOutWrite(async () => {
    const read = await readPendingSignOuts();
    if (!read.ok || !read.records.some((record) => record.provisional)) return;
    if (endpointChanges > 0) return;
    const generation = currentSessionGeneration();
    const saving = sessionSaveInProgress();
    const snapshot = await snapshotSessionToken();
    if (!snapshot.ok) return;
    // Re-read after the snapshot's wait too: nothing between this check and the write awaits,
    // so a switch that starts now queues its own record behind this step.
    if (endpointChanges > 0) return;
    // A running save reads as no session, so its token would count as inactive. A later pass
    // resolves this server's records instead of waiting for the save; other servers' go on.
    const unsettled = saving || generation !== currentSessionGeneration();
    const activeToken = snapshot.value;
    let resolvedAny = false;
    const resolved: PendingSignOut[] = [];
    for (const record of livePendingSignOuts(read.records)) {
      if (!record.provisional) {
        resolved.push(record);
        continue;
      }
      const onCurrentServer = record.apiBase === currentApiBase();
      if (onCurrentServer && unsettled) {
        resolved.push(record);
        continue;
      }
      const stillActive = onCurrentServer && record.token === activeToken;
      // A session kept only in memory is gone after a restart; a later reconcile promotes its record.
      if (stillActive && sessionOnlyInMemory()) {
        resolved.push(record);
        continue;
      }
      resolvedAny = true;
      if (!stillActive) {
        const { provisional, ...committed } = record;
        resolved.push(committed);
      }
    }
    if (resolvedAny) await writePendingSignOuts(resolved);
  });
}

/**
 * Sends a pending revocation to its server. Success or 401 (the session is already invalid)
 * completes it; the server's sign-out also ends that session's push registration. Everything
 * else — a refusing proxy, throttling, a server failure, no connection — retries.
 */
async function deliverPendingSignOut(record: PendingSignOut): Promise<"delivered" | "retry"> {
  const url = `${record.apiBase}/api/auth/sign-out`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const response = await withAbort(
      // Not fetchServer: it reads the headers configured for the current server, and after
      // a switch those belong to the new one — only the record still carries this server's.
      fetch(url, {
        method: "POST",
        // Reject redirects where supported; native fetch also needs response validation below.
        redirect: "error",
        // Bearer only: this server's cookie must not reach the jar other servers share.
        credentials: "omit",
        headers: {
          "content-type": "application/json",
          origin: "rakazo://",
          authorization: `Bearer ${record.token}`,
          ...clientBuild.headers(),
          ...record.headers,
        },
        body: "{}",
        signal: controller.signal,
      }),
      controller.signal,
      "Request timed out",
    );
    // Native fetch can follow redirects; only the sign-out endpoint itself confirms delivery.
    if (response.url) {
      const requested = new URL(url);
      const answered = new URL(response.url);
      if (
        answered.origin !== requested.origin ||
        answered.pathname.replace(/\/$/, "") !== requested.pathname
      ) {
        return "retry";
      }
    } else if (response.redirected) {
      return "retry";
    }
    return response.ok || response.status === 401 ? "delivered" : "retry";
  } catch {
    return "retry";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Delivers a record once at a time: callers share the attempt in flight for the same session
 * (server base, token), so the revocation is never sent twice; unrelated records deliver
 * independently. A persisted record is delivered only while the store still holds it, so one an
 * earlier attempt completed is not sent again; an unreadable store falls back to the captured
 * record, as does one that could not be persisted.
 */
export function deliverSignOutRecord(record: PendingSignOut, persisted = true): Promise<void> {
  const key = `${record.apiBase}\n${record.token}`;
  const inFlight = deliveringSignOuts.get(key);
  if (inFlight) return inFlight;
  const delivery = (async () => {
    try {
      const read = persisted ? await readPendingSignOuts() : ({ ok: false } as const);
      const current = read.ok
        ? livePendingSignOuts(read.records).find(
            (candidate) => samePendingSignOut(candidate, record) && !candidate.provisional,
          )
        : record;
      if (current && (await deliverPendingSignOut(current)) === "delivered") {
        await removePendingSignOut(current);
      }
    } catch {
      // Delivery problems never surface; the record waits for the next pass.
    } finally {
      deliveringSignOuts.delete(key);
    }
  })();
  deliveringSignOuts.set(key, delivery);
  return delivery;
}

async function pendingSignOutPass(): Promise<void> {
  try {
    lastPendingSignOutFlushAt = Date.now();
    await reconcileProvisionalSignOuts();
    // This read decides whether later non-forced flushes may skip the store, so it takes
    // its turn in the write queue: an out-of-queue read can resume after a queued sign-out
    // recorded a revocation and still report the store it saw first, silencing retries.
    // Records whose session cannot be alive anymore are retired in the same step. Delivery
    // stays outside the queue, like every network call.
    const read = await queuePendingSignOutWrite(async () => {
      const current = await readPendingSignOuts();
      if (!current.ok) {
        pendingSignOutAbsent = false;
        return current;
      }
      const live = livePendingSignOuts(current.records);
      if (live.length !== current.records.length) await writePendingSignOuts(live);
      pendingSignOutAbsent = live.length === 0;
      return { ok: true as const, records: live };
    });
    if (!read.ok) return;
    for (const record of read.records) {
      // A provisional record belongs to a switch that has not committed; it is not delivered.
      if (record.provisional) continue;
      // Removal is by record, so a revocation recorded during this pass is not touched.
      await deliverSignOutRecord(record);
    }
  } catch {
    // Records stay; the next connectivity window tries again.
  }
}

/**
 * Retries revocations that could not be delivered, until each server answers.
 * `force` reads the store even when the last attempt found nothing, for launch. Every attempt
 * first resolves provisional records a switch left behind by dying mid-change.
 */
export async function flushPendingSignOut(force = false): Promise<void> {
  if (!force && pendingSignOutAbsent) return;
  // Answered requests arrive in bursts; a permanently dead old server must not be hit
  // after each one for the record's whole life. Launch retries are never spaced out.
  if (!force && Date.now() - lastPendingSignOutFlushAt < PENDING_SIGN_OUT_FLUSH_SPACING_MS) return;
  flushingPendingSignOut ??= pendingSignOutPass().finally(() => {
    flushingPendingSignOut = undefined;
  });
  return flushingPendingSignOut;
}

/**
 * A failed response as an error the shared retry policy can read: its status, oRPC code, and any
 * Retry-After. A 426 also asks the user to update, from whichever request noticed it.
 */
export function httpError(
  message: string,
  res: Pick<Response, "status" | "headers">,
  code?: string,
): Error {
  if (res.status === CLIENT_UPDATE_REQUIRED_STATUS) clientBuild.onUpdateRequired();
  return Object.defineProperties(new Error(message), {
    status: { value: res.status },
    // oRPC's error code; a proxy's bare 404 has none.
    code: { value: code },
    retryAfterMs: { value: parseRetryAfter(res.headers.get("retry-after")) },
  });
}

/** Claims the in-memory Space selection ("" clears it) and starts a new selection epoch. */
export function setSelectedSpace(id: string): void {
  cachedSpaceId = id;
  bumpSpaceSelectionGeneration();
}

/** The in-memory selection as stored: "" when no Space is selected. */
export function rawSelectedSpaceId(): string {
  return cachedSpaceId;
}

export function currentSpaceSelectionGeneration(): number {
  return spaceSelectionGeneration;
}

/** Starts a selectSpace attempt; see spaceSelectionSeq. */
export function nextSpaceSelectionRequest(): number {
  return ++spaceSelectionRequestGeneration;
}
