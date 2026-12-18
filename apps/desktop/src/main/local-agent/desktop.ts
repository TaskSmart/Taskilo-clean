import type { App, Dialog, Event } from "electron";
import type { LocalAgentHostBridge } from "./bridge.js";
import type { FolderGrant } from "./folders.js";
import { createFolderGrant } from "./folders.js";

/** Main-process composition only. The caller stores the result with its authenticated scope. */
export async function selectLocalAgentFolder(
  dialog: Dialog,
  grantId: string,
): Promise<FolderGrant | null> {
  const selection = await dialog.showOpenDialog({
    properties: ["openDirectory", "dontAddToRecent"],
  });
  if (selection.canceled) return null;
  if (selection.filePaths.length !== 1 || !selection.filePaths[0])
    throw new Error("Select one working folder");
  return createFolderGrant(grantId, selection.filePaths[0]);
}

/** Keep Electron alive until cancellation has finished; never leave ordinary quit racing a tool. */
export function attachLocalAgentShutdown(app: App, bridge: LocalAgentHostBridge): () => void {
  let quitting = false;
  let drained = false;
  const beforeQuit = (event: Event) => {
    if (drained) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    const quit = () => {
      drained = true;
      app.quit();
    };
    void bridge.shutdown().then(quit, quit);
  };
  app.on("before-quit", beforeQuit);
  return () => app.removeListener("before-quit", beforeQuit);
}
