import { createModels, normalizeContext } from "@earendil-works/pi-ai";
import { ModelConnectInputSchema, OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  buildModelConnectPlaintext,
  storedOpenAiCompatibleProbeAuth,
} from "./models/model-connect.js";
import { parseModelSecret } from "./models/model-secret.js";
import {
  createOpenAiCompatibleFetch,
  probeOpenAiCompatibleModels,
  registerOpenAiCompatibleRuntime,
} from "./runtime/pi/models/pi-openai-compatible-provider.js";

// These fixtures use a loopback model server, which requires an owner connection.
const connectAsOwner = (
  input: Parameters<typeof buildModelConnectPlaintext>[0],
  previous?: string,
) => buildModelConnectPlaintext(input, previous, { allowPrivateEndpoint: true });

describe("per-connection wire protocol", () => {
  const input = {
    provider: OPENAI_COMPATIBLE_PROVIDER_ID,
    baseUrl: "http://127.0.0.1:8000/v1",
    modelId: "fixture-model",
  };
  it("round-trips Responses, preserves it on same-endpoint edits, and resets at a new endpoint", () => {
    const saved = connectAsOwner({ ...input, apiProtocol: "responses" });
    expect(parseModelSecret(saved)).toMatchObject({ apiProtocol: "responses" });
    expect(parseModelSecret(connectAsOwner(input, saved))).toMatchObject({
      apiProtocol: "responses",
    });
    expect(
      parseModelSecret(connectAsOwner({ ...input, baseUrl: "http://127.0.0.1:8001/v1" }, saved)),
    ).not.toHaveProperty("apiProtocol");
    expect(
      parseModelSecret(connectAsOwner({ ...input, apiProtocol: "chat-completions" }, saved)),
    ).toMatchObject({ apiProtocol: "chat-completions" });
  });
  it("rejects unsupported protocols at connection input and stored-secret boundaries", () => {
    expect(ModelConnectInputSchema.safeParse({ ...input, apiProtocol: "unknown" }).success).toBe(
      false,
    );
    expect(() =>
      parseModelSecret(
        JSON.stringify({
          kind: "openai_compatible",
          baseUrl: input.baseUrl,
          apiProtocol: "unknown",
        }),
      ),
    ).toThrow();
  });
  it.each(["stream", "streamSimple"] as const)(
    "sends Responses through %s with the existing fetch guard",
    async (method) => {
      const models = registerOpenAiCompatibleRuntime(createModels(), {
        allowPrivate: true,
        ...input,
        apiProtocol: "responses",
        headers: { "x-session": "fake-session" },
      });
      const provider = models.getProvider(OPENAI_COMPATIBLE_PROVIDER_ID)!;
      const model = models.getModel(OPENAI_COMPATIBLE_PROVIDER_ID, input.modelId)!;
      expect(model.api).toBe("openai-responses");
      let requestUrl = "";
      let body: Record<string, unknown> = {};
      const result = await provider[method](model, normalizeContext({ messages: [] }), {
        apiKey: "fake-api-key",
        fetch: async (url, init) => {
          requestUrl = String(url);
          body = JSON.parse(String(init?.body));
          expect(init?.redirect).toBe("error");
          expect(new Headers(init?.headers).get("x-session")).toBe("fake-session");
          const events = [
            {
              type: "response.created",
              response: { id: "resp_fixture", model: "fixture-model", status: "in_progress" },
            },
            {
              type: "response.completed",
              response: {
                id: "resp_fixture",
                status: "completed",
                output: [],
                usage: { input_tokens: 1, output_tokens: 0, total_tokens: 1 },
              },
            },
          ];
          return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
            headers: { "content-type": "text/event-stream" },
          });
        },
      }).result();
      expect(requestUrl).toBe(`${input.baseUrl}/responses`);
      expect(body).toHaveProperty("input");
      expect(body).not.toHaveProperty("messages");
      expect(result.stopReason, JSON.stringify(result)).not.toBe("error");
    },
  );

  it("stores and round-trips Anthropic Messages as a connection protocol", () => {
    const saved = connectAsOwner({ ...input, apiProtocol: "anthropic-messages" });
    expect(parseModelSecret(saved)).toMatchObject({ apiProtocol: "anthropic-messages" });
    expect(parseModelSecret(connectAsOwner(input, saved))).toMatchObject({
      apiProtocol: "anthropic-messages",
    });
    expect(ModelConnectInputSchema.safeParse(input).success).toBe(true);
  });
});

/** Minimal Anthropic Messages SSE, as `event:`/`data:` pairs. */
const anthropicSse = (events: ReadonlyArray<readonly [string, unknown]>) =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const ANTHROPIC_TEXT_EVENTS: ReadonlyArray<readonly [string, unknown]> = [
  [
    "message_start",
    {
      type: "message_start",
      message: { id: "msg_fixture", model: "fixture-model", usage: { input_tokens: 3 } },
    },
  ],
  [
    "content_block_start",
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ],
  [
    "content_block_delta",
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bonjour" } },
  ],
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  [
    "message_delta",
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
  ],
  ["message_stop", { type: "message_stop" }],
];

