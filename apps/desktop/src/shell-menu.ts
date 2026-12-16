import type { DesktopMenuCommand } from "@rakazo/contracts";
import { t } from "./main/i18n.js";

/** Commands go only to the main app window, never setup or authentication popups. */
export function shellMenus(
  send: (command: DesktopMenuCommand, window: Electron.BaseWindow | undefined) => void,
  platform = process.platform,
) {
  const command = (
    label: string,
    accelerator: string,
    name: DesktopMenuCommand,
  ): Electron.MenuItemConstructorOptions => ({
    label: t(label),
    accelerator,
    click: (_item, window) => send(name, window),
  });
  const isMac = platform === "darwin";
  return {
    file: [
      command("New…", "CmdOrCtrl+N", "new"),
      command("New Group Chat", "CmdOrCtrl+Shift+N", "new-group"),
      command("Connect Apps…", "CmdOrCtrl+Shift+M", "integrations"),
    ],
    edit: {
      label: t("Edit"),
      submenu: [
        { role: "undo", label: t("Undo") },
        { role: "redo", label: t("Redo") },
        { type: "separator" },
        { role: "cut", label: t("Cut") },
        { role: "copy", label: t("Copy") },
        { role: "paste", label: t("Paste") },
        ...(isMac
          ? [{ role: "pasteAndMatchStyle", label: t("Paste and Match Style") } as const]
          : []),
        { role: "delete", label: t("Delete") },
        { role: "selectAll", label: t("Select All") },
        { type: "separator" },
        command("Find…", "CmdOrCtrl+F", "find"),
        command("Search Bots…", "CmdOrCtrl+Shift+F", "search"),
        ...(isMac
          ? ([
              { type: "separator" },
              {
                label: t("Speech"),
                submenu: [
                  { role: "startSpeaking", label: t("Start Speaking") },
                  { role: "stopSpeaking", label: t("Stop Speaking") },
                ],
              },
            ] as Electron.MenuItemConstructorOptions[])
          : []),
      ],
    } as Electron.MenuItemConstructorOptions,
    view: [
      command("Toggle Sidebar", "CmdOrCtrl+B", "toggle-sidebar"),
      command("Chat Details", "CmdOrCtrl+Shift+,", "chat-panel"),
      { type: "separator" } as const,
    ],
    window: {
      label: t("Window"),
      ...(isMac ? { role: "window" as const } : {}),
      submenu: [
        { role: "minimize", label: t("Minimize") },
        { role: "zoom", label: t("Zoom") },
        { role: "close", label: isMac ? t("Close Window") : t("Close") },
        ...(isMac
          ? ([{ type: "separator" }, { role: "front", label: t("Bring All to Front") }] as const)
          : []),
      ],
    } as Electron.MenuItemConstructorOptions,
    go: {
      label: t("Go"),
      submenu: [
        command("Back", isMac ? "Cmd+[" : "Alt+Left", "back"),
        command("Forward", isMac ? "Cmd+]" : "Alt+Right", "forward"),
        { type: "separator" },
        command("Next Bot", "Ctrl+Tab", "next-bot"),
        command("Previous Bot", "Ctrl+Shift+Tab", "previous-bot"),
        { type: "separator" },
        command("Command Menu…", "CmdOrCtrl+K", "command-menu"),
      ],
    } as Electron.MenuItemConstructorOptions,
    help: {
      label: t("Help"),
      role: "help",
      submenu: [command("Keyboard Shortcuts", "CmdOrCtrl+/", "shortcuts")],
    } as Electron.MenuItemConstructorOptions,
  };
}
