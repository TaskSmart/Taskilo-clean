import { deferred } from "@rakazo/core/test-async";
import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from "electron";
import { describe, expect, it, vi } from "vitest";
import { createDeviceAccessHandlers } from "./user-device-ipc.js";

function setup() {
  const frame = { url: "https://app.example.test/account" } as WebFrameMain;
  const webContents = { mainFrame: frame, isDestroyed: () => false } as WebContents;
  const event = { sender: webContents, senderFrame: frame } as IpcMainInvokeEvent;
  const state = { available: true, deviceId: "device_1", allowed: true, message: null } as const;
  const access = { state: vi.fn(() => state), setAllowed: vi.fn(async (_value: boolean) => state) };
  const monitor = { refresh: vi.fn(async () => true), changed: vi.fn(async () => true) };
  const binding = { target: { url: "https://app.example.test", webContents }, access, monitor };
  let selected: typeof binding | null = binding;
  const handlers = createDeviceAccessHandlers(
    () =>
      selected as unknown as NonNullable<
        ReturnType<Parameters<typeof createDeviceAccessHandlers>[0]>
      >,
  );
  return {
    handlers,
    event,
    binding,
    access,
    monitor,
    unselect: () => {
      selected = null;
    },
  };
}

describe("desktop paired-computer IPC", () => {
  it("allows only state, verified consent intent, and session invalidation", async () => {
    const { handlers, event, access, monitor } = setup();
    await handlers.state(event);
    await handlers.setAllowed(event, true);
    await handlers.sessionChanged(event);
    expect(monitor.refresh).toHaveBeenCalledTimes(2);
    expect(monitor.changed).toHaveBeenCalledOnce();
    expect(access.setAllowed).toHaveBeenCalledWith(true);
  });
  it.each(["subframe", "other-window", "other-origin", "destroyed"])(
    "rejects %s callers before reading the session",
    async (kind) => {
      const { handlers, event, binding, monitor, access } = setup();
      if (kind === "subframe")
        Object.assign(event, { senderFrame: { url: binding.target.url } as WebFrameMain });
      if (kind === "other-window") event.sender = { mainFrame: event.senderFrame } as WebContents;
      if (kind === "other-origin")
        Object.assign(event.senderFrame!, { url: "https://other.example.test" });
      if (kind === "destroyed") binding.target.webContents.isDestroyed = () => true;
      expect((await handlers.state(event)).available).toBe(false);
      expect((await handlers.setAllowed(event, true)).allowed).toBe(false);
      await handlers.sessionChanged(event);
      expect(monitor.refresh).not.toHaveBeenCalled();
      expect(monitor.changed).not.toHaveBeenCalled();
      expect(access.setAllowed).not.toHaveBeenCalled();
    },
  );
  it("disables immediately without a session fetch", async () => {
    const { handlers, event, access, monitor } = setup();
    monitor.refresh.mockImplementation(() => new Promise(() => undefined));
    await handlers.setAllowed(event, false);
    expect(access.setAllowed).toHaveBeenCalledWith(false);
    expect(monitor.refresh).not.toHaveBeenCalled();
  });
  it("does not retarget Enable after the selected window changes", async () => {
    const { handlers, event, access, monitor, unselect } = setup();
    let resolve!: (value: boolean) => void;
    monitor.refresh.mockImplementation(() => {
      const pendingResult = deferred<boolean>();
      resolve = pendingResult.resolve;
      return pendingResult.promise;
    });
    const enabling = handlers.setAllowed(event, true);
    unselect();
    resolve(true);
    expect((await enabling).allowed).toBe(false);
    expect(access.setAllowed).not.toHaveBeenCalled();
  });
  it("rejects identity objects and non-boolean renderer values", async () => {
    const { handlers, event, access, monitor } = setup();
    for (const value of [1, "true", null, { allowed: true, userId: "owner_2", token: "fake" }])
      await handlers.setAllowed(event, value);
    expect(access.setAllowed).not.toHaveBeenCalled();
    expect(monitor.refresh).not.toHaveBeenCalled();
  });
});
