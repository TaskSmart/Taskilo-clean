import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { McpServerConfigInput, parseMcpOAuthAuthorizationParams } from "@rakazo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  McpReauthorizationRequiredError,
  oauthMaterialSecrets,
  StoredMcpOAuthProvider,
} from "./mcp/mcp-oauth.js";
import {
  boundMcpClient,
  McpOAuthServerMismatchError,
  mcpRegistrationAuthMethod,
} from "./mcp-oauth-client.js";

afterEach(() => vi.restoreAllMocks());
const issuer = "https://auth.example.test/";
const client = { client_id: "synthetic-client", client_secret: "synthetic-private-client-secret" };
const redirectUri = "https://app.example.test/callback";

describe("registered MCP OAuth clients", () => {
  it("propagates a grant fence during proactive refresh instead of returning an uncommitted token", async () => {
    const material = {
      oauthClient: { ...client, authorization_server: issuer },
      oauth: {
        tokens: {
          access_token: "synthetic-old-access",
          refresh_token: "synthetic-refresh",
          token_type: "bearer",
          expires_in: 3600,
        },
        obtainedAt: Date.now() - 3_550_000,
        discoveryState: {
          authorizationServerUrl: issuer,
          authorizationServerMetadata: {
            token_endpoint: `${issuer}token`,
          } as OAuthDiscoveryState["authorizationServerMetadata"],
        },
      },
    };
    const refresh = vi.fn(async () => {
      throw new McpReauthorizationRequiredError("server");
    });
    const provider = new StoredMcpOAuthProvider("server", material, vi.fn(), { refresh });
    await expect(provider.tokens()).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
    expect(refresh).toHaveBeenCalledWith("synthetic-refresh");
  });

  it("validates optional registered clients through the shared remote contract", () => {
    const config = {
      name: "MCP",
      slug: "mcp",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test/mcp",
    };
    expect(
      McpServerConfigInput.parse({
        ...config,
        oauthClient: { clientId: " client ", scope: " read " },
      }).oauthClient,
    ).toEqual({ clientId: "client", scope: "read" });
    expect(
      McpServerConfigInput.safeParse({
        ...config,
        oauthClient: { clientId: "", clientSecret: "private" },
      }).success,
    ).toBe(false);
    expect(
      McpServerConfigInput.safeParse({
        ...config,
        oauthClient: { clientId: "client", authorizationParams: "state=attacker" },
      }).success,
    ).toBe(false);
    expect(McpServerConfigInput.parse({ ...config, oauthClient: null }).oauthClient).toBeNull();
  });
  it.each([
    "response_type",
    "client_id",
    "redirect_uri",
    "scope",
    "state",
    "code_challenge",
    "code_challenge_method",
    "resource",
  ])("refuses the flow-owned %s parameter", (key) => {
    expect(() => parseMcpOAuthAuthorizationParams(`${encodeURIComponent(key)}=override`)).toThrow(
      "set by the OAuth flow",
    );
  });
  it("parses extra parameters without changing object prototypes", () => {
    const params = parseMcpOAuthAuthorizationParams(
      "?access_type=offline&prompt=consent&__proto__=value",
    );
    expect(Object.getPrototypeOf(params)).toBeNull();
    expect(params).toMatchObject({ access_type: "offline", prompt: "consent" });
    expect(Reflect.get(params, "__proto__")).toBe("value");
  });
  it("binds a registered client to one issuer and excludes host-only settings", () => {
    expect(
      boundMcpClient(
        {
          ...client,
          scope: "read",
          authorization_params: "prompt=consent",
          authorization_server: issuer,
        },
        issuer,
      ),
    ).toEqual(client);
    expect(() =>
      boundMcpClient(
        { ...client, authorization_server: issuer },
        "https://different.example.test/",
      ),
    ).toThrow(McpOAuthServerMismatchError);
    expect(() => boundMcpClient(client, undefined)).toThrow("unknown");
  });
  it("checks the issuer before returning configured credentials and adopts a concurrent binding", async () => {
    const material = {
      oauthClient: { ...client },
      oauth: { discoveryState: { authorizationServerUrl: issuer } },
    };
    const provider = new StoredMcpOAuthProvider("server", material, vi.fn());
    expect(provider.clientInformation()).toEqual(client);
    expect(material.oauthClient).toHaveProperty("authorization_server", issuer);
    expect(() =>
      provider.adoptClientBinding({
        ...client,
        authorization_server: "https://different.example.test/",
      }),
    ).toThrow(McpOAuthServerMismatchError);
    expect(provider.clientInformation()).toEqual(client);
    await expect(
      provider.saveDiscoveryState({ authorizationServerUrl: "https://different.example.test/" }),
    ).rejects.toThrow(McpOAuthServerMismatchError);
  });
  it("uses configured scopes and allowed parameters without overriding PKCE or state", async () => {
    const onAuthorization = vi.fn();
    const provider = new StoredMcpOAuthProvider(
      "server",
      {
        oauthClient: {
          ...client,
          scope: "read write",
          authorization_params: "access_type=offline&prompt=consent",
        },
        oauth: {
          discoveryState: {
            authorizationServerUrl: issuer,
            authorizationServerMetadata: {
              scopes_supported: ["offline_access"],
            } as OAuthDiscoveryState["authorizationServerMetadata"],
          },
        },
      },
      vi.fn(),
      { redirectUri, onAuthorization },
    );
    await provider.redirectToAuthorization(
      new URL(
        `${issuer}authorize?state=flow-state&code_challenge=pkce&scope=advertised&prompt=login`,
      ),
    );
    const url = onAuthorization.mock.calls[0]![0] as URL;
    expect(url.searchParams.get("scope")).toBe("read write offline_access");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("login");
    expect(url.searchParams.get("state")).toBe("flow-state");
    expect(url.searchParams.get("code_challenge")).toBe("pkce");
  });
  it("includes configured client secrets in runtime redaction", () => {
    expect(oauthMaterialSecrets({ oauthClient: client })).toContain(client.client_secret);
  });
  it.each([
    [["none", "client_secret_post"], "none"],
    [["client_secret_basic", "client_secret_post"], "client_secret_post"],
    [["client_secret_basic"], "client_secret_basic"],
    [[], undefined],
  ])("negotiates a supported dynamic registration method from %j", (methods, expected) => {
    expect(
      mcpRegistrationAuthMethod({
        authorizationServerUrl: issuer,
        authorizationServerMetadata: {
          token_endpoint_auth_methods_supported: methods,
        } as OAuthDiscoveryState["authorizationServerMetadata"],
      }),
    ).toBe(expected);
  });
  it("refuses a registration method that requires unsupported key material", () => {
    expect(() =>
      mcpRegistrationAuthMethod({
        authorizationServerUrl: issuer,
        authorizationServerMetadata: {
          token_endpoint_auth_methods_supported: ["private_key_jwt"],
        } as OAuthDiscoveryState["authorizationServerMetadata"],
      }),
    ).toThrow("does not support dynamic client registration");
  });
  it("does not advertise a dynamic registration method for a configured client", () => {
    const provider = new StoredMcpOAuthProvider("server", { oauthClient: client }, vi.fn(), {
      redirectUri,
    });
    expect(provider.clientMetadata.token_endpoint_auth_method).toBeUndefined();
  });
});
