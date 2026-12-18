import { afterEach, describe, expect, it, vi } from "vitest";
import { startDesktopLocale } from "./main/i18n.js";
import { shellMenus } from "./shell-menu.js";

afterEach(() => startDesktopLocale(null));

describe("desktop shell menus", () => {
  it("translates explicit editing roles and navigation without changing commands", () => {
    startDesktopLocale("es");
    const send = vi.fn();
    const menus = shellMenus(send, "darwin");
    const edit = menus.edit.submenu as Electron.MenuItemConstructorOptions[];
    expect(menus.edit.label).toBe("Edición");
    expect(edit.find((item) => item.role === "copy")?.label).toBe("Copiar");
    expect(menus.window.label).toBe("Ventana");
    const find = edit.find((item) => item.accelerator === "CmdOrCtrl+F");
    expect(find?.label).toBe("Buscar…");
    find?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(send).toHaveBeenCalledWith("find", undefined);
    const speech = edit.find((item) => Array.isArray(item.submenu));
    expect(speech?.submenu).toEqual([
      { role: "startSpeaking", label: "Iniciar locución" },
      { role: "stopSpeaking", label: "Detener locución" },
    ]);
  });
  it.each(["darwin", "win32", "linux"] as const)(
    "retains native editing and sends app commands on %s",
    (platform) => {
      const send = vi.fn();
      const menus = shellMenus(send, platform);
      const edit = menus.edit.submenu as Electron.MenuItemConstructorOptions[];
      expect(edit.map((item) => item.role)).toEqual(
        expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll"]),
      );
      const find = edit.find((item) => item.accelerator === "CmdOrCtrl+F");
      const window = {} as Electron.BrowserWindow;
      find?.click?.({} as Electron.MenuItem, window, {} as Electron.KeyboardEvent);
      expect(send).toHaveBeenCalledWith("find", window);
      expect((menus.go.submenu as Electron.MenuItemConstructorOptions[])[0]?.accelerator).toBe(
        platform === "darwin" ? "Cmd+[" : "Alt+Left",
      );
    },
  );
});
