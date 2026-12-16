import { McpServerConfigInput } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  buildMcpUpdateMaterial as buildFromParsed,
  mcpCredentialDestinationChanged,
} from "./mcp-material.js";

// The router parses an update before building its material, so the tests do too.
const buildMcpUpdateMaterial = (
  existing: Parameters<typeof buildFromParsed>[0],
  input: unknown,
  options?: Parameters<typeof buildFromParsed>[2],
) => buildFromParsed(existing, McpServerConfigInput.parse(input), options);

describe("buildMcpUpdateMaterial", () => {
  it("binds stdio clients to an explicit issuer and drops old secrets and grants when that issuer changes", () => {
    const config = {
      transport: "stdio" as const,
      name: "Local",
      slug: "local",
      command: "node",
      env: {},
      enabled: true,
      description: "",
      credentialUpdate: "keep" as const,
    };
    const existing = {
      env: { TOKEN: "{{oauth.access_token}}" },
      oauthClient: {
        client_id: "client",
        client_secret: "synthetic-old-secret",
        authorization_server: "https://issuer.example.test/",
      },
      oauth: { tokens: { access_token: "old" } },
      oauthGeneration: 4,
    };
    expect(
      buildMcpUpdateMaterial(existing, {
        ...config,
        oauthClient: { clientId: "client", authorizationServer: "https://issuer.example.test" },
      }),
    ).toEqual({ action: "keep" });
    const next = buildMcpUpdateMaterial(existing, {
      ...config,
      oauthClient: { clientId: "client", authorizationServer: "https://other.example.test" },
    });
    expect(next).toEqual({
      action: "store",
      material: {
        env: existing.env,
        oauthClient: { client_id: "client", authorization_server: "https://other.example.test/" },
        oauthGeneration: 5,
      },
    });
    expect(JSON.stringify(next)).not.toContain("synthetic-old-secret");
  });

  it("preserves launch arguments while replacing or clearing static credential files", () => {
    const existing = {
      args: ["server.js", "path with spaces"],
      files: { AUTH_FILE: "old-document" },
      env: { API_KEY: "old-key" },
    };
    const config = {
      transport: "stdio" as const,
      name: "Local",
      slug: "local",
      command: "node",
      env: {},
      enabled: true,
      description: "",
    };
    expect(buildMcpUpdateMaterial(existing, { ...config, credentialUpdate: "clear" })).toEqual({
      action: "store",
      material: { args: existing.args },
    });
    expect(
      buildMcpUpdateMaterial(existing, {
        ...config,
        credentialUpdate: "replace",
        files: { NEXT_FILE: "new-document" },
      }),
    ).toEqual({
      action: "store",
      material: { args: existing.args, env: {}, files: { NEXT_FILE: "new-document" } },
    });
    expect(
      mcpCredentialDestinationChanged(
        { transport: "stdio", command: "node", args: existing.args },
        config,
      ),
    ).toBe(false);
    expect(
      mcpCredentialDestinationChanged(
        { transport: "stdio", command: "node", args: existing.args },
        { ...config, args: [] },
      ),
    ).toBe(true);
  });

  const editable = {
    transport: "streamable_http" as const,
    slug: "x",
    name: "x",
    enabled: true,
    description: "",
    endpoint: "https://same.example.test/mcp",
    headers: {},
  };

  const registered = {
    secret: "static-secret",
    oauthGeneration: 3,
    oauth: { tokens: { access_token: "old-grant" } },
    oauthClient: {
      client_id: "client",
      client_secret: "private-client",
      scope: "read",
      authorization_params: "prompt=consent",
      authorization_server: "https://auth.example.test/",
    },
  };

  it("keeps omitted and unchanged masked client settings including their issuer binding", () => {
    for (const oauthClient of [undefined, { clientId: "client" }]) {
      expect(
        buildMcpUpdateMaterial(registered, { ...editable, credentialUpdate: "keep", oauthClient }),
      ).toEqual({ action: "keep" });
    }
  });

  it("changes a client independently of masked static credentials and invalidates its grant", () => {
    const next = buildMcpUpdateMaterial(registered, {
      ...editable,
      credentialUpdate: "keep",
      oauthClient: { clientId: "different" },
    });
    expect(next).toEqual({
      action: "store",
      material: {
        secret: registered.secret,
        oauthGeneration: 4,
        oauthClient: { client_id: "different" },
      },
    });
    expect(registered.oauth.tokens.access_token).toBe("old-grant");
  });

  it("removes a configured client and its grant while keeping static credentials", () => {
    expect(
      buildMcpUpdateMaterial(registered, {
        ...editable,
        credentialUpdate: "keep",
        oauthClient: null,
      }),
    ).toEqual({ action: "store", material: { secret: registered.secret, oauthGeneration: 4 } });
  });

  it.each(["replace", "clear"] as const)(
    "retains a registered client and generation while static credentials %s",
    (credentialUpdate) => {
      const next = buildMcpUpdateMaterial(registered, { ...editable, credentialUpdate });
      expect(next.action).toBe("store");
      if (next.action === "store") {
        expect(next.material).toMatchObject({
          oauthClient: registered.oauthClient,
          oauthGeneration: 3,
          oauth: registered.oauth,
        });
        expect(next.material.secret).toBeUndefined();
      }
    },
  );

  it("clears requested scopes and parameters explicitly without forgetting a masked client secret", () => {
    const next = buildMcpUpdateMaterial(registered, {
      ...editable,
      credentialUpdate: "keep",
      oauthClient: { clientId: "client", scope: "", authorizationParams: "" },
    });
    expect(next).toEqual({
      action: "store",
      material: {
        secret: registered.secret,
        oauthGeneration: 4,
        oauthClient: {
          client_id: "client",
          client_secret: "private-client",
          authorization_server: "https://auth.example.test/",
        },
      },
    });
  });

  it("does not carry a registered client across a destination change unless supplied again", () => {
    const next = buildMcpUpdateMaterial(
      registered,
      { ...editable, endpoint: "https://different.example.test/mcp", credentialUpdate: "keep" },
      { endpointChanged: true },
    );
    expect(next).toEqual({ action: "store", material: { oauthGeneration: 4 } });
    const explicit = buildMcpUpdateMaterial(
      registered,
      { ...editable, oauthClient: { clientId: "client" }, credentialUpdate: "keep" },
      { endpointChanged: true },
    );
    expect(explicit).toEqual({
      action: "store",
      material: { oauthGeneration: 4, oauthClient: { client_id: "client" } },
    });
  });

  it("preserves the grant generation when static credentials are cleared or replaced", () => {
    const existing = {
      oauthGeneration: 7,
      secret: "old",
      oauth: { tokens: { access_token: "grant" } },
    };
    for (const credentialUpdate of ["clear", "replace"] as const) {
      const result = buildMcpUpdateMaterial(existing, { ...editable, credentialUpdate });
      expect(result.action).toBe("store");
      if (result.action === "store") {
        expect(result.material.oauthGeneration).toBe(7);
        expect(result.material.oauth).toEqual(existing.oauth);
        expect(result.material.secret).toBeUndefined();
      }
    }
  });

  it("raises the generation for each destination change including a change back", () => {
    let material = { oauthGeneration: 7 };
    for (const endpoint of ["https://different.example.test/mcp", editable.endpoint]) {
      const result = buildMcpUpdateMaterial(
        material,
        { ...editable, endpoint },
        { endpointChanged: true },
      );
      expect(result.action).toBe("store");
      if (result.action === "store") material = result.material as typeof material;
    }
    expect(material).toEqual({ oauthGeneration: 9 });
  });

  it("keeps masked credentials during an explicit metadata edit at the same destination", () => {
    expect(
      buildMcpUpdateMaterial(
        { headers: { Authorization: "private" }, secret: "private" },
        { ...editable, credentialUpdate: "keep" },
      ),
    ).toEqual({ action: "keep" });
  });

  it("replaces static material atomically while preserving same-destination OAuth", () => {
    expect(
      buildMcpUpdateMaterial(
        { secret: "old", headers: { Authorization: "old" }, oauth: { token: "existing" } },
        { ...editable, credentialUpdate: "replace", headers: { "X-Key": "new" } },
      ),
    ).toEqual({
      action: "store",
      material: { oauth: { token: "existing" }, headers: { "X-Key": "new" } },
    });
  });

  it("cannot retain credentials across a destination change with masked editing", () => {
    expect(
      buildMcpUpdateMaterial(
        { secret: "old", headers: { Authorization: "old" } },
        { ...editable, credentialUpdate: "keep" },
        { endpointChanged: true },
      ),
    ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
  });

  it("discards all old material when the destination changes", () => {
    expect(
      buildMcpUpdateMaterial(
        {
          secret: "old-secret",
          headers: { Authorization: "old-header" },
          env: { API_KEY: "old-env" },
          oauth: { token: "old-oauth" },
        },
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          enabled: true,
          description: "",
          endpoint: "https://new.example.test/mcp",
          headers: {},
        },
        { endpointChanged: true },
      ),
    ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
  });

  it("accepts only newly supplied credentials for a changed destination", () => {
    expect(
      buildMcpUpdateMaterial(
        { secret: "old-secret", env: { API_KEY: "old-env" }, oauth: { token: "old-oauth" } },
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          enabled: true,
          description: "",
          endpoint: "https://new.example.test/mcp",
          headers: { Authorization: "new-header" },
        },
        { endpointChanged: true },
      ),
    ).toEqual({
      action: "store",
      material: { oauthGeneration: 1, headers: { Authorization: "new-header" } },
    });
  });

  it("keeps the stored blob untouched when the update carries no credential data", () => {
    expect(
      buildMcpUpdateMaterial(
        {},
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          endpoint: "https://mcp.example.test",
          headers: {},
        },
      ),
    ).toEqual({ action: "keep" });
  });

  it("clears a stored blob that holds only an empty env record", () => {
    expect(
      buildMcpUpdateMaterial(
        { env: {} },
        { transport: "stdio", slug: "x", name: "x", command: "/bin/mcp", args: [], env: {} },
      ),
    ).toEqual({ action: "store", material: {} });
  });

  it("clears a stored blob that holds only an empty headers record", () => {
    expect(
      buildMcpUpdateMaterial(
        { headers: {} },
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          endpoint: "https://mcp.example.test",
          headers: {},
        },
      ),
    ).toEqual({ action: "store", material: {} });
  });

  it("clears an empty headers record left behind when a command change drops the arguments", () => {
    // A remote server that became stdio can hold `{ headers: {}, args }`; once the new
    // command discards the arguments, nothing real is left to store.
    expect(
      buildMcpUpdateMaterial(
        { headers: {}, args: ["--token", "old"] },
        { transport: "stdio", slug: "x", name: "x", command: "/bin/other", args: [], env: {} },
        { commandChanged: true },
      ),
    ).toEqual({ action: "store", material: {} });
  });

  it("clears the credential when an update removes every stored header", () => {
    expect(
      buildMcpUpdateMaterial(
        { headers: { Authorization: "Bearer fake-token" } },
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          endpoint: "https://mcp.example.test",
          headers: {},
        },
      ),
    ).toEqual({ action: "store", material: {} });
  });

  it("keeps a material without container keys when nothing is supplied", () => {
    // A secret-less row reaches the builder as {} or with only synthesized empty
    // arguments; keep must stay keep so the caller neither stores nor clears a row.
    expect(
      buildMcpUpdateMaterial(
        { args: [] },
        { transport: "stdio", slug: "x", name: "x", command: "/bin/mcp", args: [], env: {} },
      ),
    ).toEqual({ action: "keep" });
  });

  it("stores a merged blob when a new secret is supplied, preserving OAuth state", () => {
    const existing = { secret: "old-token", oauth: { tokens: { access_token: "t" } } };
    const result = buildMcpUpdateMaterial(existing, {
      transport: "streamable_http",
      slug: "x",
      name: "x",
      endpoint: "https://mcp.example.test",
      headers: {},
      secret: "new-token",
    });
    expect(result).toEqual({
      action: "store",
      material: { secret: "new-token", oauth: { tokens: { access_token: "t" } } },
    });
  });

  it("persists env/headers even without any static secret (no silent drop)", () => {
    const result = buildMcpUpdateMaterial(
      {},
      {
        transport: "stdio",
        slug: "x",
        name: "x",
        command: "/bin/mcp",
        env: { API_KEY: "k" },
      },
    );
    expect(result).toEqual({ action: "store", material: { env: { API_KEY: "k" } } });
  });

  it("keeps a stored value sent back blank, and drops a name no longer sent", () => {
    const stored = {
      env: { API_KEY: "stored-key", OLD: "old" },
      files: { CREDS: "stored-file" },
      headers: { Authorization: "stored-header" },
    };
    expect(
      buildMcpUpdateMaterial(stored, {
        transport: "stdio",
        slug: "x",
        name: "x",
        command: "/bin/mcp",
        env: { API_KEY: "", REGION: "eu" },
        files: { CREDS: "" },
      }),
    ).toEqual({
      action: "store",
      material: {
        env: { API_KEY: "stored-key", REGION: "eu" },
        files: { CREDS: "stored-file" },
        headers: { Authorization: "stored-header" },
      },
    });
    expect(
      buildMcpUpdateMaterial(stored, {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://mcp.example.test",
        headers: { Authorization: "", "X-Team": "t" },
      }),
    ).toMatchObject({
      action: "store",
      material: { headers: { Authorization: "stored-header", "X-Team": "t" } },
    });
  });

  it("never carries a stored header over to a new endpoint", () => {
    const update = buildMcpUpdateMaterial(
      { headers: { Authorization: "stored-header" } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://other.example.test",
        headers: { Authorization: "" },
      },
      { clearOAuth: true, endpointChanged: true },
    );
    expect(JSON.stringify(update)).not.toContain("stored-header");
  });

  it("drops the old transport's credentials when a server switches transport", () => {
    expect(
      buildMcpUpdateMaterial(
        { headers: { "X-Api-Key": "stored-header" } },
        { transport: "stdio", slug: "x", name: "x", command: "npx", env: {} },
        { clearOAuth: true, endpointChanged: true, commandChanged: true },
      ),
    ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
    expect(
      buildMcpUpdateMaterial(
        { env: { TOKEN: "stored-env" } },
        {
          transport: "streamable_http",
          slug: "x",
          name: "x",
          endpoint: "https://mcp.example.test",
          headers: {},
        },
        { clearOAuth: true, endpointChanged: true, commandChanged: true },
      ),
    ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
  });

  it("drops the stored token and blank headers at a new endpoint, keeping what is typed", () => {
    const existing = { secret: "stored-token", headers: { "X-Api-Key": "stored-header" } };
    const moved = {
      transport: "streamable_http",
      slug: "x",
      name: "x",
      endpoint: "https://other.example.test",
      headers: { "X-Api-Key": "" },
    };
    const options = { clearOAuth: true, endpointChanged: true };
    expect(buildMcpUpdateMaterial(existing, moved, options)).toEqual({
      action: "store",
      material: { oauthGeneration: 1 },
    });
    expect(
      buildMcpUpdateMaterial(
        existing,
        { ...moved, secret: "new-token", headers: { "X-Api-Key": "new-header" } },
        options,
      ),
    ).toEqual({
      action: "store",
      material: { oauthGeneration: 1, secret: "new-token", headers: { "X-Api-Key": "new-header" } },
    });
  });

  it("clearing removes static credentials but keeps OAuth state", () => {
    const existing = { secret: "token", env: { A: "b" }, oauth: { tokens: { access_token: "t" } } };
    const result = buildMcpUpdateMaterial(existing, {
      transport: "streamable_http",
      slug: "x",
      name: "x",
      endpoint: "https://mcp.example.test",
      headers: {},
      clearCredential: true,
    });
    expect(result).toEqual({
      action: "store",
      material: { oauth: { tokens: { access_token: "t" } } },
    });
  });

  it("clearing with no OAuth state yields an empty blob so the caller can delete the secret row", () => {
    const result = buildMcpUpdateMaterial(
      { secret: "token" },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://mcp.example.test",
        headers: {},
        clearCredential: true,
      },
    );
    expect(result).toEqual({ action: "store", material: {} });
  });

  it("clears static and OAuth credentials when the endpoint changes", () => {
    const result = buildMcpUpdateMaterial(
      { secret: "token", oauth: { tokens: { access_token: "endpoint-token" } } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://new-mcp.example.test",
        headers: {},
      },
      { endpointChanged: true },
    );
    expect(result).toEqual({
      action: "store",
      material: { oauthGeneration: 1 },
    });
  });

  it("retains a generation marker after discarding an OAuth-only grant on endpoint change", () => {
    const result = buildMcpUpdateMaterial(
      { oauth: { tokens: { access_token: "endpoint-token" } } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://new-mcp.example.test",
        headers: {},
      },
      { endpointChanged: true },
    );
    expect(result).toEqual({ action: "store", material: { oauthGeneration: 1 } });
  });

  it("clears OAuth state alone while preserving static credentials", () => {
    const result = buildMcpUpdateMaterial(
      { secret: "token", oauth: { tokens: { access_token: "endpoint-token" } } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://new-mcp.example.test",
        headers: {},
      },
      { clearOAuth: true },
    );
    expect(result).toEqual({
      action: "store",
      material: { oauthGeneration: 1, secret: "token" },
    });
  });

  it("leaves only the grant fence when an OAuth-only endpoint changes", () => {
    const result = buildMcpUpdateMaterial(
      { oauth: { tokens: { access_token: "endpoint-token" } } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://new-mcp.example.test",
        headers: {},
      },
      { clearOAuth: true },
    );
    expect(result).toEqual({ action: "store", material: { oauthGeneration: 1 } });
  });

  describe("pre-registered OAuth client", () => {
    const remote = {
      transport: "streamable_http" as const,
      slug: "x",
      name: "x",
      endpoint: "https://mcp.example.test",
      headers: {},
    };
    const connected = {
      oauthClient: { client_id: "client-a", client_secret: "secret-a" },
      oauth: { tokens: { access_token: "t" } },
    };
    it("stores extra authorization parameters and treats a change as a new client", () => {
      const stored = {
        oauthClient: { client_id: "client-a", authorization_params: "access_type=offline" },
        oauth: { tokens: { access_token: "t" } },
      };
      expect(
        buildMcpUpdateMaterial(stored, {
          ...remote,
          oauthClient: { clientId: "client-a", authorizationParams: "access_type=offline" },
        }),
      ).toEqual({ action: "store", material: { ...stored } });
      expect(
        buildMcpUpdateMaterial(stored, {
          ...remote,
          oauthClient: {
            clientId: "client-a",
            authorizationParams: "access_type=offline&prompt=consent",
          },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: {
            client_id: "client-a",
            authorization_params: "access_type=offline&prompt=consent",
          },
        },
      });
    });
    it("stores a client supplied on update", () => {
      expect(
        buildMcpUpdateMaterial(
          {},
          { ...remote, oauthClient: { clientId: "client-a", clientSecret: "secret-a" } },
        ),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: { client_id: "client-a", client_secret: "secret-a" },
        },
      });
    });
    it("keeps the client and its grant when the update leaves the client out", () => {
      expect(buildMcpUpdateMaterial(connected, remote)).toEqual({
        action: "store",
        material: { ...connected },
      });
    });
    it("keeps the stored secret and grant when the same client ID is resent without one", () => {
      expect(
        buildMcpUpdateMaterial(connected, { ...remote, oauthClient: { clientId: "client-a" } }),
      ).toEqual({ action: "store", material: { ...connected } });
    });
    it("drops the grant when the client changes, since its tokens belong to the old client", () => {
      expect(
        buildMcpUpdateMaterial(connected, {
          ...remote,
          oauthClient: { clientId: "client-b", clientSecret: "secret-b" },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: { client_id: "client-b", client_secret: "secret-b" },
        },
      });
    });
    it("does not carry the old secret over to a different client ID", () => {
      expect(
        buildMcpUpdateMaterial(connected, { ...remote, oauthClient: { clientId: "client-b" } }),
      ).toEqual({
        action: "store",
        material: { oauthGeneration: 1, oauthClient: { client_id: "client-b" } },
      });
    });
    it("keeps the client's authorization server binding until the client changes", () => {
      const bound = {
        oauthClient: {
          client_id: "client-a",
          client_secret: "secret-a",
          authorization_server: "https://auth.example.test/",
        },
      };
      expect(
        buildMcpUpdateMaterial(bound, { ...remote, oauthClient: { clientId: "client-a" } }),
      ).toEqual({ action: "store", material: { ...bound } });
      expect(
        buildMcpUpdateMaterial(bound, {
          ...remote,
          oauthClient: { clientId: "client-a", clientSecret: "rotated" },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: {
            client_id: "client-a",
            client_secret: "rotated",
            authorization_server: "https://auth.example.test/",
          },
        },
      });
    });
    it("removes the client and its grant when the update clears it", () => {
      expect(buildMcpUpdateMaterial(connected, { ...remote, oauthClient: null })).toEqual({
        action: "store",
        material: { oauthGeneration: 1 },
      });
    });
    it("stores a new client's scope and leaves it out when empty", () => {
      expect(
        buildMcpUpdateMaterial(
          {},
          { ...remote, oauthClient: { clientId: "client-a", scope: "mail.read mail.send" } },
        ),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: { client_id: "client-a", scope: "mail.read mail.send" },
        },
      });
      expect(
        buildMcpUpdateMaterial({}, { ...remote, oauthClient: { clientId: "client-a", scope: "" } }),
      ).toEqual({
        action: "store",
        material: { oauthGeneration: 1, oauthClient: { client_id: "client-a" } },
      });
    });
    it("keeps the client and its grant when the same client is resent without a scope", () => {
      const scoped = {
        oauthClient: { client_id: "client-a", client_secret: "secret-a", scope: "mail.read" },
        oauth: { tokens: { access_token: "t" } },
      };
      expect(
        buildMcpUpdateMaterial(scoped, { ...remote, oauthClient: { clientId: "client-a" } }),
      ).toEqual({ action: "store", material: { ...scoped } });
    });
    it("clears the stored scope and its grant when the same client is resent with an empty one", () => {
      const scoped = {
        oauthClient: { client_id: "client-a", client_secret: "secret-a", scope: "mail.read" },
        oauth: { tokens: { access_token: "t" } },
      };
      expect(
        buildMcpUpdateMaterial(scoped, {
          ...remote,
          oauthClient: { clientId: "client-a", scope: "" },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: { client_id: "client-a", client_secret: "secret-a" },
        },
      });
    });
    it("starts a client typed again at a new endpoint afresh, even a bound one", () => {
      expect(
        buildMcpUpdateMaterial(
          {
            oauthClient: {
              client_id: "client-a",
              client_secret: "secret-a",
              authorization_server: "https://auth.example.test/",
            },
          },
          {
            ...remote,
            endpoint: "https://other.example.test",
            oauthClient: { clientId: "client-a", clientSecret: "secret-b" },
          },
          { clearOAuth: true, endpointChanged: true },
        ),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: { client_id: "client-a", client_secret: "secret-b" },
        },
      });
    });
    it("uses only what is supplied when an unbound client is resent at a new endpoint", () => {
      expect(
        buildMcpUpdateMaterial(
          { oauthClient: { client_id: "client-a", client_secret: "secret-a", scope: "read" } },
          {
            ...remote,
            endpoint: "https://other.example.test",
            oauthClient: { clientId: "client-a" },
          },
          { clearOAuth: true, endpointChanged: true },
        ),
      ).toEqual({
        action: "store",
        material: { oauthGeneration: 1, oauthClient: { client_id: "client-a" } },
      });
    });
    it("drops a stored client when the endpoint changes, including one already bound", () => {
      expect(
        buildMcpUpdateMaterial(
          { oauthClient: { client_id: "client-a", client_secret: "secret-a" } },
          { ...remote, endpoint: "https://other.example.test" },
          { clearOAuth: true, endpointChanged: true },
        ),
      ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
      const bound = {
        oauthClient: {
          client_id: "client-a",
          authorization_server: "https://auth.example.test/",
        },
      };
      expect(
        buildMcpUpdateMaterial(
          bound,
          { ...remote, endpoint: "https://other.example.test" },
          { clearOAuth: true, endpointChanged: true },
        ),
      ).toEqual({ action: "store", material: { oauthGeneration: 1 } });
    });
    it("keeps the scope and parameters when the same client is resent with a new secret", () => {
      const scoped = {
        oauthClient: {
          client_id: "client-a",
          client_secret: "secret-a",
          scope: "mail.read",
          authorization_params: "access_type=offline",
        },
      };
      expect(
        buildMcpUpdateMaterial(scoped, {
          ...remote,
          oauthClient: { clientId: "client-a", clientSecret: "rotated" },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: {
            client_id: "client-a",
            client_secret: "rotated",
            scope: "mail.read",
            authorization_params: "access_type=offline",
          },
        },
      });
      expect(
        buildMcpUpdateMaterial(scoped, { ...remote, oauthClient: { clientId: "client-b" } }),
      ).toEqual({
        action: "store",
        material: { oauthGeneration: 1, oauthClient: { client_id: "client-b" } },
      });
    });
    it("drops the grant when the scope changes, since its tokens carry the old scope", () => {
      const scoped = {
        oauthClient: { client_id: "client-a", client_secret: "secret-a", scope: "mail.read" },
        oauth: { tokens: { access_token: "t" } },
      };
      expect(
        buildMcpUpdateMaterial(scoped, {
          ...remote,
          oauthClient: { clientId: "client-a", scope: "mail.read mail.send" },
        }),
      ).toEqual({
        action: "store",
        material: {
          oauthGeneration: 1,
          oauthClient: {
            client_id: "client-a",
            client_secret: "secret-a",
            scope: "mail.read mail.send",
          },
        },
      });
    });
    describe("stdio authorization server", () => {
      const stdio = {
        transport: "stdio" as const,
        slug: "x",
        name: "x",
        command: "/bin/mcp",
        env: { TOKEN: "{{oauth.access_token}}" },
      };
      const bound = {
        oauthClient: {
          client_id: "client-a",
          client_secret: "secret-a",
          authorization_server: "https://accounts.example.test/",
          scope: "mail.read",
        },
        oauth: { tokens: { access_token: "t" } },
      };
      const sameClient = {
        clientId: "client-a",
        scope: "mail.read",
        authorizationServer: "https://accounts.example.test",
      };
      it("stores the normalized authorization server", () => {
        expect(buildMcpUpdateMaterial({}, { ...stdio, oauthClient: sameClient })).toEqual({
          action: "store",
          material: {
            oauthGeneration: 1,
            env: stdio.env,
            oauthClient: {
              client_id: "client-a",
              scope: "mail.read",
              authorization_server: "https://accounts.example.test/",
            },
          },
        });
      });
      it("keeps the grant when the same client is resent unchanged", () => {
        expect(buildMcpUpdateMaterial(bound, { ...stdio, oauthClient: sameClient })).toEqual({
          action: "store",
          material: { ...bound, env: stdio.env },
        });
      });
      it("drops the grant and the client secret when the authorization server changes", () => {
        expect(
          buildMcpUpdateMaterial(bound, {
            ...stdio,
            oauthClient: { ...sameClient, authorizationServer: "https://login.example.test" },
          }),
        ).toEqual({
          action: "store",
          material: {
            oauthGeneration: 1,
            env: stdio.env,
            oauthClient: {
              client_id: "client-a",
              scope: "mail.read",
              authorization_server: "https://login.example.test/",
            },
          },
        });
      });
    });
    it("keeps a remote client's first-use binding when the same client is resent", () => {
      const bound = {
        oauthClient: {
          client_id: "client-a",
          scope: "mail.read",
          authorization_server: "https://auth.example.test/",
        },
        oauth: { tokens: { access_token: "t" } },
      };
      expect(
        buildMcpUpdateMaterial(bound, {
          ...remote,
          oauthClient: { clientId: "client-a", scope: "mail.read" },
        }),
      ).toEqual({ action: "store", material: { ...bound } });
    });
    it("keeps the client when only the static credential is cleared", () => {
      expect(
        buildMcpUpdateMaterial(
          { ...connected, secret: "token" },
          { ...remote, clearCredential: true },
        ),
      ).toEqual({ action: "store", material: connected });
    });
  });

  it("replaces headers on update and leaves env untouched when the transport cannot express it", () => {
    const result = buildMcpUpdateMaterial(
      { secret: "s", env: { OLD: "x" }, headers: { Authorization: "a" } },
      {
        transport: "streamable_http",
        slug: "x",
        name: "x",
        endpoint: "https://mcp.example.test",
        headers: { Authorization: "b" },
      },
    );
    expect(result).toEqual({
      action: "store",
      material: { secret: "s", env: { OLD: "x" }, headers: { Authorization: "b" } },
    });
  });

  describe("stdio credential files", () => {
    const stdio = {
      transport: "stdio" as const,
      slug: "x",
      name: "x",
      command: "npx",
      args: [],
      env: {},
    };
    const template = '{"refresh_token":"{{oauth.refresh_token}}"}';
    it("stores supplied files with the rest of the material", () => {
      expect(
        buildMcpUpdateMaterial({}, { ...stdio, files: { CREDENTIALS_PATH: template } }),
      ).toEqual({ action: "store", material: { files: { CREDENTIALS_PATH: template } } });
    });
    it("replaces the stored files with the supplied set", () => {
      const result = buildMcpUpdateMaterial(
        { files: { OLD_PATH: "old", CREDENTIALS_PATH: "old" } },
        { ...stdio, files: { CREDENTIALS_PATH: template } },
      );
      expect(result).toEqual({
        action: "store",
        material: { files: { CREDENTIALS_PATH: template } },
      });
    });
    it("keeps the stored files when the update omits them", () => {
      const result = buildMcpUpdateMaterial(
        { files: { CREDENTIALS_PATH: template } },
        { ...stdio, env: { A: "b" } },
      );
      expect(result).toEqual({
        action: "store",
        material: { env: { A: "b" }, files: { CREDENTIALS_PATH: template } },
      });
    });
    it("removes the files when an empty set is supplied", () => {
      expect(
        buildMcpUpdateMaterial(
          { secret: "s", files: { CREDENTIALS_PATH: template } },
          { ...stdio, files: {} },
        ),
      ).toEqual({ action: "store", material: { secret: "s" } });
    });
    it("drops the files when the static credential is cleared", () => {
      const oauthClient = { client_id: "client-a" };
      expect(
        buildMcpUpdateMaterial(
          { oauthClient, files: { CREDENTIALS_PATH: template } },
          { ...stdio, files: { CREDENTIALS_PATH: template }, clearCredential: true },
        ),
      ).toEqual({ action: "store", material: { oauthClient } });
      expect(
        buildMcpUpdateMaterial(
          { files: { CREDENTIALS_PATH: template } },
          { ...stdio, clearCredential: true },
        ),
      ).toEqual({ action: "store", material: {} });
    });
    it("drops the files and arguments when the server is no longer stdio", () => {
      expect(
        buildMcpUpdateMaterial(
          { secret: "s", args: ["--api-key", "fake-key"], files: { CREDENTIALS_PATH: template } },
          {
            transport: "streamable_http",
            slug: "x",
            name: "x",
            endpoint: "https://mcp.example.test",
            headers: {},
          },
        ),
      ).toEqual({ action: "store", material: { secret: "s" } });
    });
  });

  describe("stdio arguments", () => {
    const stdio = { transport: "stdio", slug: "x", name: "x", command: "npx" } as const;
    it("stores new arguments in the material", () => {
      expect(buildMcpUpdateMaterial({}, { ...stdio, args: ["--api-key", "fake-key"] })).toEqual({
        action: "store",
        material: { args: ["--api-key", "fake-key"] },
      });
    });
    it("keeps the stored arguments when none are sent back", () => {
      expect(buildMcpUpdateMaterial({ args: ["--api-key", "fake-key"] }, { ...stdio })).toEqual({
        action: "store",
        material: { args: ["--api-key", "fake-key"] },
      });
    });
    it("does not hand stored arguments to a different command", () => {
      expect(
        buildMcpUpdateMaterial(
          { args: ["--api-key", "fake-key"] },
          { ...stdio, command: "uvx", args: [] },
          { commandChanged: true },
        ),
      ).toEqual({ action: "store", material: {} });
    });
    it("keeps the arguments when credentials are cleared", () => {
      expect(
        buildMcpUpdateMaterial(
          { args: ["serve"], env: { API_KEY: "k" } },
          { ...stdio, clearCredential: true },
        ),
      ).toEqual({ action: "store", material: { args: ["serve"] } });
    });
  });
});

