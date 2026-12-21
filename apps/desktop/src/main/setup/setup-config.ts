import { createHash } from "node:crypto";
import type { DesktopSetup, DesktopStackProbeResponse } from "@rakazo/contracts";
import { parseServerHeaders, serverHeadersForOrigin } from "@rakazo/contracts";
import { isLoopbackHost } from "@rakazo/contracts/network-host";
import { t } from "../i18n.js";

/** Managed desktop origin; development keeps its usual web/API ports. */
export const DEFAULT_LOCAL_WEB_URL = "http://127.0.0.1:45173";
/** Current beta account service. Managed releases use their pinned build origin. */
export const DEFAULT_TASKILO_SERVER_URL = "https://staging.taskilo.ai";
export const PROBE_RESPONSE_LIMIT_BYTES = 64 * 1024;

export const SETUP_FILE_NAME = "setup.json";

export type StartupTarget =
  | { kind: "app"; url: string; source: "managed" | "env" | "saved" }
  | { kind: "setup" };

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/**
 * Accepts what a person would actually type ("localhost:5173", "rakazo.example.com")
 * and returns a canonical http(s) origin, or null when the input can never
 * securely address a Rakazo server.
 */
/**
 * Accepts what a person would actually type ("localhost:5173", "rakazo.example.com")
 * and returns a canonical http(s) origin, or null when the input can never
 * securely address a Rakazo server.
 */
export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  let url: URL;
  try {
    if (SCHEME.test(trimmed)) {
      url = new URL(trimmed);
    } else {
      const candidate = new URL(`http://${trimmed}`);
      url = isLoopbackHost(candidate.hostname) ? candidate : new URL(`https://${trimmed}`);
    }
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname === "") return null;
  // Embedded credentials would be written to disk in cleartext.
  if (url.username !== "" || url.password !== "") return null;
  // Only local processes may use cleartext for authenticated traffic.
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) return null;
  // Rakazo serves its renderer, RPC, and auth routes from one origin. Keeping a
  // user-supplied path would make the setup probe and the loaded app disagree.
  return url.origin;
}

/** The app entry selects welcome, sign-in, or the workspace from session state. */
export function managedDesktopAppUrl(serverUrl: string): string | null {
  const origin = normalizeServerUrl(serverUrl);
  return origin === null ? null : `${origin}/welcome`;
}

/** Taskilo Cloud opens its app entry. Custom and local servers keep their own entry route. */
export function desktopSetupEntryUrl(
  setup: DesktopSetup,
  taskiloServerUrl = DEFAULT_TASKILO_SERVER_URL,
): string {
  return setup.mode === "existing" &&
    normalizeServerUrl(setup.serverUrl) === normalizeServerUrl(taskiloServerUrl)
    ? (managedDesktopAppUrl(setup.serverUrl) ?? setup.serverUrl)
    : setup.serverUrl;
}

/**
 * Managed ("new") setups may only open the configured local stack origin.
 * A saved or IPC URL that normalizes to a different loopback host/port is rejected.
 */
export function managedLocalOpenUrl(requestedUrl: string, localWebUrl: string): string | null {
  const managed = normalizeServerUrl(localWebUrl);
  const requested = normalizeServerUrl(requestedUrl);
  if (managed === null || requested === null || requested !== managed) return null;
  return managed;
}

/**
 * The private managed-stack token may travel over HTTPS anywhere, or over HTTP
 * only to loopback. Private-network and .local HTTP stay cleartext on a LAN, so
 * they must not receive the token.
 */
export function maySendDesktopStackToken(serverUrl: string): boolean {
  try {
    const url = new URL(serverUrl);
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:") return isLoopbackHost(url.hostname);
    return false;
  } catch {
    return false;
  }
}

/** Validates an untrusted value (saved file or IPC payload) into a usable setup. */
export function parseSetupInput(value: unknown): DesktopSetup | null {
  if (typeof value !== "object" || value === null) return null;

  const { mode, serverUrl } = value as Record<string, unknown>;
  if (mode !== "new" && mode !== "existing") return null;
  if (typeof serverUrl !== "string") return null;

  const normalized = normalizeServerUrl(serverUrl);
  if (normalized === null) return null;
  if (mode === "new" && !isLoopbackHost(new URL(normalized).hostname)) return null;
  const inputHeaders = (value as Record<string, unknown>).headers;
  const headers = inputHeaders === undefined ? undefined : parseServerHeaders(inputHeaders);
  if (headers === null || (mode === "new" && headers && Object.keys(headers).length)) return null;
  if (
    headers &&
    Object.keys(serverHeadersForOrigin(normalized, normalized, headers)).length !==
      Object.keys(headers).length
  )
    return null;
  return {
    mode,
    serverUrl: normalized,
    ...(headers === undefined || Object.keys(headers).length === 0 ? {} : { headers }),
  };
}

