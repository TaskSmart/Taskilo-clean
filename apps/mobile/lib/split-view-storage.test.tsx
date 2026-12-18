import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("expo-secure-store", () => ({ getItemAsync: storage.get, setItemAsync: storage.set }));
vi.mock("react-native", () => ({ useWindowDimensions: () => ({ width: 1200, height: 900 }) }));
vi.mock("./layout/fold-regions", () => ({ useFoldRegions: () => [] }));

import {
  chooseInboxWidth,
  inboxPaneWidth,
  loadInboxWidth,
  splitsWindow,
  useSplitView,
} from "./layout/split-view";

afterEach(() => vi.unstubAllGlobals());
it("keeps a chosen width over a delayed disk read and serializes later disk writes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let resolveRead!: (value: string) => void, resolveWrite!: () => void;
  storage.get.mockImplementation(() => {
    const pendingResult = deferred<string>();
    resolveRead = pendingResult.resolve;
    return pendingResult.promise;
  });
  storage.set
    .mockImplementationOnce(() => {
      const pendingResult = deferred<void>();
      resolveWrite = pendingResult.resolve;
      return pendingResult.promise;
    })
    .mockResolvedValue(undefined);
  const loading = loadInboxWidth();
  chooseInboxWidth(340);
  chooseInboxWidth(360);
  await Promise.resolve();
  await Promise.resolve();
  expect(storage.set).toHaveBeenCalledTimes(1);
  resolveRead("280");
  await loading;
  const host = document.createElement("div"),
    root = createRoot(host);
  function Probe() {
    return <span>{useSplitView().inboxWidth}</span>;
  }
  await act(async () => root.render(<Probe />));
  expect(host.textContent).toBe("360");
  resolveWrite();
  await vi.waitFor(() => expect(storage.set).toHaveBeenCalledTimes(2));
  expect(storage.set.mock.calls.map((args) => args[1])).toEqual(["340", "360"]);
  await act(async () => {
    chooseInboxWidth(NaN);
    chooseInboxWidth(Infinity);
    chooseInboxWidth(-10);
  });
  expect(host.textContent).toBe("360");
  await act(async () => root.unmount());
});
it("refuses invalid window sizes and keeps corrupt saved widths within readable bounds", () => {
  expect(splitsWindow(NaN)).toBe(false);
  expect(splitsWindow(Infinity)).toBe(false);
  expect(inboxPaneWidth(1000, NaN)).toBe(333);
  expect(inboxPaneWidth(1000, Infinity)).toBe(333);
  expect(inboxPaneWidth(600, 100000)).toBe(240);
});
