import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rpc } from "../lib/query/rpc";
import { BackgroundHelperStop } from "./BackgroundHelperStop";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
}));
vi.mock("../lib/query/rpc", () => {
  const rpc = { threads: { stop: vi.fn() } };
  return { rpc, createSpaceRpc: () => rpc, rpcForSpace: () => rpc, selectedSpaceId: () => null };
});
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const refresh = vi.fn(async () => {});
beforeEach(async () => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <BackgroundHelperStop
          target={{ botId: "bot" }}
          messageId="helper-card"
          onRefresh={refresh}
        />
      </QueryClientProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
it("scopes Stop to its card and prevents repeated requests while pending", async () => {
  let resolve!: () => void;
  vi.mocked(rpc.threads.stop).mockImplementation(() => {
    const resolveGate = deferred<{ ok: true }>();
    resolve = () => resolveGate.resolve({ ok: true });
    return resolveGate.promise;
  });
  const button = host.querySelector("button")!;
  await act(async () => {
    button.click();
    button.click();
  });
  expect(rpc.threads.stop).toHaveBeenCalledExactlyOnceWith({
    botId: "bot",
    helperMessageId: "helper-card",
  });
  expect(button.disabled).toBe(true);
  await act(async () => resolve());
  expect(refresh).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(false);
});
it("shows a recoverable error when Stop fails", async () => {
  vi.mocked(rpc.threads.stop).mockRejectedValueOnce(new Error("Try again"));
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Try again");
  expect(host.querySelector("button")!.disabled).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
});
