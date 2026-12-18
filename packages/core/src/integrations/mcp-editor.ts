import type { McpServerConfigInput as Config, McpServer } from "@rakazo/contracts";
import { McpServerConfigInput } from "@rakazo/contracts";
import { deriveMcpSlug } from "./mcp.js";

export type McpEditorDraft = {
  name: string;
  transport: Config["transport"];
  endpoint: string;
  command: string;
  args: string;
  enabled: boolean;
  credentialUpdate: "keep" | "replace" | "clear";
  oauthClientUpdate: "keep" | "replace" | "remove";
  authorizationServer: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  authorizationParams: string;
  secret: string;
  headers: [string, string][];
  env: [string, string][];
  files: [string, string][];
};

export function mcpEditorDraft(
  server?: McpServer,
  headers: string[] = [],
  env: string[] = [],
): McpEditorDraft {
  return {
    name: server?.name ?? "",
    transport: server?.transport ?? "streamable_http",
    endpoint: server?.endpoint ?? "",
    command: server?.command ?? "",
    args: server ? "" : "[]",
    enabled: server?.enabled ?? true,
    credentialUpdate: server ? "keep" : "replace",
    oauthClientUpdate: "keep",
    authorizationServer: "",
    clientId: server?.oauthClientId ?? "",
    clientSecret: "",
    scope: "",
    authorizationParams: "",
    secret: "",
    headers: [...new Set([...(server?.headerKeys ?? []), ...headers])]
      .slice(0, 32)
      .map((key) => [key, ""]),
    files: (server?.fileKeys ?? []).map((key) => [key, ""]),
    env: [...new Set([...(server?.envKeys ?? []), ...env])].slice(0, 32).map((key) => [key, ""]),
  };
}

/** A masked form never fabricates stored values, and validation never echoes input secrets. */
export function mcpEditorConfig(draft: McpEditorDraft, existing?: McpServer): Config {
  try {
    const values = (entries: [string, string][], caseInsensitive = false, limit = 32) => {
      if (
        entries.length > limit ||
        new Set(entries.map(([key]) => (caseInsensitive ? key.trim().toLowerCase() : key.trim())))
          .size !== entries.length
      )
        throw new Error();
      if (entries.some(([key, value]) => !key.trim() || !value.trim())) throw new Error();
      return Object.fromEntries(entries.map(([key, value]) => [key.trim(), value]));
    };
    const replace = draft.credentialUpdate === "replace";
    const base = {
      name: draft.name.trim(),
      slug: existing?.slug ?? deriveMcpSlug(draft.name.trim()),
      description: existing?.description ?? "",
      enabled: draft.enabled,
      credentialUpdate: draft.credentialUpdate,
      ...(draft.oauthClientUpdate === "remove"
        ? { oauthClient: null }
        : draft.oauthClientUpdate === "replace"
          ? {
              oauthClient: {
                clientId: draft.clientId.trim(),
                ...(draft.transport === "stdio"
                  ? { authorizationServer: draft.authorizationServer.trim() }
                  : {}),
                ...(draft.clientSecret ? { clientSecret: draft.clientSecret } : {}),
                ...(draft.scope.trim() ? { scope: draft.scope.trim() } : {}),
                ...(draft.authorizationParams.trim()
                  ? { authorizationParams: draft.authorizationParams.trim() }
                  : {}),
              },
            }
          : {}),
      ...(replace && draft.secret ? { secret: draft.secret } : {}),
    };
    return McpServerConfigInput.parse(
      draft.transport === "stdio"
        ? {
            ...base,
            transport: draft.transport,
            command: draft.command.trim(),
            ...(draft.args.trim() ? { args: JSON.parse(draft.args) } : {}),
            ...(replace ? { files: values(draft.files, false, 8) } : {}),
            env: replace ? values(draft.env) : {},
          }
        : {
            ...base,
            transport: draft.transport,
            endpoint: draft.endpoint.trim(),
            headers: replace ? values(draft.headers, true) : {},
          },
    );
  } catch {
    throw new Error("Invalid server configuration.");
  }
}
