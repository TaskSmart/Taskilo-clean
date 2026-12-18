import { isLoopbackHost, isPrivateNetworkHost } from "./network-host.js";
import { TASKILO_SITE_ORIGIN, TASKILO_STAGING_ORIGIN } from "./taskilo-site.js";

export const PHONE_PAIRING_CODE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
export const MAX_PAIRED_DEVICE_NAME_LENGTH = 80;

export type DesktopPhoneAccessMode = "off" | "lan" | "https";

export type DesktopPhoneAccessConfig =
  | { mode: "off" }
  | { mode: "lan" }
  | { mode: "https"; origin: string };

export interface DesktopPhoneAccessState {
  mode: DesktopPhoneAccessMode;
  /** The origin a phone should connect to while phone access is enabled, or null when off/unavailable. */
  reachableOrigin: string | null;
  /** Detected private LAN origin for this host (`http://<lan-ip>:<port>`), when an IPv4 interface is present. */
  lanOrigin: string | null;
  /** Saved HTTPS origin when configured for away-from-home access. */
  httpsOrigin: string | null;
  /** Loopback port the managed web server listens on, for an HTTPS reverse proxy or tunnel. */
  localPort: number;
}

export interface RakazoDesktopPhoneAccess {
  /** Null when the app is not connected to its own `This computer` server. */
  state: () => Promise<DesktopPhoneAccessState | null>;
  /** Saves the explicit access mode and restarts the local stack so bind/origin changes apply. */
  update: (config: DesktopPhoneAccessConfig) => Promise<DesktopPhoneAccessState | null>;
}

export const PHONE_PAIRING_SUCCESS_MS = 1_600;

export interface PairedPhoneSession {
  /** Present only when the current desktop's pairing receipt matches this session. */
  pairingId?: string;
  sessionId: string;
  deviceName: string;
  createdAt: string;
  updatedAt: string;
  ipAddress: string | null;
}

export interface PhonePairingCodeResponse {
  /** Non-secret receipt reference, independent of the one-time credential. */
  pairingId?: string;
  code: string;
  expiresAt: string;
}

export interface PhonePairingListResponse {
  sessions: PairedPhoneSession[];
}

type ParsedPhonePairingUrl =
  | { ok: true; server: string; code: string }
  | { ok: false; reason: "invalid-url" | "insecure-http" | "invalid-code" };

/** Validates an explicit HTTPS origin for away-from-home phone access (no credentials, path, or query). */
export function normalizeHttpsOrigin(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!url.hostname || isLoopbackHost(url.hostname) || url.username || url.password) return null;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

// A hosted account is separate from the local server, never its reverse proxy.
export function normalizePhoneProxyOrigin(input: string): string | null {
  const origin = normalizeHttpsOrigin(input);
  if (!origin) return null;
  const hostname = new URL(origin).hostname.replace(/\.$/, "");
  return [TASKILO_SITE_ORIGIN, TASKILO_STAGING_ORIGIN].some(
    (site) => new URL(site).hostname === hostname,
  )
    ? null
    : origin;
}

/** Builds a `taskilo://pair` deep link for QR scanning or manual copy between desktop and mobile. */
export function buildPhonePairingUrl(serverOrigin: string, code: string): string | null {
  const target = parsePhonePairingParams(serverOrigin, code);
  if (!target.ok) return null;
  const params = new URLSearchParams({ server: target.server, code: target.code });
  const scheme = target.server === TASKILO_STAGING_ORIGIN ? "taskilo-staging" : "taskilo";
  return `${scheme}://pair?${params.toString()}`;
}

/** Validates raw `server` and `code` pairing parameters from a deep link or URL. */
export function parsePhonePairingParams(
  rawServerInput: string,
  rawCodeInput: string,
): ParsedPhonePairingUrl {
  const rawServer = rawServerInput.trim();
  const code = rawCodeInput.trim();
  if (!rawServer) return { ok: false, reason: "invalid-url" };

  let serverUrl: URL;
  try {
    serverUrl = new URL(rawServer);
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (serverUrl.protocol !== "http:" && serverUrl.protocol !== "https:") {
    return { ok: false, reason: "invalid-url" };
  }
  if (
    !serverUrl.hostname ||
    serverUrl.username !== "" ||
    serverUrl.password !== "" ||
    serverUrl.pathname !== "/" ||
    serverUrl.search !== "" ||
    serverUrl.hash !== ""
  ) {
    return { ok: false, reason: "invalid-url" };
  }
  if (serverUrl.protocol === "http:" && !isPrivateNetworkHost(serverUrl.hostname)) {
    return { ok: false, reason: "insecure-http" };
  }
  if (!PHONE_PAIRING_CODE_PATTERN.test(code)) {
    return { ok: false, reason: "invalid-code" };
  }
  return { ok: true, server: serverUrl.origin, code };
}

/** Parses and validates a `taskilo://pair?server=...&code=...` deep link or pasted pairing link. */
export function parsePhonePairingUrl(input: string): ParsedPhonePairingUrl {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "invalid-url" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (
    !["taskilo:", "taskilo-staging:"].includes(parsed.protocol) ||
    parsed.host.toLowerCase() !== "pair" ||
    parsed.username ||
    parsed.password ||
    parsed.pathname ||
    parsed.hash ||
    parsed.searchParams.getAll("server").length !== 1 ||
    parsed.searchParams.getAll("code").length !== 1
  ) {
    return { ok: false, reason: "invalid-url" };
  }
  return parsePhonePairingParams(
    parsed.searchParams.get("server") ?? "",
    parsed.searchParams.get("code") ?? "",
  );
}
