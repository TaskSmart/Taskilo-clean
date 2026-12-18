import { describe, expect, it, vi } from "vitest";
import { TurnstileChallengeProvider } from "./turnstile-challenge.js";

const input = { token: "proof", hostname: "taskilo.ai", action: "beta-access" };
const success = { success: true, hostname: input.hostname, action: input.action };

describe("Turnstile challenge adapter", () => {
  it("uses only the fixed verification endpoint and validates the response", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(success));
    expect(await new TurnstileChallengeProvider("private-test-secret", send).verify(input)).toBe(
      true,
    );
    const [url, options] = send.mock.calls[0]!;
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(options?.method).toBe("POST");
    expect(options?.redirect).toBe("error");
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(new URLSearchParams(options?.body as URLSearchParams).get("response")).toBe("proof");
  });
  it.each([
    { ...success, success: false },
    { ...success, success: "true" },
    { ...success, hostname: "other.test" },
    { ...success, action: "other-form" },
    {},
    null,
  ])("rejects unsuccessful or mismatched responses: %j", async (body) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
    expect(await new TurnstileChallengeProvider("secret", send).verify(input)).toBe(false);
  });
  it.each(["", "x".repeat(2049)])(
    "rejects invalid token lengths without network access",
    async (token) => {
      const send = vi.fn<typeof fetch>();
      expect(await new TurnstileChallengeProvider("secret", send).verify({ ...input, token })).toBe(
        false,
      );
      expect(send).not.toHaveBeenCalled();
    },
  );
  it("fails closed on missing secrets, HTTP errors, invalid JSON and network errors", async () => {
    const unused = vi.fn<typeof fetch>();
    expect(await new TurnstileChallengeProvider("", unused).verify(input)).toBe(false);
    expect(unused).not.toHaveBeenCalled();
    for (const send of [
      vi.fn<typeof fetch>().mockResolvedValue(new Response("unavailable", { status: 503 })),
      vi.fn<typeof fetch>().mockResolvedValue(new Response("invalid json")),
      vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")),
    ])
      expect(await new TurnstileChallengeProvider("secret", send).verify(input)).toBe(false);
  });
});
