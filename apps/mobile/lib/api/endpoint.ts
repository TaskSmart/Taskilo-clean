import { t } from "@lingui/core/macro";
import { parseServerHeaders, serverHeadersForOrigin } from "@rakazo/contracts";
import { isLoopbackHost, isPrivateNetworkHost } from "@rakazo/contracts/network-host";
import { cancelResponseBody, readBoundedJsonResponse, withAbort } from "@rakazo/core";
import { t as translate } from "../i18n/i18n";

const CONFIGURED_API = process.env.EXPO_PUBLIC_API_URL;

const MANAGED_DISTRIBUTION = process.env.EXPO_PUBLIC_TASKILO_DISTRIBUTION === "managed";

import { DEFAULT_API, LOCAL_API } from "./server-config";

export const API_PROBE_TIMEOUT_MS = 8000;

export const MAX_API_PROBE_RESPONSE_BYTES = 64 * 1024;

export type EndpointResult =
  | {
      ok: true;
      url: string;
    }
  | {
      ok: false;
      error: string;
    };

type HealthResponse = {
  json?: {
    ok?: boolean;
  };
  error?: {
    message?: string;
  };
};

export function defaultApiBase() {
  const configured = originOnly(DEFAULT_API);
  if (MANAGED_DISTRIBUTION && (CONFIGURED_API === undefined || configured === null)) {
    throw new Error("Managed mobile builds require a valid EXPO_PUBLIC_API_URL");
  }
  return configured ?? LOCAL_API;
}

export function isManagedDistribution() {
  return MANAGED_DISTRIBUTION;
}

export function normalizeApiBase(input: string): EndpointResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: t`Enter a server URL` };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: t`That doesn’t look like a URL` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: t`Use an http or https URL` };
  }
  if (!parsed.hostname) return { ok: false, error: t`That URL is missing a host` };
  if (parsed.protocol === "http:" && !allowsHttp(parsed.hostname)) {
    return { ok: false, error: publicHttpMessage() };
  }
  const url = `${parsed.protocol}//${parsed.host}`;
  return { ok: true, url };
}

export function displayApiHost(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return url;
  }
}

/** The host, with `http://` kept so a plain-http server never reads like its https twin. */
export function displaySavedServer(url: string) {
  return url.startsWith("http://") ? url : displayApiHost(url);
}

export function usesCustomApiBase(url: string, fallback = defaultApiBase()) {
  return url !== fallback;
}

export function apiBaseWarning(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" && !allowsHttp(parsed.hostname)) {
      return publicHttpMessage();
    }
  } catch {
    return null;
  }
  return null;
}

function allowsHttp(hostname: string) {
  if (MANAGED_DISTRIBUTION) return false;
  return (
    isLoopbackHost(hostname) ||
    (typeof __DEV__ !== "undefined" &&
      __DEV__ &&
      process.env.EXPO_PUBLIC_ALLOW_LAN_HTTP === "1" &&
      isPrivateNetworkHost(hostname))
  );
}

function publicHttpMessage() {
  return t`Use https:// to connect to this server.`;
}

export async function probeApiBase(
  input: string,
  fetchImpl: typeof fetch = fetch,
  customHeaders: Record<string, string> = {},
): Promise<EndpointResult> {
  const parsed = normalizeApiBase(input);
  if (!parsed.ok) return parsed;
  const headers = parseServerHeaders(customHeaders);
  if (
    !headers ||
    Object.keys(serverHeadersForOrigin(parsed.url, parsed.url, headers)).length !==
      Object.keys(headers).length
  )
    return { ok: false, error: translate("Invalid custom headers") };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_PROBE_TIMEOUT_MS);
  try {
    const res = await withAbort(
      fetchImpl(`${parsed.url}/rpc/health`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "rakazo://", ...headers },
        redirect: "error",
        body: JSON.stringify({ json: {} }),
        signal: controller.signal,
      }),
      controller.signal,
    );
    if (!res.ok) {
      cancelResponseBody(res);
      return { ok: false, error: translate("That URL did not look like a Taskilo server") };
    }
    let body: HealthResponse;
    try {
      body = await readBoundedJsonResponse<HealthResponse>(
        res,
        MAX_API_PROBE_RESPONSE_BYTES,
        controller.signal,
      );
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      body = {};
    }
    if (body.error || body.json?.ok !== true) {
      return { ok: false, error: translate("That URL did not look like a Taskilo server") };
    }
    return parsed;
  } catch {
    return { ok: false, error: translate("Could not reach that server") };
  } finally {
    clearTimeout(timer);
  }
}

function originOnly(value: string) {
  const parsed = normalizeApiBase(value);
  return parsed.ok ? parsed.url : null;
}

export function isLanOrLocalHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  if (host.endsWith(".local")) return true;
  // Apple CoreDevice uses a private ULA tunnel (fc00::/7) between a Mac and
  // a paired physical device. Treat it like the existing LAN-only ranges so
  // local development builds can reach the desktop stack without exposing it.
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  if (/^10(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (/^192\.168(?:\.\d{1,3}){2}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}$/.test(host)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])(?:\.\d{1,3}){2}$/.test(host)) return true;
  return false;
}
