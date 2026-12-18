import { normalizeContext } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildModelConnectPlaintext,
  modelCredentialDto,
  storedOpenAiCompatibleProbeAuth,
} from "./models/model-connect.js";
import {
  parseModelSecret,
  secretValuesToRedact,
  serializeModelSecret,
} from "./models/model-secret.js";
import {
  createOpenAiCompatibleFetch,
  probeOpenAiCompatibleModels,
} from "./runtime/pi/models/pi-openai-compatible-provider.js";
import { modelsForRequest } from "./runtime/pi/pi-runtime-models.js";

afterEach(() => vi.unstubAllEnvs());

// These fixtures use a loopback model server, which requires an owner connection.
const connectAsOwner = (
  input: Parameters<typeof buildModelConnectPlaintext>[0],
  previous?: string,
) => buildModelConnectPlaintext(input, previous, { allowPrivateEndpoint: true });

const connection = {
  provider: "openai-compatible",
  baseUrl: "http://127.0.0.1:8000/v1",
  modelId: "fixture",
};
const headers = { "x-subscription": "fake-subscription-secret", "x-route": "fast" };
const previous = () => connectAsOwner({ ...connection, apiKey: "fake-key", headers });

describe("protected custom model headers", () => {
  it("round-trips headers through the secret payload and exposes only names", () => {
    const plaintext = previous();
    const secret = parseModelSecret(plaintext);
    expect(secret).toMatchObject({ kind: "openai_compatible", headers });
    expect(parseModelSecret(serializeModelSecret(secret))).toEqual(secret);
    const dto = modelCredentialDto(
      { id: "credential", provider: connection.provider, label: "Fixture", isDefault: true },
      plaintext,
    );
    expect(dto.headerNames).toEqual(Object.keys(headers));
    expect(JSON.stringify(dto)).not.toContain(headers["x-subscription"]);
    expect(dto).not.toHaveProperty("headers");
  });
  it("preserves, replaces and clears edits only for the same normalized endpoint", () => {
    const saved = previous();
    expect(
      parseModelSecret(connectAsOwner({ ...connection, baseUrl: `${connection.baseUrl}/` }, saved)),
    ).toMatchObject({ headers, apiKey: "fake-key" });
    expect(parseModelSecret(connectAsOwner({ ...connection, headers: {} }, saved))).toMatchObject({
      headers: {},
      apiKey: "fake-key",
    });
    expect(
      parseModelSecret(connectAsOwner({ ...connection, headers: { "x-route": "slow" } }, saved)),
    ).toMatchObject({ headers: { "x-route": "slow" } });
    const changed = parseModelSecret(
      connectAsOwner({ ...connection, baseUrl: "http://127.0.0.1:8001/v1" }, saved),
    );
    expect(changed).not.toHaveProperty("headers");
    expect(changed).not.toHaveProperty("apiKey");
  });
  it("reuses probe credentials only for their endpoint", () => {
    expect(storedOpenAiCompatibleProbeAuth(`${connection.baseUrl}/`, previous())).toEqual({
      apiKey: "fake-key",
      headers,
    });
    expect(storedOpenAiCompatibleProbeAuth("http://127.0.0.1:8001/v1", previous())).toEqual({});
    expect(storedOpenAiCompatibleProbeAuth(connection.baseUrl, "fake-other-key")).toEqual({});
    expect(storedOpenAiCompatibleProbeAuth(connection.baseUrl, "{bad json")).toEqual({});
  });
  it("treats custom headers as credentials even without an API key", async () => {
    vi.stubEnv("RAKAZO_OPENAI_COMPAT_ALLOW_PUBLIC", "1");
    expect(() =>
      connectAsOwner({
        ...connection,
        baseUrl: "http://models.example.test/v1",
        headers,
      }),
    ).toThrow(/HTTPS/);
    const transport = vi.fn();
    await expect(
      createOpenAiCompatibleFetch(transport, undefined, { allowPublic: true, headers })(
        "http://models.example.test/v1/models",
      ),
    ).rejects.toThrow(/HTTPS/);
    expect(transport).not.toHaveBeenCalled();
  });
  it("redacts secret-sized headers and unwrapped bearer values", () => {
    const secret = parseModelSecret(
      connectAsOwner({
        ...connection,
        apiKey: "fake-key",
        headers: { ...headers, "x-auth": "Bearer fake-bearer-secret" },
      }),
    );
    const values = secretValuesToRedact(secret);
    expect(values).toEqual(
      expect.arrayContaining([
        "fake-key",
        headers["x-subscription"],
        "Bearer fake-bearer-secret",
        "fake-bearer-secret",
      ]),
    );
    expect(values).not.toContain("fast");
  });
  it("merges headers without losing Request authorization, method or body", async () => {
    const transport = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) => new Response("ok"),
    );
    const safe = createOpenAiCompatibleFetch(transport, undefined, { allowPrivate: true, headers });
    await safe(
      new Request(`${connection.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: "Bearer fake-key", "Content-Type": "application/json" },
        body: '{"model":"fixture"}',
      }),
    );
    const init = transport.mock.calls[0]?.[1] as RequestInit;
    const sent = new Headers(init.headers);
    expect(sent.get("Authorization")).toBe("Bearer fake-key");
    expect(sent.get("Content-Type")).toBe("application/json");
    expect(sent.get("x-subscription")).toBe(headers["x-subscription"]);
    expect(init.method).toBe("POST");
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe('{"model":"fixture"}');
    expect(init.redirect).toBe("error");
  });
  it("validates again before transport and never echoes rejected values", async () => {
    const transport = vi.fn();
    const safe = createOpenAiCompatibleFetch(transport, undefined, {
      allowPrivate: true,
      headers: { Authorization: "fake-secret-must-not-appear" },
    });
    await expect(safe(connection.baseUrl)).rejects.toThrow(/^Invalid custom headers$/);
    expect(transport).not.toHaveBeenCalled();
  });
  it("sends headers in model discovery without exposing server error bodies", async () => {
    const transport = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("x-subscription")).toBe(headers["x-subscription"]);
      return new Response(JSON.stringify({ data: [{ id: "fixture" }] }));
    });
    expect(
      await probeOpenAiCompatibleModels({ ...connection, headers }, transport, undefined, {
        allowPrivate: true,
      }),
    ).toEqual(["fixture"]);
    await expect(
      probeOpenAiCompatibleModels(
        { ...connection, headers },
        async () => new Response(headers["x-subscription"], { status: 401 }),
        undefined,
        { allowPrivate: true },
      ),
    ).rejects.toThrow(/^Model server returned 401\./);
  });
});

it("does not mutate a caller's reusable fetch options with credential headers", async () => {
  const transport = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) => new Response("ok"),
  );
  const init = { headers: { Accept: "application/json" } };
  await createOpenAiCompatibleFetch(transport, undefined, { allowPrivate: true, headers })(
    connection.baseUrl,
    init,
  );
  expect(init).toEqual({ headers: { Accept: "application/json" } });
});

it.each(["stream", "streamSimple"] as const)(
  "registers request-scoped headers in the runtime's %s provider",
  async (method) => {
    const models = modelsForRequest(
      {
        model: {
          provider: connection.provider,
          id: connection.modelId,
          baseUrl: connection.baseUrl,
          allowPrivateEndpoint: true,
          headers,
        },
      },
      connection.provider,
    );
    const provider = models.getProvider(connection.provider)!;
    const model = models.getModel(connection.provider, connection.modelId)!;
    let sent: Headers | undefined;
    await provider[method](
      model,
      normalizeContext({ messages: [{ role: "user", content: "test", timestamp: 1 }] }),
      {
        apiKey: "fake-key",
        fetch: async (_url, init) => {
          sent = new Headers(init?.headers);
          return new Response("data: [DONE]\n\n", {
            headers: { "content-type": "text/event-stream" },
          });
        },
      },
    ).result();
    expect(sent?.get("x-subscription")).toBe(headers["x-subscription"]);
  },
);
