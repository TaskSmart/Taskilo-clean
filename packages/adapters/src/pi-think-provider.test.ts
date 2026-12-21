import { createModels, normalizeContext } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localProvider } from "./runtime/pi/models/pi-local-provider.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  registerOpenAiCompatibleRuntime,
} from "./runtime/pi/models/pi-openai-compatible-provider.js";

afterEach(() => vi.unstubAllEnvs());
describe.each(["local", "compatible"] as const)("%s inline thought transport", (kind) => {
  it.each(["stream", "streamSimple"] as const)(
    "splits reasoning through %s and preserves endpoint headers",
    async (method) => {
      vi.stubEnv("RAKAZO_LOCAL_MODELS", "fixture-model");
      const models = createModels();
      if (kind === "local") models.setProvider(localProvider()!);
      else
        registerOpenAiCompatibleRuntime(models, {
          modelId: "fixture-model",
          baseUrl: "https://models.example.test/v1",
          headers: { "x-test-connection": "fake-header" },
        });
      const id = kind === "local" ? "local" : OPENAI_COMPATIBLE_PROVIDER_ID;
      const provider = models.getProvider(id)!;
      const model = models.getModel(id, "fixture-model")!;
      const chunk = (content: string, finish_reason: string | null = null) =>
        `data: ${JSON.stringify({ id: "fixture", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason }] })}\n\n`;
      const stream = provider[method](model, normalizeContext({ messages: [] }), {
        apiKey: "fake-key",
        fetch: async (_url, init) => {
          if (kind === "compatible")
            expect(new Headers(init?.headers).get("x-test-connection")).toBe("fake-header");
          return new Response(
            chunk("<think>Reason") +
              chunk("ing</th") +
              chunk("ink>\n\nRea") +
              chunk("dy", "stop") +
              "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          );
        },
      });
      const text: string[] = [];
      for await (const event of stream) if (event.type === "text_delta") text.push(event.delta);
      expect(text.join("")).toBe("Ready");
      expect((await stream.result()).content).toEqual([
        { type: "thinking", thinking: "Reasoning" },
        expect.objectContaining({ type: "text", text: "Ready" }),
      ]);
    },
  );
});
