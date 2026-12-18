import path from "node:path";
import type { DesktopLocalAgentState } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import { app, dialog, safeStorage } from "electron";
import { appWindowTargets, desktop } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import {
  EncryptedLocalAgentStore,
  LocalAgentCoordinator,
  localAgentEncryption,
  selectLocalAgentFolder,
} from "./index.js";

let localAgentCoordinator: LocalAgentCoordinator | null = null;
let localAgentOrigin: string | null = null;
function safeOrigin(target: string): string | null {
  try {
    return new URL(target).origin;
  } catch {
    return null;
  }
}
function localAgentUnavailable(): DesktopLocalAgentState {
  return {
    status: "unavailable",
    deviceId: null,
    message: "Open the main Taskilo window to use a local agent.",
  };
}
function spaceId(value: unknown): string | null | undefined {
  if (value === null || value === undefined || typeof value === "string") return value;
  throw new Error("Invalid Space");
}
function configureLocalAgentCoordinator() {
  if (desktop.mainWindow === null || desktop.mainWindow.isDestroyed()) return null;
  const target = appWindowTargets.get(desktop.mainWindow);
  const origin = target ? safeOrigin(target) : null;
  if (!origin) return null;
  if (localAgentCoordinator && localAgentOrigin === origin) return localAgentCoordinator;
  const previous = localAgentCoordinator;
  localAgentCoordinator = null;
  localAgentOrigin = origin;
  if (previous) void bestEffort("stop previous host agent", previous.shutdown());
  const targetSession = desktop.mainWindow.webContents.session;
  localAgentCoordinator = new LocalAgentCoordinator({
    origin,
    appVersion: app.getVersion(),
    platform: process.platform,
    bridgeDataDirectory: path.join(app.getPath("userData"), "local-agent", "bridge"),
    store: new EncryptedLocalAgentStore(
      path.join(app.getPath("userData"), "local-agent", "credentials.bin"),
      localAgentEncryption(process.platform, safeStorage),
    ),
    request: (pathname, options = {}) => {
      const headers = new Headers({ accept: "application/json" });
      if (options.spaceId) headers.set("x-rakazo-space-id", options.spaceId);
      if (options.token) headers.set("authorization", `Bearer ${options.token}`);
      if (options.body !== undefined) headers.set("content-type", "application/json");
      return targetSession.fetch(new URL(pathname, origin).href, {
        method: options.method ?? "GET",
        headers,
        credentials: "include",
        redirect: "error",
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    },
    selectFolder: (grantId) => selectLocalAgentFolder(dialog, grantId),
  });
  return localAgentCoordinator;
}

export function refreshLocalAgent() {
  configureLocalAgentCoordinator();
}
export function closeLocalAgent() {
  const previous = localAgentCoordinator;
  localAgentCoordinator = null;
  localAgentOrigin = null;
  return previous?.shutdown();
}
export function registerLocalAgentIpc() {
  handleIpc(
    "desktop.localAgent.state",
    (_event, value) =>
      configureLocalAgentCoordinator()?.state(spaceId(value)) ?? localAgentUnavailable(),
  );
  handleIpc(
    "desktop.localAgent.pair",
    (_event, value) =>
      configureLocalAgentCoordinator()?.pair(spaceId(value)) ?? localAgentUnavailable(),
  );
  handleIpc(
    "desktop.localAgent.refresh",
    (_event, value) =>
      configureLocalAgentCoordinator()?.refresh(spaceId(value)) ?? localAgentUnavailable(),
  );
  handleIpc("desktop.localAgent.selectFolder", (_event, input) => {
    const coordinator = configureLocalAgentCoordinator();
    if (!coordinator) throw new Error("Local agents require the main Taskilo window");
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Error("Invalid folder request");
    const value = input as Record<string, unknown>;
    if (
      Object.keys(value).some((key) => key !== "botId" && key !== "spaceId") ||
      typeof value.botId !== "string"
    )
      throw new Error("Invalid folder request");
    return coordinator.selectFolder({ botId: value.botId, spaceId: spaceId(value.spaceId) });
  });
}
