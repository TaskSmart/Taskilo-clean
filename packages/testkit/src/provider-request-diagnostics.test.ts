import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { ModelAccountError } from "@rakazo/adapter-kit";
import { PiAgentRuntime } from "@rakazo/adapters";
import { rejectedRequestsOf } from "@rakazo/adapters/provider-request-shape";
import { describe, expect, it } from "vitest";
import { startModelEmulator } from "./model-emulator.js";

describe("rejected request diagnostics through real Pi and local HTTP", () => {
  it.each([
    // The emulator is an operator-configured endpoint. A 400 is an account error,
    // while an unexplained media type rejection needs shape diagnostics.
    { status: 400, message: "Unexpected request serialization shape", classified: true },
    { status: 415, message: "Unsupported request serialization", classified: false },
    {
      status: 400,
      message:
        "This example model requires Global regions. Select Global in privacy settings to use it.",
      classified: true,
    },
  ])(
    "keeps diagnostics private and preserves classification for $status",
    async ({ status, message, classified }) => {
      const secrets = [
        "PROMPT-private-fixture",
        "SYSTEM-private-fixture",
        "DESCRIPTION-private-fixture",
        "SCHEMA-private-fixture",
        "AUTH-private-fixture",
      ];
      const server = await startModelEmulator({
        apiKey: secrets[4],
        steps: [{ expect() {}, response: { type: "error", status, message } }],
      });
      try {
        const request: AgentRunRequest = {
          runId: "run-fixture",
          botId: "bot-fixture",
          threadId: "thread-fixture",
          model: server.model,
          prompt: secrets[0]!,
          instructions: secrets[1]!,
          history: [],
          tools: [
            {
              name: "fixture_tool",
              description: secrets[2]!,
              inputSchema: {
                type: "object",
                properties: { value: { type: "string", enum: [secrets[3]] } },
              },
            },
          ],
          executeTool: async () => ({ ok: true }),
        };
        let failure: unknown;
        try {
          for await (const _event of new PiAgentRuntime().run(request)) {
            /* drain */
          }
        } catch (error) {
          failure = error;
        }
        server.assertComplete();
        expect(failure).toBeInstanceOf(Error);
        if (classified) {
          expect(failure).toBeInstanceOf(ModelAccountError);
          expect(rejectedRequestsOf(failure)).toBeUndefined();
        } else {
          expect((failure as Error).constructor).toBe(Error);
          const diagnostic = rejectedRequestsOf(failure);
          expect(diagnostic).toEqual([
            expect.objectContaining({
              status,
              body: expect.objectContaining({ tools: expect.objectContaining({ count: 1 }) }),
            }),
          ]);
          const serialized = JSON.stringify(diagnostic);
          for (const secret of secrets) expect(serialized).not.toContain(secret);
          expect(serialized).not.toContain(server.baseUrl);
          expect(Object.keys(failure as Error)).toEqual([]);
          expect(JSON.stringify(failure)).toBe("{}");
        }
      } finally {
        await server.close();
      }
    },
  );
});
