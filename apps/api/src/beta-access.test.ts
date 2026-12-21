import { createHash } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { betaAccessRoutes, betaInstallUrl } from "./beta-access.js";
import type { BetaAccessStore } from "./beta-access-store.js";

const origin = "https://staging.taskilo.ai";
function fixture(overrides: Partial<Parameters<typeof betaAccessRoutes>[0]> = {}) {
  const store = {
    reserve: vi
      .fn<BetaAccessStore["reserve"]>()
      .mockResolvedValue({ id: "request-1", email: "ada@example.test", platform: "ios" }),
    release: vi.fn<BetaAccessStore["release"]>().mockResolvedValue(),
    confirm: vi
      .fn<BetaAccessStore["confirm"]>()
      .mockResolvedValue({ id: "request-1", email: "ada@example.test", platform: "ios" }),
    delivered: vi.fn<BetaAccessStore["delivered"]>().mockResolvedValue(),
  };
  const email = {
    describe: () => ({
      id: "fake",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { transactional: true },
    }),
    send: vi.fn().mockResolvedValue(undefined),
  };
  const now = () => new Date("2026-10-25T12:00:00Z");
  const error = vi.fn();
  const app = betaAccessRoutes({
    enabled: true,
    origin,
    store,
    email,
    now,
    onDeliveryError: error,
    ...overrides,
  });
  const request = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("/request", {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { app, store, email, error, request, now };
}
const valid = { email: " Ada@Example.Test ", platform: "ios", consent: true };

describe("mobile beta access", () => {
  it("fails closed before reserving quota when production challenge configuration is absent", async () => {
    const f = fixture({ challengeRequired: true });
    expect((await f.request(valid)).status).toBe(503);
    expect(f.store.reserve).not.toHaveBeenCalled();
    expect(f.email.send).not.toHaveBeenCalled();
  });
  it.each([undefined, "", "x".repeat(2049)])(
    "rejects missing or oversized challenge tokens",
    async (challengeToken) => {
      const challenge = { verify: vi.fn().mockResolvedValue(true) };
      const f = fixture({ challengeRequired: true, challenge });
      expect((await f.request({ ...valid, challengeToken })).status).toBe(403);
      expect(challenge.verify).not.toHaveBeenCalled();
      expect(f.store.reserve).not.toHaveBeenCalled();
    },
  );
  it.each([false, "throw"])(
    "does not reserve quota or send mail after failed verification: %s",
    async (result) => {
      const challenge = {
        verify:
          result === "throw"
            ? vi.fn().mockRejectedValue(new Error("offline"))
            : vi.fn().mockResolvedValue(false),
      };
      const f = fixture({ challengeRequired: true, challenge });
      expect((await f.request({ ...valid, challengeToken: "proof" })).status).toBe(403);
      expect(f.store.reserve).not.toHaveBeenCalled();
      expect(f.email.send).not.toHaveBeenCalled();
    },
  );
  it("verifies the allowed requesting hostname and intended action before sending", async () => {
    const challenge = { verify: vi.fn().mockResolvedValue(true) };
    const f = fixture({ challengeRequired: true, challenge });
    expect((await f.request({ ...valid, challengeToken: "proof" })).status).toBe(200);
    expect(challenge.verify).toHaveBeenCalledWith({
      token: "proof",
      hostname: "staging.taskilo.ai",
      action: "beta-access",
    });
    expect(f.email.send).toHaveBeenCalledOnce();
  });
  it("supports the exact same-origin path used by the Caddy staging website", async () => {
    const f = fixture();
    const mounted = new Hono().route("/api/beta", f.app);
    const response = await mounted.request("/api/beta", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(valid),
    });
    expect(response.status).toBe(200);
    expect(f.email.send).toHaveBeenCalledOnce();
  });
  it("stores the normalized request and a hash, sending only a confirmation before consent", async () => {
    const f = fixture();
    const response = await f.request(valid);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const message = f.email.send.mock.calls[0]![0];
    const token = new URL(message.text.match(/https:\/\/[^\s]+/)![0]).searchParams.get("token")!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(f.store.reserve).toHaveBeenCalledWith(
      "ada@example.test",
      "ios",
      createHash("sha256").update(token).digest("hex"),
      f.now(),
    );
    expect(f.store.reserve.mock.calls[0]![2]).not.toBe(token);
    expect(message.subject).toBe("Confirm your Taskilo mobile beta request");
    expect(f.store.confirm).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { ...valid, consent: false },
    { ...valid, platform: "mac" },
    { ...valid, email: "bad" },
    { ...valid, email: `${"a".repeat(255)}@test.org` },
  ])("rejects invalid or non-consensual requests: %j", async (body) => {
    const f = fixture();
    expect((await f.request(body)).status).toBe(400);
    expect(f.email.send).not.toHaveBeenCalled();
  });
  it("bounds bodies and rejects untrusted origins and non-JSON requests", async () => {
    const f = fixture();
    expect((await f.request({ ...valid, extra: "x".repeat(4200) })).status).toBe(400);
    expect((await f.request(valid, { origin: "https://evil.test" })).status).toBe(403);
    expect((await f.request(valid, { origin: "https://taskilo.ai" })).status).toBe(403);
    expect((await f.request(valid, { "content-type": "text/plain" })).status).toBe(415);
    expect(f.store.reserve).not.toHaveBeenCalled();
  });
  it("does not expose registration status or send for a cooldown or existing request", async () => {
    const f = fixture();
    f.store.reserve.mockResolvedValue(null);
    const response = await f.request(valid);
    expect(await response.json()).toEqual({ ok: true });
    expect(f.email.send).not.toHaveBeenCalled();
  });
  it("fails closed when disabled or email delivery is missing", async () => {
    for (const overrides of [{ enabled: false }, { email: undefined }]) {
      const f = fixture(overrides);
      expect((await f.request(valid)).status).toBe(503);
      expect(f.store.reserve).not.toHaveBeenCalled();
    }
  });
  it("reports delivery failure without leaking SMTP errors and permits a retry", async () => {
    const f = fixture();
    f.email.send.mockRejectedValue(new Error("smtp://secret:password@private"));
    const response = await f.request(valid);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("password");
    expect(f.store.release).toHaveBeenCalledWith(
      "request-1",
      expect.stringMatching(/^[a-f0-9]{64}$/),
    );
    expect(f.error).toHaveBeenCalledWith();
  });
  it("does not send or confirm when a honeypot is filled", async () => {
    const f = fixture();
    expect((await f.request({ ...valid, contactNote: "spam" })).status).toBe(200);
    expect(f.store.reserve).not.toHaveBeenCalled();
  });
  it("fails visibly on database or global quota failure", async () => {
    const f = fixture();
    f.store.reserve.mockRejectedValue(new Error("private database details"));
    const response = await f.request(valid);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("database details");
  });
  it("GET cannot consume a confirmation and the page prevents token referrer leakage", async () => {
    const f = fixture();
    const response = await f.app.request(`/confirm?token=${"a".repeat(64)}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('method="post"');
    expect(response.headers.get("referrer-policy")).toBe("strict-origin");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(f.store.confirm).not.toHaveBeenCalled();
  });
  it("consumes a token on explicit confirmation and supplies a real store link", async () => {
    const f = fixture({
      invitationOnly: false,
      iosUrl: "https://testflight.apple.com/join/AbCd1234",
    });
    const response = await f.app.request("/confirm", {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: `token=${"a".repeat(64)}`,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("https://testflight.apple.com/join/AbCd1234");
    expect(f.store.delivered).toHaveBeenCalledWith("request-1", f.now());
    expect(f.email.send.mock.calls[0]![0].text).toContain("Store eligibility");
  });
  it.each(["null", "https://untrusted.example"])(
    "rejects confirmation from an opaque or untrusted origin: %s",
    async (requestOrigin) => {
      const f = fixture();
      const response = await f.app.request("/confirm", {
        method: "POST",
        headers: { origin: requestOrigin, "content-type": "application/x-www-form-urlencoded" },
        body: `token=${"a".repeat(64)}`,
      });
      expect(response.status).toBe(403);
      expect(f.store.confirm).not.toHaveBeenCalled();
    },
  );
  it("keeps confirmation honest when no store link exists or the follow-up fails", async () => {
    const f = fixture();
    f.email.send.mockRejectedValue(new Error("mail failure"));
    const response = await f.app.request("/confirm", {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: `token=${"a".repeat(64)}`,
    });
    const html = await response.text();
    expect(html).toContain("Mobile access is by invitation only");
    expect(html).toContain("could not be delivered");
    expect(f.store.delivered).not.toHaveBeenCalled();
  });
  it.each(["ios", "android"] as const)(
    "never grants %s access merely by confirming an email",
    async (platform) => {
      const f = fixture({
        iosUrl: "https://testflight.apple.com/join/AbCd1234",
        androidUrl: "https://play.google.com/apps/testing/ai.taskilo.app",
      });
      f.store.confirm.mockResolvedValue({ id: "request-1", email: "tester@example.com", platform });
      const response = await f.app.request("/confirm", {
        method: "POST",
        headers: { origin, "content-type": "application/x-www-form-urlencoded" },
        body: `token=${"a".repeat(64)}`,
      });
      const html = await response.text();
      expect(html).toContain("Mobile access is by invitation only");
      expect(html).not.toContain("https://testflight.apple.com/join/");
      expect(html).not.toContain("https://play.google.com/apps/testing/");
      const message = f.email.send.mock.calls[0]![0];
      expect(message.text).toContain("if approved");
      expect(message.text).not.toContain("https://testflight.apple.com/join/");
      expect(message.html).not.toContain("https://play.google.com/apps/testing/");
    },
  );
  it("rejects malformed, expired, and already-used tokens", async () => {
    const f = fixture();
    f.store.confirm.mockResolvedValue(null);
    expect((await f.app.request("/confirm?token=%22%3E%3Cscript%3E")).status).toBe(400);
    expect(
      (
        await f.app.request("/confirm", {
          method: "POST",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: `token=${"a".repeat(64)}`,
        })
      ).status,
    ).toBe(400);
    expect(f.email.send).not.toHaveBeenCalled();
  });
});

describe("store installation URL validation", () => {
  it.each([
    "http://testflight.apple.com/join/abc",
    "https://evil.test/join/abc",
    "https://testflight.apple.com.evil.test/join/abc",
    "https://user:pass@testflight.apple.com/join/abc",
    "javascript:alert(1)",
    "https://testflight.apple.com/other",
  ])("rejects %s", (url) => {
    expect(betaInstallUrl("ios", url)).toBeNull();
  });
  it("accepts only the expected platform hosts", () => {
    expect(betaInstallUrl("ios", "https://testflight.apple.com/join/abcd1234")).toContain(
      "testflight.apple.com",
    );
    expect(
      betaInstallUrl("android", "https://play.google.com/apps/testing/ai.taskilo.app"),
    ).toContain("play.google.com");
    expect(betaInstallUrl("android", "https://testflight.apple.com/join/abcd1234")).toBeNull();
  });
});
