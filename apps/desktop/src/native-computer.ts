import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import type { App, Dialog } from "electron";
import { readPrivateFile, writePrivateFile } from "./main/setup/setup-store.js";
import type { UserDeviceAccessOptions } from "./user-device-access.js";

interface NativeRuntime {
  createUserComputerExecutor(options: {
    bridgeUrl: string;
    bridgeToken: string;
    origin: string;
    userId: string;
    deviceId: string;
  }): (request: unknown, signal: AbortSignal) => AsyncIterable<unknown>;
  startUserDeviceClient(options: {
    serverUrl: string;
    token: string;
    userId: string;
    authorize(request: unknown, signal: AbortSignal): Promise<boolean>;
    execute(request: unknown, signal: AbortSignal): AsyncIterable<unknown>;
    onRevoked(reason?: "session-ended" | "removed"): void;
  }): { close(): void; cancelAll(): void };
  MacDesktopDriver: new (options: {
    helperPath: string;
    authorize(scope: { application: string }): Promise<boolean>;
    onControl(active: boolean): void;
  }) => { stop(): Promise<void> };
  invokeMacHelper(
    path: string,
    request: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown>;
  startDesktopBridge(options: {
    token: string;
    port?: number;
    root: string;
    native: { stop(): Promise<void> };
    authorize(): Promise<boolean>;
  }): Promise<{ port: number; stop(): Promise<void> }>;
}

/** All grants and the runtime token live in the main process; nothing is exposed by preload. */
export async function createNativeComputer(
  app: App,
  dialog: Dialog,
  onControl: (active: boolean) => void,
) {
  if (process.platform !== "darwin") return null;
  const require = createRequire(import.meta.url);
  const runtime = require("./native/runtime.cjs") as NativeRuntime;
  const helperPath = path
    .join(app.getAppPath(), "dist/native/taskilo-computer")
    .replace("app.asar/", "app.asar.unpacked/");
  const native = new runtime.MacDesktopDriver({
    helperPath,
    authorize: async ({ application }) => {
      const result = await dialog.showMessageBox({
        type: "question",
        message: `Allow Taskilo to control ${application}?`,
        detail:
          "Taskilo can capture this application's window and send input. Access lasts until you stop Mac control or quit Taskilo.",
        buttons: ["Cancel", "Allow"],
        defaultId: 0,
        cancelId: 0,
      });
      return result.response === 1;
    },
    onControl,
  });
  const configPath = path.join(app.getPath("userData"), "native-runtime.json");
  let saved: { token?: string; port?: number } = {};
  try {
    saved = JSON.parse((await readPrivateFile(configPath, 1024)) ?? "{}");
  } catch {
    /* A malformed private config creates a new runtime identity. */
  }
  const token =
    typeof saved.token === "string" && /^[a-f0-9]{64}$/.test(saved.token)
      ? saved.token
      : randomBytes(32).toString("hex");
  const port =
    Number.isInteger(saved.port) && saved.port! >= 1024 && saved.port! <= 65535
      ? saved.port
      : undefined;
  const bridge = await runtime.startDesktopBridge({
    native,
    token,
    port,
    root: path.join(app.getPath("userData"), "computers"),
    authorize: async () =>
      (
        await dialog.showMessageBox({
          type: "warning",
          message: "Allow tasks to use this Mac?",
          detail:
            "Tasks can run commands as your macOS user. Application control also requires your consent. Use a Taskilo computer for work that needs isolation.",
          buttons: ["Cancel", "Allow"],
          defaultId: 0,
          cancelId: 0,
        })
      ).response === 1,
  });
  await writePrivateFile(configPath, JSON.stringify({ token, port: bridge.port }));
  let stopped = false;
  const clients = new Set<{ close(): void; cancelAll(): void }>();
  const connectPairedDevice = (
    origin: string,
    device: Parameters<UserDeviceAccessOptions["connect"]>[0],
    events: Parameters<UserDeviceAccessOptions["connect"]>[1],
  ) => {
    if (stopped) throw new Error("Computer control stopped");
    const execute = runtime.createUserComputerExecutor({
      bridgeUrl: `http://127.0.0.1:${bridge.port}`,
      bridgeToken: token,
      origin,
      userId: device.userId,
      deviceId: device.deviceId,
    });
    const client = runtime.startUserDeviceClient({
      serverUrl: origin,
      token: device.token,
      userId: device.userId,
      execute,
      ...events,
    });
    const handle = {
      close() {
        clients.delete(handle);
        client.close();
      },
      cancelAll() {
        client.cancelAll();
      },
    };
    clients.add(handle);
    return handle;
  };
  return {
    connectPairedDevice,
    environment: {
      COMPUTER_HOST_URL: `http://host.docker.internal:${bridge.port}`,
      COMPUTER_HOST_TOKEN: token,
    },
    requestPermissions: () =>
      runtime.invokeMacHelper(helperPath, { command: "permissions" }, AbortSignal.timeout(30_000)),
    stop: async () => {
      stopped = true;
      for (const client of [...clients]) client.close();
      await bridge.stop();
    },
  };
}
