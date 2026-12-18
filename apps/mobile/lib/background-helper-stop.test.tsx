import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BackgroundHelperStop } from "../components/background-helper-stop";
import { ThreadReadOnlyContext } from "./thread/thread-read-only";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), capture: vi.fn(), alert: vi.fn() }));
vi.mock("./api/session", () => ({ currentSessionGeneration: () => 1 }));
const request = {
  apiBase: "https://app.example",
  sessionGeneration: 1,
  headers: { "x-rakazo-space-id": "first" },
};
vi.mock("./api/api", () => ({
  currentApiBase: () => "https://app.example",
  selectedSpaceId: () => "first",
  rpc: mocks.rpc,
  captureApiRequestContext: mocks.capture,
}));
vi.mock("react-native", () => ({ Alert: { alert: mocks.alert } }));
vi.mock("./i18n/i18n", () => ({
  t: (value: string) => value,
  useI18n: () => ({ t: (value: string) => value }),
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    busy,
    onPress,
  }: {
    label: string;
    busy: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={busy} onClick={onPress}>
      {label}
    </button>
  ),
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.resetAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(readOnly = false) {
  await act(async () =>
    root.render(
      <ThreadReadOnlyContext.Provider value={readOnly}>
        <BackgroundHelperStop target={{ botId: "bot" }} messageId="helper-card" />
      </ThreadReadOnlyContext.Provider>,
    ),
  );
}
it("hides Stop in read-only history", async () => {
  await render(true);
  expect(host.querySelector("button")).toBeNull();
  expect(mocks.capture).not.toHaveBeenCalled();
});
it("pins the selected account and server for one pending Stop request", async () => {
  const context = request;
  mocks.capture.mockResolvedValue(context);
  let finish!: () => void;
  mocks.rpc.mockImplementation(() => {
    const pendingResult = deferred<void>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  await render();
  const button = host.querySelector("button")!;
  await act(async () => {
    button.click();
    button.click();
  });
  expect(mocks.capture).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    "threads/stop",
    { botId: "bot", helperMessageId: "helper-card" },
    { requestContext: context },
  );
  expect(button.disabled).toBe(true);
  await act(async () => finish());
  expect(button.disabled).toBe(false);
});
it("allows retry after a failed Stop", async () => {
  mocks.capture.mockResolvedValue(request);
  mocks.rpc.mockRejectedValueOnce(new Error("Try again"));
  await render();
  await act(async () => host.querySelector("button")!.click());
  expect(mocks.alert).toHaveBeenCalledWith("Failed to stop work", "Try again");
  expect(host.querySelector("button")!.disabled).toBe(false);
});
