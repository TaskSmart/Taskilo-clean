import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { McpOAuthEnvField } from "@rakazo/contracts";
import {
  mcpOAuthEnvReferences,
  resolveMcpOAuthEnv,
  resolveMcpOAuthFileTemplate,
} from "@rakazo/contracts";
import type { OAuthMaterial } from "./mcp/mcp-oauth.js";
import { accessTokenExpiresAt, McpReauthorizationRequiredError } from "./mcp/mcp-oauth.js";
import { mcpCredentialFileSecrets } from "./mcp-credential-files.js";

/** Resolve only credentials explicitly requested by a child; never rewrite the stored templates. */
export async function resolveMcpStdioCredentials(
  serverId: string,
  material: OAuthMaterial,
  provider?: Pick<OAuthClientProvider, "tokens">,
): Promise<{
  env: Record<string, string>;
  files: Record<string, string>;
  secrets: string[];
  renewAt?: number;
}> {
  const env = material.env ?? {};
  const files = material.files ?? {};
  const references = [...Object.values(env), ...Object.values(files)].map(mcpOAuthEnvReferences);
  if (references.some((reference) => reference.unknown.length))
    throw new Error("Unknown MCP OAuth template field");
  const fields = new Set(references.flatMap((reference) => reference.fields));
  let values: Partial<Record<McpOAuthEnvField, string>> = {};
  let renewAt: number | undefined;
  if (fields.size) {
    const tokens = await provider?.tokens();
    const expiresAt = accessTokenExpiresAt(material.oauth);
    if (!tokens || (expiresAt !== undefined && Date.now() >= expiresAt))
      throw new McpReauthorizationRequiredError(serverId);
    values = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      client_id: material.oauthClient?.client_id,
      client_secret: material.oauthClient?.client_secret,
      expires_at: expiresAt === undefined ? undefined : String(expiresAt),
      scope: tokens.scope ?? material.oauthClient?.scope,
      token_type: tokens.token_type,
    };
    if (expiresAt !== undefined && (fields.has("access_token") || fields.has("expires_at")))
      renewAt = expiresAt - (tokens.refresh_token ? 60_000 : 0);
  }
  const resolvedEnv = resolveMcpOAuthEnv(env, values);
  const resolvedFiles = Object.fromEntries(
    Object.entries(files).map(([key, value]) => [
      key,
      resolveMcpOAuthFileTemplate(value, values, key),
    ]),
  );
  const secrets = [
    ...Object.entries(env)
      .filter(([, value]) => mcpOAuthEnvReferences(value).fields.length)
      .map(([key]) => resolvedEnv[key]!),
    ...mcpCredentialFileSecrets(resolvedFiles),
  ];
  // Children can quote JSON fields independently of their surrounding document.
  for (const value of [...secrets, ...Object.values(values)])
    if (value) secrets.push(JSON.stringify(value).slice(1, -1));
  return { env: resolvedEnv, files: resolvedFiles, secrets, renewAt };
}
