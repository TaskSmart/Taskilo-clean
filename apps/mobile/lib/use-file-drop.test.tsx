// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DropLimits, DropPayload } from "./composer/file-drop";

const mock = vi.hoisted(() => ({
  focus: true,
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  release: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => (() => void) | undefined) =>
    useEffect(() => (mock.focus ? effect() : undefined), [effect, mock.focus]),
}));
vi.mock("./composer/file-drop", () => ({
  addDropTarget: mock.add,
  releaseDroppedFile: mock.release,
}));

import { useFileDrop } from "./composer/use-file-drop";

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
let key: string | null, handler: (payload: DropPayload) => void, limits: DropLimits;
function Harness() {
  useFileDrop(key, handler, limits);
  return null;
}
async function render() {
  await act(async () => root.render(<Harness />));
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.focus = true;
  key = "owner-a:chat";
  handler = vi.fn();
  limits = { enabled: true, maxBytes: 100, maxFiles: 2 };
  mock.add.mockReturnValue(Object.assign(mock.remove, { update: mock.update }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const payload = {
  files: [{ uri: "file:///cache/dropped/one", name: "one.txt", mimeType: "text/plain", size: 4 }],
};
it("registers only the focused screen and removes it on blur", async () => {
  await render();
  expect(mock.add).toHaveBeenCalledOnce();
  mock.focus = false;
  await render();
  expect(mock.remove).toHaveBeenCalledOnce();
  mock.focus = true;
  await render();
  expect(mock.add).toHaveBeenCalledTimes(2);
});
it("updates native bounds without replacing a pending copy's owner", async () => {
  await render();
  limits = { ...limits, maxBytes: 20 };
  await render();
  expect(mock.add).toHaveBeenCalledOnce();
  expect(mock.update).toHaveBeenLastCalledWith(limits);
});
it("uses the latest handler for the same identity", async () => {
  await render();
  const callback = mock.add.mock.calls[0]?.[1] as (payload: DropPayload) => void;
  const old = handler;
  handler = vi.fn();
  await render();
  callback(payload);
  expect(handler).toHaveBeenCalledWith(payload);
  expect(old).not.toHaveBeenCalled();
});
it("releases a late callback from the previous identity without invoking the new handler", async () => {
  await render();
  const callback = mock.add.mock.calls[0]?.[1] as (payload: DropPayload) => void;
  const old = handler;
  key = "owner-b:chat";
  handler = vi.fn();
  await render();
  callback(payload);
  expect(old).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
  expect(mock.release).toHaveBeenCalledWith(payload.files[0]?.uri);
});
it("does not register an absent target", async () => {
  key = null;
  await render();
  expect(mock.add).not.toHaveBeenCalled();
});
