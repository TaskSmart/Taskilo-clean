import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformation } from "@modelcontextprotocol/sdk/shared/auth.js";
import { ClientError } from "@rakazo/core";
import { MCP_DYNAMIC_REGISTRATION_UNSUPPORTED } from "./mcp/mcp-server-health.js";

export type McpOAuthClient = OAuthClientInformation & {
  authorization_server?: string;
  scope?: string;
  authorization_params?: string;
};

export class McpOAuthServerMismatchError extends ClientError {
  constructor() {
    super(
      "BAD_REQUEST",
      "MCP OAuth authorization server differs from the one this client was first used with; reconfigure the server's OAuth client",
    );
    this.name = "McpOAuthServerMismatchError";
  }
}

export function boundMcpClient(
  client: McpOAuthClient,
  authorizationServer: string | undefined,
): OAuthClientInformation {
  if (!authorizationServer) throw new Error("MCP OAuth authorization server is unknown");
  if (
    client.authorization_server &&
    client.authorization_server !== new URL(authorizationServer).href
  )
    throw new McpOAuthServerMismatchError();
  const {
    authorization_server: _server,
    scope: _scope,
    authorization_params: _params,
    ...information
  } = client;
  return information;
}

export function sameMcpOAuthClient(
  left: McpOAuthClient | undefined,
  right: McpOAuthClient | undefined,
): boolean {
  if (!left || !right) return left === right;
  return (
    left.client_id === right.client_id &&
    left.client_secret === right.client_secret &&
    left.scope === right.scope &&
    left.authorization_params === right.authorization_params
  );
}

/** The registration method must be supported both here and by the issuer. */
export function mcpRegistrationAuthMethod(
  discovery: OAuthDiscoveryState | undefined,
): string | undefined {
  const advertised = discovery?.authorizationServerMetadata?.token_endpoint_auth_methods_supported;
  if (!Array.isArray(advertised) || advertised.length === 0) return undefined;
  const method = ["none", "client_secret_post", "client_secret_basic"].find((value) =>
    advertised.includes(value),
  );
  if (!method)
    throw new Error(
      `${MCP_DYNAMIC_REGISTRATION_UNSUPPORTED} with a supported client-authentication method`,
    );
  return method;
}