export function parseStoredSetup(raw: string): DesktopSetup | null {
  try {
    return parseSetupInput(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function serializeSetup(setup: DesktopSetup): string {
  if (Object.keys(setup.headers ?? {}).length)
    throw new Error("Server headers require encrypted storage.");
  return `${JSON.stringify(setup, null, 2)}\n`;
}

/**
 * Decides between the first-run setup window and the app window. An explicit
 * `RAKAZO_WEB_URL` still wins over saved configuration so test and performance
 * harnesses can point the shell anywhere without touching a user's real setup.
 */
export function resolveStartupTarget(input: {
  managedUrl?: string;
  envUrl?: string;
  saved?: DesktopSetup | null;
  forceSetup?: boolean;
}): StartupTarget {
  const managedUrl = input.managedUrl?.trim();
  if (managedUrl !== undefined && managedUrl !== "") {
    const url = managedDesktopAppUrl(managedUrl);
    if (url !== null) return { kind: "app", url, source: "managed" };
  }
  if (input.forceSetup === true) return { kind: "setup" };

  const envUrl = input.envUrl?.trim();
  if (envUrl !== undefined && envUrl !== "") {
    const target = URL.parse(envUrl);
    if (target?.pathname === "/" && normalizeServerUrl(envUrl) === DEFAULT_TASKILO_SERVER_URL) {
      target.pathname = "/welcome";
      return { kind: "app", url: target.href, source: "env" };
    }
    return { kind: "app", url: envUrl, source: "env" };
  }

  if (input.saved != null) {
    const saved = parseSetupInput(input.saved);
    if (saved !== null) return { kind: "app", url: desktopSetupEntryUrl(saved), source: "saved" };
  }
  return { kind: "setup" };
}

/** Turns a network failure into something a person can act on. */
/** Turns a network failure into something a person can act on. */
export function probeFailureMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return t("Timed out reaching that address.");
  }
  const detail = error instanceof Error ? error.message : String(error);
  if (detail.includes("CONNECTION_REFUSED") || detail.includes("ECONNREFUSED")) {
    return t("Nothing is listening at that address yet.");
  }
  if (detail.includes("NAME_NOT_RESOLVED") || detail.includes("ENOTFOUND")) {
    return t("That host could not be found.");
  }
  if (detail.includes("CERT_") || detail.includes("SSL")) {
    return t("The server's HTTPS certificate was rejected.");
  }
  return t("Could not reach that address.");
}

/** Bundle only the managed local stack or the release's explicitly pinned account service. */
export function servesBundledRenderer(
  targetUrl: string,
  managedLocalStack: boolean,
  accountServerUrl?: string,
): boolean {
  try {
    const origin = normalizeServerUrl(targetUrl);
    if (origin === null) return false;
    if (origin.startsWith("https:") && origin === normalizeServerUrl(accountServerUrl ?? ""))
      return true;
    if (!managedLocalStack) return false;
    const url = new URL(origin);
    return isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/** Each Rakazo origin gets its own persistent cookie and storage partition. */
export function sessionPartitionForServerUrl(targetUrl: string): string | null {
  try {
    const url = new URL(targetUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const digest = createHash("sha256").update(url.origin).digest("hex").slice(0, 24);
    return `persist:rakazo-${digest}`;
  } catch {
    return null;
  }
}

/** External pages are opened by the OS, never in a privileged Electron child window. */
export function safeExternalUrl(targetUrl: string): string | null {
  try {
    const url = new URL(targetUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function isRakazoHealth(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const json = (value as { json?: unknown }).json;
  return (
    typeof json === "object" &&
    json !== null &&
    (json as { ok?: unknown }).ok === true &&
    typeof (json as { version?: unknown }).version === "string"
  );
}

export function desktopStackImageTag(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { ok, imageTag } = value as Partial<DesktopStackProbeResponse>;
  return ok === true && typeof imageTag === "string" && imageTag !== "" ? imageTag : null;
}

/** Reads a small probe response without letting an untrusted stream stall on cleanup. */
export async function readProbeJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > PROBE_RESPONSE_LIMIT_BYTES) {
    cancelProbeBody(response.body);
    return null;
  }
  if (response.body === null) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PROBE_RESPONSE_LIMIT_BYTES) {
        cancelProbeBody(reader);
        return null;
      }
      chunks.push(value);
    }
  } catch (error) {
    cancelProbeBody(reader);
    throw error;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already cancelled or released
    }
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

function cancelProbeBody(
  body: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | null,
): void {
  try {
    void Promise.resolve(body?.cancel()).catch(() => undefined);
  } catch {
    // Probe cleanup is best-effort.
  }
}

/** Configured headers for a request to the saved server, including its websockets; none elsewhere. */
export function serverHeadersFor(url: string, setup: DesktopSetup | null): Record<string, string> {
  if (!setup?.headers) return {};
  try {
    const target = new URL(url);
    if (target.protocol === "ws:") target.protocol = "http:";
    if (target.protocol === "wss:") target.protocol = "https:";
    return target.origin === new URL(setup.serverUrl).origin ? setup.headers : {};
  } catch {
    return {};
  }
}
