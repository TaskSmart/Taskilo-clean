import { beforeEach, expect, it, vi } from "vitest";
import type { DropPayload } from "./file-drop";

const mock = vi.hoisted(() => ({
  available: true,
  events: new Map<string, (value?: DropPayload) => void>(),
  limits: vi.fn(),
  release: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn(),
}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () =>
    mock.available
      ? {
          setDropTarget: mock.limits,
          release: mock.release,
          addListener: (name: string, handler: (value?: DropPayload) => void) => {
            mock.events.set(name, handler);
            return {
              remove: () => {
                mock.events.delete(name);
                mock.remove();
              },
            };
          },
        }
      : null,
}));
const payload = () => ({
  files: [{ uri: "file:///cache/dropped/one", name: "notes.txt", mimeType: "text/plain", size: 4 }],
});
function start() {
  mock.events.get("onDropStarted")?.();
}
function finish(value: DropPayload = payload()) {
  mock.events.get("onFilesDropped")?.(value);
}
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mock.events.clear();
  mock.available = true;
});
it("routes to the focused target and restores the prior target when it closes", async () => {
  const { addDropTarget } = await import("./file-drop");
  const first = vi.fn(),
    second = vi.fn();
  const a = addDropTarget("first", first),
    b = addDropTarget("second", second);
  start();
  finish();
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  b();
  start();
  finish();
  expect(first).toHaveBeenCalledOnce();
  a();
  expect(mock.limits).toHaveBeenLastCalledWith(false, expect.any(Number), expect.any(Number));
  expect(mock.events.size).toBe(0);
});
it("retains the exact drop owner while another chat mounts", async () => {
  const { addDropTarget } = await import("./file-drop");
  const first = vi.fn(),
    second = vi.fn();
  const a = addDropTarget("first", first);
  start();
  const b = addDropTarget("second", second);
  finish();
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  a();
  b();
});
it("discards a copy after its target unmounts even if the same chat remounts", async () => {
  const { addDropTarget } = await import("./file-drop");
  const first = vi.fn(),
    second = vi.fn();
  const a = addDropTarget("same", first);
  start();
  a();
  const b = addDropTarget("same", second);
  finish();
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  expect(mock.release).toHaveBeenCalledWith("file:///cache/dropped/one");
  b();
});
it("does not fall through a disabled focused target", async () => {
  const { addDropTarget } = await import("./file-drop");
  const first = vi.fn(),
    second = vi.fn();
  const a = addDropTarget("first", first),
    b = addDropTarget("second", second, { enabled: false, maxBytes: 10, maxFiles: 2 });
  start();
  finish();
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  expect(mock.release).toHaveBeenCalledOnce();
  a();
  b();
});
it("keeps copy order when the target changes between native starts", async () => {
  const { addDropTarget } = await import("./file-drop");
  const first = vi.fn(),
    second = vi.fn();
  const a = addDropTarget("first", first);
  start();
  const b = addDropTarget("second", second);
  start();
  finish();
  finish();
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  a();
  b();
});
it("updates native limits and discards a previously started copy if now disabled", async () => {
  const { addDropTarget } = await import("./file-drop");
  const handle = vi.fn(),
    remove = addDropTarget("chat", handle);
  start();
  remove.update({ enabled: false, maxBytes: 20, maxFiles: 1 });
  finish();
  expect(mock.limits).toHaveBeenLastCalledWith(false, 20, 1);
  expect(handle).not.toHaveBeenCalled();
  remove();
});
it("delivers skipped names even if no copy succeeded and releases unowned arrivals", async () => {
  const { addDropTarget } = await import("./file-drop");
  const handler = vi.fn(),
    remove = addDropTarget("chat", handler);
  start();
  finish({ files: [], skipped: ["extra.txt"] });
  expect(handler).toHaveBeenCalledWith({ files: [], skipped: ["extra.txt"] });
  finish();
  expect(mock.release).toHaveBeenCalledOnce();
  remove();
});
it("degrades safely when the installed binary has no native module", async () => {
  mock.available = false;
  const { addDropTarget, releaseDroppedFile } = await import("./file-drop");
  const remove = addDropTarget("chat", vi.fn());
  remove.update({ enabled: true, maxBytes: 5, maxFiles: 1 });
  remove();
  await expect(releaseDroppedFile("file:///cache/dropped/one")).resolves.toBeUndefined();
  expect(mock.events.size).toBe(0);
});
