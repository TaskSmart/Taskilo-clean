import { t } from "@lingui/core/macro";
import { PHONE_PAIRING_CODE_PATTERN } from "@rakazo/contracts";
import type { PendingSignOut } from "../api/api";
import {
  beginMobileAuthentication,
  currentApiBase,
  deliverSignOutRecord,
  endpointChangeInProgress,
  fetchMobileJson,
  savePendingSignOut,
} from "../api/api";
import { saveApiBase } from "../api/api-server";
import { isManagedDistribution, normalizeApiBase, probeApiBase } from "../api/endpoint";
import { savedServers } from "../api/saved-servers";
import { serverHeaders } from "../api/server-headers";
import {
  clearSessionToken,
  currentSessionGeneration,
  sessionOnlyInMemory,
  snapshotSessionToken,
  tokenFromAuthResponse,
} from "../api/session";
import { authResponseErrorText } from "../api/user-error";

function headersForServer(apiBase: string): Record<string, string> {
  const active = serverHeaders(apiBase);
  if (Object.keys(active).length > 0) return active;
  return savedServers().find((entry) => entry.apiBase === apiBase)?.headers ?? {};
}

async function revokeStrandedToken(
  apiBase: string,
  token: string,
  headers: Record<string, string> = {},
): Promise<void> {
  const revocation: PendingSignOut = {
    apiBase,
    token,
    headers,
    recordedAt: Date.now(),
  };
  void deliverSignOutRecord(revocation, await savePendingSignOut(revocation));
}

export async function pairWithDesktopServer(input: {
  server: string;
  code: string;
  deviceName?: string;
  signal?: AbortSignal;
}): Promise<{ server: string }> {
  const normalized = normalizeApiBase(input.server);
  if (!normalized.ok) throw new Error(normalized.error);
  if (isManagedDistribution() && normalized.url !== currentApiBase()) {
    throw new Error(t`This pairing link belongs to another server.`);
  }
  const code = input.code.trim();
  if (!PHONE_PAIRING_CODE_PATTERN.test(code)) {
    throw new Error(t`This pairing code is invalid or has expired.`);
  }
  if (input.signal?.aborted) throw new Error(t`Could not continue`);

  const initialBase = currentApiBase();
  const initialGeneration = currentSessionGeneration();
  const current = () =>
    !input.signal?.aborted &&
    !endpointChangeInProgress() &&
    initialBase === currentApiBase() &&
    initialGeneration === currentSessionGeneration();
  const previousToken = await snapshotSessionToken();
  if (!current() || !previousToken.ok) throw new Error(t`Could not continue`);
  if (previousToken.value) throw new Error(t`Sign out before pairing with a computer.`);
  const targetHeaders = headersForServer(normalized.url);
  const probed = await probeApiBase(normalized.url, fetch, targetHeaders);
  if (!probed.ok) throw new Error(probed.error);
  if (input.signal?.aborted) throw new Error(t`Could not continue`);

  if (!current() || probed.url !== normalized.url)
    throw new Error(t`Could not pair with that computer`);
  const probedHeaders = headersForServer(probed.url);
  const exchangeHeaders = Object.keys(probedHeaders).length > 0 ? probedHeaders : targetHeaders;
  const { response, body, invalidJson } = await fetchMobileJson<unknown>(
    `${probed.url}/api/auth/phone-pairing/exchange`,
    {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: input.signal,
      headers: {
        ...exchangeHeaders,
        "content-type": "application/json",
        origin: "rakazo://",
      },
      body: JSON.stringify({
        code,
        deviceName: input.deviceName ?? "Phone",
      }),
    },
    {},
    probed.url,
  );
  if (
    response.redirected ||
    (response.url && new URL(response.url).origin !== new URL(probed.url).origin)
  ) {
    throw new Error(t`Could not pair with that computer`);
  }
  if (!response.ok || invalidJson) {
    throw new Error(
      authResponseErrorText(
        response.status,
        body,
        invalidJson,
        t`Could not pair with that computer`,
      ),
    );
  }
  const token = tokenFromAuthResponse(response, body);
  if (!token) throw new Error(t`Pairing did not return a session`);

  if (!current()) {
    await revokeStrandedToken(probed.url, token, exchangeHeaders);
    throw new Error(t`Could not continue`);
  }

  const previousHeaders = serverHeaders(initialBase);
  const switching = initialBase !== probed.url;
  if (switching) {
    const switched = await saveApiBase(probed.url, exchangeHeaders);
    if (!switched.ok) {
      await revokeStrandedToken(probed.url, token, exchangeHeaders);
      throw new Error(switched.error);
    }
  }
  const generation = currentSessionGeneration();
  let rollbackGeneration = generation;
  const ownsEndpoint = () =>
    !endpointChangeInProgress() &&
    currentApiBase() === probed.url &&
    rollbackGeneration === currentSessionGeneration();
  try {
    if (input.signal?.aborted || !ownsEndpoint()) {
      await revokeStrandedToken(probed.url, token, exchangeHeaders);
      throw new Error(t`Could not continue`);
    }
    await beginMobileAuthentication().accept(response, body);
    const savedGeneration = generation + 1;
    const ownsSavedSession = () =>
      currentApiBase() === probed.url && currentSessionGeneration() === savedGeneration;
    try {
      const saved = await snapshotSessionToken();
      if (
        !saved.ok ||
        saved.value !== token ||
        sessionOnlyInMemory() ||
        !ownsSavedSession() ||
        input.signal?.aborted
      ) {
        throw new Error(t`Could not pair with that computer`);
      }
      if (
        body &&
        typeof body === "object" &&
        "confirmationRequired" in body &&
        body.confirmationRequired === true
      ) {
        const confirmation = await fetchMobileJson<{ confirmed?: boolean } | null>(
          `${probed.url}/api/auth/phone-pairing/confirm`,
          {
            method: "POST",
            credentials: "omit",
            redirect: "error",
            signal: input.signal,
            headers: {
              ...exchangeHeaders,
              "content-type": "application/json",
              origin: "rakazo://",
              authorization: `Bearer ${saved.value}`,
            },
            body: "{}",
          },
          null,
          probed.url,
        );
        if (
          !confirmation.response.ok ||
          confirmation.response.redirected ||
          confirmation.body?.confirmed !== true ||
          !ownsSavedSession() ||
          input.signal?.aborted
        ) {
          throw new Error(t`Could not pair with that computer`);
        }
      }
    } catch (error) {
      if (ownsSavedSession()) {
        // Clearing advances the generation synchronously. Never roll back a later sign-in.
        const clearing = clearSessionToken();
        rollbackGeneration = currentSessionGeneration();
        await clearing;
      }
      await revokeStrandedToken(probed.url, token, exchangeHeaders);
      throw error;
    }
    return { server: probed.url };
  } catch (error) {
    if (switching && ownsEndpoint()) await saveApiBase(initialBase, previousHeaders);
    throw error;
  }
}
