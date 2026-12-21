import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { NativeWindow } from "./native-desktop.js";
import { MacDesktopDriver } from "./native-desktop.js";

const window: NativeWindow = {
  id: 12,
  application: "test.App",
  x: -100,
  y: 30,
  width: 800,
  height: 600,
};
const ctx = (botId = "bot") => ({
  spaceId: "space",
  userId: "user",
  botId,
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
});
function setup(overrides = {}) {
  const invoke = vi.fn(async (request: Record<string, unknown>) =>
    request.command === "status"
      ? { screenCapture: true, accessibility: true, locked: false, window }
      : {
          screenCapture: true,
          accessibility: true,
          locked: false,
          window,
          image: Buffer.from("image").toString("base64"),
        },
  );
  const authorize = vi.fn(async () => true);
  const driver = new MacDesktopDriver({
    helperPath: "/unused",
    platform: "darwin",
    invoke,
    authorize,
    ...overrides,
  });
  return { driver, invoke, authorize };
}
describe("native Mac driver", () => {
  it("reports denied permissions and locked sessions without prompting", async () => {
    const authorize = vi.fn();
    const { driver } = setup({
      authorize,
      invoke: async () => ({ screenCapture: false, accessibility: false, locked: true }),
    });
    expect(await driver.state(ctx())).toMatchObject({
      graphical: false,
      takeover: false,
      screenCapture: "denied",
      reason: "This Mac is locked.",
    });
    await expect(driver.observe(ctx())).rejects.toThrow();
    expect(authorize).not.toHaveBeenCalled();
  });
  it("requires native app consent before capture and remembers it only for that scope", async () => {
    const { driver, invoke, authorize } = setup();
    expect((await driver.observe(ctx())).width).toBe(800);
    await driver.observe(ctx());
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ command: "observe", window }, expect.any(AbortSignal));
    await expect(driver.observe(ctx("other"))).rejects.toThrow(/another bot/i);
    await driver.release(ctx());
    await driver.observe(ctx("other"));
    expect(authorize).toHaveBeenCalledTimes(2);
  });
  it("does not capture after consent is declined", async () => {
    const { driver, invoke } = setup({ authorize: async () => false });
    await expect(driver.observe(ctx())).rejects.toThrow(/declined/);
    expect(invoke.mock.calls.map(([request]) => request.command)).toEqual(["status"]);
  });
  it("invalidates queued work and stale observations during human control", async () => {
    const { driver, invoke } = setup();
    await driver.observe(ctx());
    const queued = driver.act(
      { actions: [{ kind: "clipboard", text: "secret" }], observe: false },
      ctx(),
    );
    const rejected = expect(queued).rejects.toThrow(/paused/);
    await driver.setHumanControl(true, "lease", ctx());
    await rejected;
    expect(invoke.mock.calls.some(([request]) => request.command === "act")).toBe(false);
    await expect(driver.setHumanControl(false, "old-lease", ctx())).rejects.toThrow(/changed/);
    await driver.setHumanControl(false, "lease", ctx());
    await expect(
      driver.act({ actions: [{ kind: "key", key: "Enter" }], observe: false }, ctx()),
    ).rejects.toThrow(/Observe/);
  });
  it("fences a consent dialog that returns after emergency stop", async () => {
    let allow!: (value: boolean) => void;
    let entered!: () => void;
    const waitingDeferred = deferred<void>();
    entered = waitingDeferred.resolve;
    const waiting = waitingDeferred.promise;
    const { driver, invoke } = setup({
      authorize: () => {
        entered();
        const pendingResult = deferred<boolean>();
        allow = pendingResult.resolve;
        return pendingResult.promise;
      },
    });
    const capture = driver.observe(ctx());
    const refused = expect(capture).rejects.toThrow();
    await waiting;
    const stopped = driver.stop();
    allow(true);
    await Promise.all([stopped, refused]);
    expect(invoke.mock.calls.map(([request]) => request.command)).toEqual(["status"]);
  });
  it("releases its held mouse button before granting human control", async () => {
    const { driver, invoke } = setup();
    await driver.observe(ctx());
    await driver.act(
      { actions: [{ kind: "pointer", type: "down", x: 4, y: 5 }], observe: false },
      ctx(),
    );
    await driver.act(
      { actions: [{ kind: "pointer", type: "move", x: 10, y: 20 }], observe: false },
      ctx(),
    );
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({ action: expect.objectContaining({ dragButton: "left" }) }),
      expect.any(AbortSignal),
    );
    await driver.setHumanControl(true, "lease", ctx());
    expect(invoke).toHaveBeenLastCalledWith(
      { command: "releaseInput", buttons: ["left"] },
      expect.any(AbortSignal),
    );
  });
  it("refuses to observe a different application before prompting or capturing", async () => {
    const { driver, authorize, invoke } = setup();
    await expect(driver.observe({ ...ctx(), screenApplication: "other.App" })).rejects.toThrow(
      "application changed",
    );
    expect(authorize).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([request]) => request.command)).toEqual(["status"]);
  });
  it("refuses a focus action outside the pinned application", async () => {
    const { driver, authorize, invoke } = setup();
    await expect(
      driver.act(
        { actions: [{ kind: "focus", application: "other.App" }] },
        { ...ctx(), screenApplication: "test.App" },
      ),
    ).rejects.toThrow("application differs");
    expect(authorize).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
  it("refuses cached observations belonging to another pinned application before input", async () => {
    const { driver, invoke } = setup();
    await driver.observe({ ...ctx(), screenApplication: "test.App" });
    invoke.mockClear();
    await expect(
      driver.act(
        { actions: [{ kind: "key", key: "A" }] },
        { ...ctx(), screenApplication: "other.App" },
      ),
    ).rejects.toThrow("application changed");
    expect(invoke).not.toHaveBeenCalled();
  });
  it("rejects a capture result for a different application", async () => {
    const { driver } = setup({
      invoke: async (request: Record<string, unknown>) => ({
        screenCapture: true,
        accessibility: true,
        locked: false,
        window: request.command === "status" ? window : { ...window, application: "other.App" },
        image: Buffer.from("unrelated-image").toString("base64"),
      }),
    });
    await expect(driver.observe({ ...ctx(), screenApplication: "test.App" })).rejects.toThrow(
      "application changed",
    );
  });
});
