import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ currentState: "active" }));
vi.mock("react-native", () => ({ AppState: app }));

import { useVisiblePolling } from "./use-visible-polling";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  app.currentState = "active";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("keeps a visible pane polling without overlap and stops after a pending request settles", async () => {
  let finish!: () => void;
  const task = vi.fn(() => {
    const pendingResult = deferred<void>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  const stop = vi.fn();
  const root = createRoot(document.createElement("div"));
  function Probe({ visible }: { visible: boolean }) {
    useVisiblePolling(task, visible, 5000, stop);
    return null;
  }
  await act(async () => root.render(<Probe visible />));
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(task).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Probe visible={false} />));
  expect(stop).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => root.unmount());
});
it("pauses hidden or background panes and resumes a newly visible pane", async () => {
  const task = vi.fn(async () => {}),
    root = createRoot(document.createElement("div"));
  function Probe({ visible }: { visible: boolean }) {
    useVisiblePolling(task, visible, 5000);
    return null;
  }
  await act(async () => root.render(<Probe visible={false} />));
  expect(task).not.toHaveBeenCalled();
  await act(async () => root.render(<Probe visible />));
  expect(task).toHaveBeenCalledTimes(1);
  app.currentState = "background";
  await act(async () => vi.advanceTimersByTimeAsync(10000));
  expect(task).toHaveBeenCalledTimes(1);
  app.currentState = "active";
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(task).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
