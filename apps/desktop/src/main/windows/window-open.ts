import { hash } from "node:crypto";
import { MCP_SIGNIN_WINDOW_PREFIX, PAGE_WEB_APP_WINDOW } from "@rakazo/contracts";

const OAUTH_POPUP_NAMES = new Set([
  "rakazo-app-connect",
  "rakazo-mcp-oauth",
  "rakazo-sso-oauth",
  "rakazo-model-oauth",
  "rakazo-plugin-connect",
]);

/** A server id from a per-server MCP sign-in window name; null otherwise. */
export function mcpOAuthPopupServerId(frameName: string): string | null {
  if (!frameName.startsWith(MCP_SIGNIN_WINDOW_PREFIX)) return null;
  const serverId = frameName.slice(MCP_SIGNIN_WINDOW_PREFIX.length);
  return isMcpOAuthServerId(serverId) ? serverId : null;
}

export function isMcpOAuthServerId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

/** One persistent cookie jar per connected instance and server. */
export function mcpOAuthPartition(appUrl: string, serverId: string) {
  const url = new URL(appUrl);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !isMcpOAuthServerId(serverId)
  ) {
    throw new Error("Invalid sign-in partition");
  }
  // Only public identifiers belong in this stable directory name. Keep the existing cookie jars.
  const digest = hash("sha256", JSON.stringify([url.origin, serverId])).slice(0, 24);
  return `persist:rakazo-mcp-${digest}`;
}

export function shouldOpenInAppPopup(
  appOrigin: string | null,
  childUrl: string,
  frameName: string,
) {
  let target: URL;
  try {
    target = new URL(childUrl);
  } catch {
    return false;
  }

  if (childUrl === "about:blank" && frameName === "rakazo-sso-oauth") return true;

  const isHttp = target.protocol === "http:" || target.protocol === "https:";
  if (appOrigin !== null && target.origin === appOrigin) {
    // The system browser exposes installation and maintains its own signed-in session.
    if (frameName === PAGE_WEB_APP_WINDOW && /^\/page\/[^/]+$/.test(target.pathname)) return false;
    return isHttp;
  }
  return (
    target.protocol === "https:" &&
    (OAUTH_POPUP_NAMES.has(frameName) ||
      (frameName.startsWith("rakazo-mcp-oauth:") &&
        frameName.length > "rakazo-mcp-oauth:".length) ||
      mcpOAuthPopupServerId(frameName) !== null)
  );
}

/** Keep auth cookies in the parent app's server-specific session. */
export function oauthPopupSessionPreferences(partition: string | null) {
  return {
    preload: "",
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    ...(partition === null ? {} : { partition }),
  };
}
