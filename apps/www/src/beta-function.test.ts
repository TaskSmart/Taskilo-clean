import { describe, expect, it, vi } from "vitest";
import { forwardBetaRequest } from "../api/beta";

const env = { TASKILO_BETA_API_ORIGIN: "https://app.taskilo.ai" };
const request = (
  body = '{"email":"ada@example.test","platform":"ios","consent":true}',
  headers: Record<string, string> = {},
) =>
  new Request("https://taskilo.ai/api/beta", {
    method: "POST",
    headers: {
      origin: "https://taskilo.ai",
      "content-type": "application/json",
      cookie: "private=session",
      authorization: "Bearer private",
      ...headers,
    },
    body,
  });
describe("marketing beta proxy", () => {
  it("forwards to a fixed HTTPS route without user credentials or redirects", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const response = await forwardBetaRequest(request(), env, send);
    expect(response.status).toBe(200);
    const [url, init] = send.mock.calls[0]!;
    expect(String(url)).toBe("https://app.taskilo.ai/api/beta/request");
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      Origin: "https://taskilo.ai",
    });
    expect(init?.redirect).toBe("error");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects cross-origin posts, oversized bodies, and missing configuration", async () => {
    const send = vi.fn();
    expect(
      (await forwardBetaRequest(request("{}", { origin: "https://evil.test" }), env, send)).status,
    ).toBe(403);
    expect((await forwardBetaRequest(request("x".repeat(4097)), env, send)).status).toBe(413);
    expect((await forwardBetaRequest(request(), {}, send)).status).toBe(503);
    expect(
      (await forwardBetaRequest(request(), { TASKILO_BETA_API_ORIGIN: "http://evil.test" }, send))
        .status,
    ).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects production requests when configured with the staging API", async () => {
    const send = vi.fn();
    const response = await forwardBetaRequest(
      request(),
      { TASKILO_BETA_API_ORIGIN: "https://staging.taskilo.ai" },
      send,
    );
    expect(response.status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not forward arbitrary upstream errors", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("private error", { status: 500 }));
    const response = await forwardBetaRequest(request(), env, send);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private error");
  });
});