describe("MCP credential destinations", () => {
  const remote = {
    transport: "streamable_http" as const,
    slug: "x",
    name: "x",
    enabled: true,
    description: "",
    endpoint: "https://same.example.test/mcp",
    headers: {},
  };
  it("preserves credentials only for the same remote transport and exact endpoint", () => {
    expect(mcpCredentialDestinationChanged(remote, remote)).toBe(false);
    expect(
      mcpCredentialDestinationChanged(remote, {
        ...remote,
        endpoint: "https://other.example.test/mcp",
      }),
    ).toBe(true);
    expect(
      mcpCredentialDestinationChanged(remote, {
        ...remote,
        endpoint: "https://same.example.test/other",
      }),
    ).toBe(true);
    expect(mcpCredentialDestinationChanged(remote, { ...remote, transport: "sse" })).toBe(true);
  });
  it("treats a changed stdio command or argument as a new credential destination", () => {
    const stdio = {
      transport: "stdio" as const,
      slug: "x",
      name: "x",
      enabled: true,
      description: "",
      command: "node",
      args: ["trusted-server.js"],
      env: {},
    };
    expect(mcpCredentialDestinationChanged(stdio, stdio)).toBe(false);
    expect(mcpCredentialDestinationChanged(stdio, { ...stdio, command: "other" })).toBe(true);
    expect(
      mcpCredentialDestinationChanged(stdio, { ...stdio, args: ["different-server.js"] }),
    ).toBe(true);
    expect(mcpCredentialDestinationChanged(remote, stdio)).toBe(true);
  });
});
