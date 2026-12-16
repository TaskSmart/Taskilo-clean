import { EventEmitter } from "node:events";
import { deferred } from "@rakazo/core/test-async";
import type { App, Dialog, Event } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { LocalAgentHostBridge } from "./bridge.js";
import { attachLocalAgentShutdown, selectLocalAgentFolder } from "./desktop.js";

describe("host main-process composition", () => {
  it("drains the bridge once before allowing Electron to quit", async () => {
    const emitter = new EventEmitter();
    const app = Object.assign(emitter, { quit: vi.fn() });
    let drained!: () => void;
    const shutdown = vi.fn(() => {
      const pendingResult = deferred<void>();
      drained = pendingResult.resolve;
      return pendingResult.promise;
    });
    const detach = attachLocalAgentShutdown(
      app as unknown as App,
      { shutdown } as unknown as LocalAgentHostBridge,
    );
    const event = { preventDefault: vi.fn() };
    emitter.emit("before-quit", event);
    emitter.emit("before-quit", event);
    expect(shutdown).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
    drained();
    await Promise.resolve();
    expect(app.quit).toHaveBeenCalledTimes(1);
    emitter.emit("before-quit", event as unknown as Event);
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    detach();
    expect(emitter.listenerCount("before-quit")).toBe(0);
  });

  it("cancels the native folder picker without creating a grant", async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    expect(
      await selectLocalAgentFolder({ showOpenDialog } as unknown as Dialog, "grant"),
    ).toBeNull();
    expect(showOpenDialog).toHaveBeenCalledWith({
      properties: ["openDirectory", "dontAddToRecent"],
    });
  });
});
