import type { BotChallengeProvider } from "@rakazo/adapter-kit";

/** Vendor boundary: tokens must match the requesting site and the intended form. */
export class TurnstileChallengeProvider implements BotChallengeProvider {
  constructor(
    private readonly secret: string,
    private readonly send: typeof fetch = fetch,
  ) {}

  async verify(input: { token: string; hostname: string; action: string }): Promise<boolean> {
    if (!this.secret || !input.token || input.token.length > 2_048) return false;
    try {
      const response = await this.send(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ secret: this.secret, response: input.token }),
        },
      );
      if (!response.ok) return false;
      const result: unknown = await response.json();
      if (!result || typeof result !== "object") return false;
      const data = result as Record<string, unknown>;
      return (
        data.success === true && data.hostname === input.hostname && data.action === input.action
      );
    } catch {
      // Fail closed on expired/replayed tokens, provider outages, and malformed responses.
      return false;
    }
  }
}
