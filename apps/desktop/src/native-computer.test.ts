import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { App, Dialog } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNativeComputer } from "./native-computer.js";

const mocks = vi.hoisted(() => ({
  driver: vi.fn(
    (_options: { authorize(input: { application: string }): Promise<boolean> }) => undefined,
  ),
  helper: vi.fn(async () => ({})),
  bridge: vi.fn(async (_options: { authorize(): Promise<boolean> }) => ({
    port: 51991,
    stop: async () => undefined,
  })),
  executor: vi.fn(),
  client: vi.fn(),
}));
vi.mock("node:module", () => ({
  createRequire: () => () => ({
    MacDesktopDriver: class {
      constructor(options: Parameters<typeof mocks.driver>[0]) {
        mocks.driver(options);
      }
      async stop() {}
    },
    invokeMacHelper: mocks.helper,
    startDesktopBridge: mocks.bridge,
    createUserComputerExecutor: mocks.executor,
    startUserDeviceClient: mocks.client,
  }),
}));
let root: string;
let app: App;
let dialog: Dialog;
let bridgeStop: ReturnType<typeof vi.fn<() => Promise<undefined>>>;
let close: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;
let computer: Awaited<ReturnType<typeof createNativeComputer>>;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
  root = await mkdtemp(path.join(tmpdir(), "taskilo-native-factory-"));
  app = { getPath: () => root, getAppPath: () => root } as unknown as App;
  dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })) } as unknown as Dialog;
  bridgeStop = vi.fn(async () => undefined);
  close = vi.fn();
  cancel = vi.fn();
  mocks.bridge.mockResolvedValue({ port: 51991, stop: bridgeStop });
  mocks.executor.mockReturnValue(async function* () {
    yield { ready: true };
  });
  mocks.client.mockReturnValue({ close, cancelAll: cancel });
});
afterEach(async () => {
  await computer?.stop();
  computer = null;
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("native paired computer composition", () => {
  it("binds the outbound identity to the existing private loopback bridge", async () => {
    computer = await createNativeComputer(app, dialog, vi.fn());
    expect(computer).not.toBeNull();
    const device = { userId: "owner_1", deviceId: "device_1", token: "a".repeat(64) };
    const callbacks = { authorize: vi.fn(async () => true), onRevoked: vi.fn() };
    const handle = computer!.connectPairedDevice("https://app.example.test", device, callbacks);
    expect(mocks.executor).toHaveBeenCalledWith({
      bridgeUrl: "http://127.0.0.1:51991",
      bridgeToken: computer!.environment.COMPUTER_HOST_TOKEN,
      origin: "https://app.example.test",
      userId: device.userId,
      deviceId: device.deviceId,
    });
    expect(mocks.client).toHaveBeenCalledWith(
      expect.objectContaining({
        serverUrl: "https://app.example.test",
        token: device.token,
        userId: device.userId,
        ...callbacks,
      }),
    );
    handle.cancelAll();
    expect(cancel).toHaveBeenCalledOnce();
    handle.close();
    expect(close).toHaveBeenCalledOnce();
    await computer!.stop();
    expect(close).toHaveBeenCalledOnce();
    expect(bridgeStop).toHaveBeenCalledOnce();
  });
  it("stops all paired clients before shutting down the bridge and rejects later pairing", async () => {
    computer = await createNativeComputer(app, dialog, vi.fn());
    const device = { userId: "owner_1", deviceId: "device_1", token: "a".repeat(64) };
    const callbacks = { authorize: vi.fn(async () => true), onRevoked: vi.fn() };
    computer!.connectPairedDevice("https://app.example.test", device, callbacks);
    computer!.connectPairedDevice("https://other.example.test", device, callbacks);
    await computer!.stop();
    expect(close).toHaveBeenCalledTimes(2);
    expect(close.mock.invocationCallOrder[1]).toBeLessThan(bridgeStop.mock.invocationCallOrder[0]!);
    expect(() =>
      computer!.connectPairedDevice("https://app.example.test", device, callbacks),
    ).toThrow("stopped");
  });
  it("retains existing native command and per-application consent", async () => {
    computer = await createNativeComputer(app, dialog, vi.fn());
    const bridgeOptions = mocks.bridge.mock.calls[0]![0];
    const driverOptions = mocks.driver.mock.calls[0]![0];
    expect(await bridgeOptions.authorize()).toBe(true);
    expect(await driverOptions.authorize({ application: "com.example.Test" })).toBe(true);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
    await computer!.requestPermissions();
    expect(mocks.helper).toHaveBeenCalledWith(
      expect.any(String),
      { command: "permissions" },
      expect.any(AbortSignal),
    );
  });
  it("degrades safely on unsupported platforms", async () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    computer = await createNativeComputer(app, dialog, vi.fn());
    expect(computer).toBeNull();
    expect(mocks.bridge).not.toHaveBeenCalled();
  });
});
