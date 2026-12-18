// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  listener: undefined as undefined | ((e: { regions: unknown }) => void),
  resolve: undefined as undefined | ((regions: unknown) => void),
  remove: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () => ({
    getRegions: () => {
      const pending = deferred<unknown>();
      bridge.resolve = pending.resolve;
      return pending.promise;
    },
    addListener: (_event: string, listener: (e: { regions: unknown }) => void) => {
      bridge.listener = listener;
      return { remove: bridge.remove };
    },
  }),
}));

import { normalizedFoldRegions, useFoldRegions } from "./layout/fold-regions";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("retains a newer fold event over the delayed startup snapshot and unsubscribes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  function Probe() {
    return <span>{JSON.stringify(useFoldRegions())}</span>;
  }
  await act(async () => root.render(<Probe />));
  const current = [{ x: 475, y: 0, width: 0, height: 669 }];
  await act(async () => {
    bridge.listener?.({ regions: current });
  });
  await act(async () => {
    bridge.resolve?.([{ x: 100, y: 0, width: 5, height: 669 }]);
  });
  expect(host.textContent).toBe(JSON.stringify(current));
  await act(async () => root.unmount());
  expect(bridge.remove).toHaveBeenCalledTimes(1);
  await act(async () => {
    bridge.listener?.({ regions: [] });
  });
});
it("bounds malformed native frames while preserving a valid zero-width division", () => {
  expect(normalizedFoldRegions(null)).toEqual([]);
  expect(normalizedFoldRegions(Array(17).fill({ x: 0, y: 0, width: 0, height: 600 }))).toEqual([]);
  expect(
    normalizedFoldRegions([
      null,
      { x: "1", y: 0, width: 0, height: 600 },
      { x: Infinity, y: 0, width: 0, height: 600 },
      { x: 1, y: 0, width: -1, height: 600 },
      { x: 475, y: 0, width: 0, height: 669, extra: true },
    ]),
  ).toEqual([{ x: 475, y: 0, width: 0, height: 669 }]);
});
