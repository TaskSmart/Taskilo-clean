import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  OAuthError,
  ServerError,
  TemporarilyUnavailableError,
  TooManyRequestsError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import type { ConnectorTool } from "@rakazo/adapter-kit";
import type { McpServer } from "@rakazo/db";
import { UNAVAILABLE_TOOL } from "./mcp/mcp-connector.tool-definition.js";
import { McpReauthorizationRequiredError } from "./mcp/mcp-oauth.js";
import { needsMcpOAuthClient } from "./mcp/mcp-server-health.js";
import { McpOAuthServerMismatchError } from "./mcp-oauth-client.js";

export const DISCOVERY_BACKOFF_MS = 30_000;
export const DISCOVERY_BACKOFF_MAX_MS = 5 * 60_000;
export const RECONNECT_BACKOFF_MS = 60 * 60_000;
export { UNAVAILABLE_TOOL };
export class McpDiscoveryTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`did not list its tools within ${Math.round(timeoutMs / 1000)}s`);
    this.name = "McpDiscoveryTimeoutError";
  }
}
export type ExpectedFailure = "reconnect" | "unreachable";
export function isRejectedTokenError(error: unknown): boolean {
  return error instanceof McpError && error.code === -32302;
}
const UNREACHABLE_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function expectedFailure(error: unknown, depth = 0): ExpectedFailure | undefined {
  if (depth > 5 || !(error instanceof Error)) return undefined;
  if (error instanceof McpConnectFailure) return error.expected;
  if (error instanceof McpDiscoveryTimeoutError) return "unreachable";
  if (
    error instanceof McpReauthorizationRequiredError ||
    error instanceof UnauthorizedError ||
    error instanceof McpOAuthServerMismatchError
  )
    return "reconnect";
  if (error instanceof StreamableHTTPError) {
    // A timeout, rate limit or server error is the server's own outage.
    if (error.code === 408 || error.code === 429 || (error.code ?? 0) >= 500) return "unreachable";
    // A 4xx or a non-MCP body (often an HTML page) means the endpoint is not an MCP server.
    if (error.code === -1 || (error.code !== undefined && error.code >= 400 && error.code < 500))
      return "reconnect";
  }
  // On a live session the next connect renews the token, so only wait briefly.
  if (isRejectedTokenError(error)) return "unreachable";
  // JSON-RPC reserves -32000 to -32099 for server errors, such as a proxy's failed upstream.
  if (error instanceof McpError && error.code <= -32000 && error.code >= -32099)
    return "unreachable";
  // The server's own OAuth endpoint failed or is overloaded; it usually recovers by itself.
  if (
    error instanceof ServerError ||
    error instanceof TemporarilyUnavailableError ||
    error instanceof TooManyRequestsError
  )
    return "unreachable";
  // The authorization server refused our client or grant, or cannot register a client at
  // all; the user signs in again or enters a pre-registered client.
  if (error instanceof OAuthError || needsMcpOAuthClient(error)) return "reconnect";
  const code = (error as { code?: unknown }).code;
  if (code === "ENOTFOUND") return "reconnect";
  if (typeof code === "string" && UNREACHABLE_CODES.has(code)) return "unreachable";
  const inner = error instanceof AggregateError ? error.errors : [error.cause];
  for (const cause of inner) {
    const kind = expectedFailure(cause, depth + 1);
    if (kind) return kind;
  }
  return undefined;
}

export class McpConnectFailure extends Error {
  constructor(
    message: string,
    readonly expected: ExpectedFailure | undefined,
  ) {
    super(message);
    this.name = "McpConnectFailure";
  }
}

export function recoveredSince(
  server: { healthStatus?: string | null; healthCheckedAt?: Date | null },
  since: number,
): boolean {
  return server.healthStatus === "ok" && (server.healthCheckedAt?.getTime() ?? 0) > since;
}

export function unavailableTool(server: McpServer, reason: string): ConnectorTool {
  const brief = reason.length > 400 ? `${reason.slice(0, 400)}...` : reason;
  return {
    name: `mcp__${server.slug}__unavailable`,
    description: `The MCP server "${server.name}" is assigned to you but is unavailable right now, so none of its tools can be used. Reason: ${brief}. Tell the user it failed to start rather than saying it is not assigned. Calling this tool returns the same error.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true,
    route: {
      connectorId: "mcp",
      resourceId: server.id,
      resourceRevision: server.revision,
      toolName: UNAVAILABLE_TOOL,
      catalogGroup: server.slug,
    },
  };
}
