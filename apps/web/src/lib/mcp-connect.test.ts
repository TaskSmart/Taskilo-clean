import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const begin = vi.hoisted(() => vi.fn());
vi.mock("./query/rpc", () => ({ rpc: { mcp: { oauth: { begin } } } }));

import { connectMcpOauth, MCP_OAUTH_CHANNEL } from "./integrations/mcp-connect";

const popup = { closed: false, close: vi.fn() };
const channels: Channel[] = [];
class Channel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  close = vi.fn();
  constructor(readonly name: string) {
    channels.push(this);
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  begin.mockReset();
  popup.closed = false;
  popup.close.mockReset();
  channels.length = 0;
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  begin.mockResolvedValue({
    status: "authorization_required",
    authorizationUrl: "https://oauth.example.test",
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("uses the original default flow and releases channels and timers on completion", async () => {
  const result = connectMcpOauth("server-a");
  await Promise.resolve();
  expect(channels[0]!.name).toBe(MCP_OAUTH_CHANNEL);
  channels[0]!.onmessage!(new MessageEvent("message", { data: { type: "unrelated" } }));
  expect(channels[0]!.close).not.toHaveBeenCalled();
  channels[0]!.onmessage!(new MessageEvent("message", { data: { type: "mcp-oauth-complete" } }));
  await expect(result).resolves.toBe("connected");
  expect(channels[0]!.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it("does not open or redirect after the initiating session becomes stale", async () => {
  let resolve!: (value: unknown) => void;
  const resolveGate = deferred<unknown>();
  resolve = resolveGate.resolve;
  begin.mockReturnValue(resolveGate.promise);
  let current = true;
  const result = connectMcpOauth("server-a", { current: () => current, spaceId: "space-a" });
  current = false;
  resolve({ status: "authorization_required", authorizationUrl: "https://oauth.example.test" });
  await expect(result).resolves.toBe("cancelled");
  expect(window.open).not.toHaveBeenCalled();
  expect(channels).toHaveLength(0);
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ serverId: "server-a" }),
    expect.objectContaining({ context: { spaceId: "space-a" } }),
  );
});
it("closes an active popup immediately when its originating panel is aborted", async () => {
  const controller = new AbortController();
  const result = connectMcpOauth("server-a", { signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  await expect(result).resolves.toBe("cancelled");
  expect(popup.close).toHaveBeenCalled();
  expect(channels[0]!.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it("rejects a late completion signal from an old Space and cleans up", async () => {
  let current = true;
  const result = connectMcpOauth("server-a", { current: () => current });
  await Promise.resolve();
  current = false;
  channels[0]!.onmessage!(new MessageEvent("message", { data: { type: "mcp-oauth-complete" } }));
  await expect(result).resolves.toBe("cancelled");
  expect(popup.close).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it("leaves an already connected server alone and never starts an aborted request", async () => {
  begin.mockResolvedValue({ status: "already_connected" });
  await expect(connectMcpOauth("server-a")).resolves.toBe("already_connected");
  const controller = new AbortController();
  controller.abort();
  await expect(connectMcpOauth("server-b", { signal: controller.signal })).resolves.toBe(
    "cancelled",
  );
  expect(begin).toHaveBeenCalledTimes(1);
  expect(window.open).not.toHaveBeenCalled();
});
