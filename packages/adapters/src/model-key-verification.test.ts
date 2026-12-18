import { describe, expect, it, vi } from "vitest";
import { verifyCatalogProviderApiKey } from "./model-key-verification.js";

describe("imported provider key verification", () => {
  it.each([
    ["openrouter", "https://openrouter.ai/api/v1/key", "Authorization", "Bearer fixture-key"],
    ["deepseek", "https://api.deepseek.com/models", "Authorization", "Bearer fixture-key"],
    [
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta/models",
      "x-goog-api-key",
      "fixture-key",
    ],
  ])("uses only the catalog endpoint for %s", async (provider, url, header, value) => {
    const request = vi.fn<typeof fetch>(async () => new Response("{}"));
    await verifyCatalogProviderApiKey({ provider, apiKey: " fixture-key " }, request);
    expect(request).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ redirect: "error", headers: { [header]: value } }),
    );
  });

  it.each([401, 403])("rejects HTTP %s without returning response secrets", async (status) => {
    await expect(
      verifyCatalogProviderApiKey(
        { provider: "openrouter", apiKey: "fixture-key" },
        async () => new Response("sensitive-body", { status }),
      ),
    ).rejects.toThrow("The provider rejected this API key.");
  });

  it("recognizes Google's structured invalid-key error, while tolerating outages", async () => {
    await expect(
      verifyCatalogProviderApiKey({ provider: "google", apiKey: "fixture-key" }, async () =>
        Response.json({ error: { details: [{ reason: "API_KEY_INVALID" }] } }, { status: 400 }),
      ),
    ).rejects.toThrow("The provider rejected this API key.");
    await expect(
      verifyCatalogProviderApiKey(
        { provider: "google", apiKey: "fixture-key" },
        async () => new Response("upstream unavailable", { status: 503 }),
      ),
    ).resolves.toBeUndefined();
  });

  it("does not echo transport errors, and refuses cancellation", async () => {
    const request = vi.fn<typeof fetch>(async () => {
      throw new Error("request contained fixture-key");
    });
    await expect(
      verifyCatalogProviderApiKey({ provider: "openrouter", apiKey: "fixture-key" }, request),
    ).resolves.toBeUndefined();
    const controller = new AbortController();
    controller.abort();
    await expect(
      verifyCatalogProviderApiKey(
        { provider: "openrouter", apiKey: "fixture-key" },
        request,
        controller.signal,
      ),
    ).rejects.toThrow("Could not verify the API key. Try again.");
  });

  it("refuses header injection before making a request", async () => {
    const request = vi.fn<typeof fetch>();
    await expect(
      verifyCatalogProviderApiKey(
        { provider: "openrouter", apiKey: "key\r\nInjected: yes" },
        request,
      ),
    ).rejects.toThrow("Invalid API key.");
    expect(request).not.toHaveBeenCalled();
  });

  it("does not send unknown-provider keys anywhere", async () => {
    const request = vi.fn<typeof fetch>();
    await verifyCatalogProviderApiKey(
      { provider: "https://attacker.example.test", apiKey: "fixture-key" },
      request,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("bounds Google's error body", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(4097));
      },
      cancel,
    });
    await expect(
      verifyCatalogProviderApiKey(
        { provider: "google", apiKey: "fixture-key" },
        async () => new Response(body, { status: 400 }),
      ),
    ).resolves.toBeUndefined();
    expect(cancel).toHaveBeenCalled();
  });
});