const anthropicTextResponse = () =>
  new Response(anthropicSse(ANTHROPIC_TEXT_EVENTS), {
    headers: { "content-type": "text/event-stream" },
  });

describe("anthropic-messages wire protocol", () => {
  const input = {
    provider: OPENAI_COMPATIBLE_PROVIDER_ID,
    baseUrl: "http://127.0.0.1:8000/v1",
    modelId: "fixture-model",
  };

  function registerAnthropic() {
    const models = registerOpenAiCompatibleRuntime(createModels(), {
      allowPrivate: true,
      ...input,
      apiProtocol: "anthropic-messages",
    });
    const provider = models.getProvider(OPENAI_COMPATIBLE_PROVIDER_ID)!;
    const model = models.getModel(OPENAI_COMPATIBLE_PROVIDER_ID, input.modelId)!;
    return { provider, model };
  }

  it("registers the model on the Anthropic API at the endpoint root", () => {
    const { model } = registerAnthropic();
    expect(model.api).toBe("anthropic-messages");
    // The endpoint the SDK appends /v1/messages to must not carry /v1 itself.
    expect(model.baseUrl).toBe("http://127.0.0.1:8000");
    expect(model.thinkingLevelMap).toBeUndefined();
  });

  it.each(["stream", "streamSimple"] as const)(
    "streams text from /v1/messages with Anthropic auth headers through %s",
    async (method) => {
      const { provider, model } = registerAnthropic();
      let requestUrl = "";
      let headers: Headers | undefined;
      let body: Record<string, unknown> = {};
      const result = await provider[method](
        model,
        normalizeContext({
          messages: [{ role: "user" as const, content: "Salut", timestamp: 1 }],
        }),
        {
          apiKey: "fake-api-key",
          fetch: async (url, init) => {
            requestUrl = String(url);
            headers = new Headers(init?.headers);
            body = JSON.parse(String(init?.body));
            expect(init?.redirect).toBe("error");
            return anthropicTextResponse();
          },
        },
      ).result();
      expect(requestUrl).toBe("http://127.0.0.1:8000/v1/messages?beta=true");
      expect(headers?.get("x-api-key")).toBe("fake-api-key");
      expect(headers?.get("anthropic-version")).toBe("2023-06-01");
      expect(body).toMatchObject({ model: input.modelId, stream: true });
      expect(body.messages).toEqual([
        expect.objectContaining({
          role: "user",
          content: [expect.objectContaining({ type: "text", text: "Salut" })],
        }),
      ]);
      expect(result.stopReason, JSON.stringify(result)).toBe("stop");
      expect(JSON.stringify(result.content)).toContain("Bonjour");
    },
  );

  it("carries custom headers on the guarded request", async () => {
    const models = registerOpenAiCompatibleRuntime(createModels(), {
      allowPrivate: true,
      ...input,
      apiProtocol: "anthropic-messages",
      headers: { "x-session": "fake-session" },
    });
    const provider = models.getProvider(OPENAI_COMPATIBLE_PROVIDER_ID)!;
    const model = models.getModel(OPENAI_COMPATIBLE_PROVIDER_ID, input.modelId)!;
    let received: string | null = null;
    await provider
      .streamSimple(model, normalizeContext({ messages: [] }), {
        apiKey: "fake-api-key",
        fetch: async (_url, init) => {
          received = new Headers(init?.headers).get("x-session");
          return anthropicTextResponse();
        },
      })
      .result();
    expect(received).toBe("fake-session");
  });
});

it("rejects connection protocols for built-in providers", () => {
  expect(
    ModelConnectInputSchema.safeParse({
      provider: "openai",
      apiKey: "fake-key",
      apiProtocol: "responses",
    }).success,
  ).toBe(false);
});
it("inherits a protocol for a saved probe only at its own endpoint", () => {
  const baseUrl = "http://127.0.0.1:8000/v1";
  const saved = connectAsOwner({
    provider: "openai-compatible",
    baseUrl,
    modelId: "fixture",
    apiProtocol: "anthropic-messages",
  });
  expect(storedOpenAiCompatibleProbeAuth(baseUrl, saved)).toMatchObject({
    apiProtocol: "anthropic-messages",
  });
  expect(storedOpenAiCompatibleProbeAuth("http://127.0.0.1:8001/v1", saved)).toEqual({});
});
it("probes Messages with the required version and key headers", async () => {
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("fake-key");
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    expect(headers.get("authorization")).toBeNull();
    return Response.json({ data: [{ id: "fixture" }] });
  });
  expect(
    await probeOpenAiCompatibleModels(
      {
        baseUrl: "http://127.0.0.1:8000/v1",
        apiKey: "fake-key",
        apiProtocol: "anthropic-messages",
      },
      transport,
      undefined,
      { allowPrivate: true },
    ),
  ).toEqual(["fixture"]);
});
it.each([
  new Headers({ "x-api-key": "fake-key" }),
  [["X-Api-Key", "fake-key"]],
  { "x-api-key": "fake-key" },
])("rejects insecure public Messages credentials before transport", async (headers) => {
  const transport = vi.fn();
  const safe = createOpenAiCompatibleFetch(transport);
  await expect(
    safe("http://public.example.test/v1/messages", { headers: headers as HeadersInit }),
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});
