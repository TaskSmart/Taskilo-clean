import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@rakazo/core/test-async";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readUiLocale, writeUiLocale } from "../locale-store.js";
import {
  CATALOGS,
  createLocaleHandler,
  createSetupLocaleHandler,
  desktopLocale,
  desktopMessages,
  errorDetail,
  resolveDesktopLocale,
  startDesktopLocale,
  t,
  withDetail,
} from "./i18n.js";

import { ES_MESSAGES } from "./locales/es.js";

import { PL_MESSAGES } from "./locales/pl.js";

import { TH_MESSAGES } from "./locales/th.js";

const srcDir = path.resolve(import.meta.dirname, "..");

/** Product and vendor names the setup page shows as they are. */
const UNTRANSLATED = new Set([
  "Taskilo",
  "Taskilo Cloud",
  "Docker Desktop",
  "OrbStack",
  "Docker Engine",
  "https://taskilo.example.com",
]);

/** Literal `t("…")` ids; the formatter keeps every string double-quoted. */
function translationIds(source: string): string[] {
  return [...source.matchAll(/\bt\(\s*("(?:\\.|[^"\\])*")/g)].map(
    (match) => JSON.parse(match[1] ?? '""') as string,
  );
}

/** What setup.js translates in setup.html: its text and its title, aria-label and placeholder attributes. */
function setupPageStrings(): string[] {
  const html = readFileSync(path.join(srcDir, "setup-renderer/setup.html"), "utf8");
  const text = [...html.matchAll(/>([^<>]*)</g)].map((match) => match[1]?.trim() ?? "");
  const attributes = [...html.matchAll(/\s(?:title|aria-label|placeholder)="([^"]*)"/g)].map(
    (match) => match[1] ?? "",
  );
  return [...text, ...attributes].filter((value) => value !== "" && !UNTRANSLATED.has(value));
}

function placeholders(message: string): string[] {
  return [...message.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? "").sort();
}

/** The handler never reads its caller: `handleIpc` has already checked who is calling. */
const event = null;

afterEach(() => {
  startDesktopLocale(null);
});

describe("desktop language", () => {
  it("supplies only read-only setup translations to the bundled document before paint", () => {
    const { event, target } = appFrame("file:///app/setup.html#advanced");
    target.url = "file:///app/setup.html";
    startDesktopLocale("he");
    const handle = createSetupLocaleHandler(() => target);
    const locale = handle(event);
    expect(locale && Object.keys(locale).sort()).toEqual(["dir", "lang", "messages"]);
    expect(locale).toEqual({ lang: "he", dir: "rtl", messages: CATALOGS.he });
    expect(desktopLocale()).toBe("he");
    startDesktopLocale("es");
    expect(handle(event)).toEqual({ lang: "es", dir: "ltr", messages: CATALOGS.es });
  });

  it("refuses setup translation reads from subframes, other documents and other windows", () => {
    const { event, target } = appFrame("file:///app/setup.html");
    target.url = "file:///app/setup.html";
    const handle = createSetupLocaleHandler(() => target);
    expect(handle({ ...event, sender: {} as WebContents })).toBeNull();
    expect(
      handle({ ...event, senderFrame: { url: target.url } as IpcMainInvokeEvent["senderFrame"] }),
    ).toBeNull();
    for (const url of [
      "file:///app/other.html",
      "file:///other/setup.html",
      "file:///app/setup.html?other-document",
      "https://app.example.com/setup.html",
      "about:blank",
    ]) {
      Object.assign(event.senderFrame!, { url });
      expect(handle(event)).toBeNull();
    }
    Object.assign(event.senderFrame!, { url: target.url });
    vi.spyOn(target.webContents, "isDestroyed").mockReturnValue(true);
    expect(handle(event)).toBeNull();
    expect(createSetupLocaleHandler(() => null)(event)).toBeNull();
    const remote = appFrame("https://app.example.com");
    expect(createSetupLocaleHandler(() => remote.target)(remote.event)).toBeNull();
  });

  it.each([
    [null, "en"],
    ["es-419", "es"],
    ["es_ES", "es"],
    ["am-ET", "am"],
    ["pl-PL", "pl"],
    ["pl_PL", "pl"],
    ["th-TH", "th"],
    ["it-IT", "en"],
    ["de-DE", "de"],
    ["fr-CA", "fr"],
    ["he-IL", "he"],
    ["iw-IL", "he"],
    ["hi-IN", "hi"],
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["nl-NL", "nl"],
    ["pt-PT", "pt-BR"],
    ["ru-RU", "ru"],
    ["tr-TR", "tr"],
    ["zh-Hans-TW", "zh-CN"],
    ["zh-Hant-CN", "zh-TW"],
    ["zh_HK", "zh-TW"],
  ] as const)("resolves the reported language %s to %s", (reported, expected) => {
    expect(resolveDesktopLocale(reported)).toBe(expected);
  });

  it("starts in the saved language, ignoring a saved value that is not a language tag", () => {
    expect(startDesktopLocale("es-MX")).toBe("es");
    expect(t("Check for Updates…")).toBe("Buscar actualizaciones…");
    expect(t("Quit {name}", { name: "Taskilo" })).toBe("Salir de Taskilo");
    expect(desktopMessages()).toBe(ES_MESSAGES);
    expect(startDesktopLocale("es; rm -rf /")).toBe("en");
    expect(t("Check for Updates…")).toBe("Check for Updates…");
    expect(desktopMessages()).toEqual({});
  });

  it("uses the Polish catalog at startup and interpolates native messages", () => {
    expect(startDesktopLocale("pl-PL")).toBe("pl");
    expect(desktopMessages()).toBe(PL_MESSAGES);
    expect(t("Check for Updates…")).toBe("Sprawdź aktualizacje…");
    expect(t("Quit {name}", { name: "Taskilo" })).toBe("Zakończ Taskilo");
  });

  it("uses the Thai catalog at startup and interpolates native messages", () => {
    expect(startDesktopLocale("th-TH")).toBe("th");
    expect(desktopMessages()).toBe(TH_MESSAGES);
    expect(t("Check for Updates…")).toBe("ตรวจสอบการอัปเดต…");
    expect(t("Taskilo {version} is ready to install.", { version: "1.2.0" })).toBe(
      "Taskilo 1.2.0 พร้อมติดตั้งแล้ว",
    );
  });

  it("saves a language the app window reports and rebuilds the menus when it changes", async () => {
    startDesktopLocale(null);
    const save = vi.fn(async () => undefined);
    const onChange = vi.fn();
    const handle = createLocaleHandler(save, onChange);
    await handle(event, "es");
    expect(desktopLocale()).toBe("es");
    expect(save).toHaveBeenLastCalledWith("es");
    expect(onChange).toHaveBeenCalledTimes(1);
    // Another regional Spanish is still Spanish: saved for the next launch, menus unchanged.
    await handle(event, "es-MX");
    expect(save).toHaveBeenLastCalledWith("es-MX");
    expect(onChange).toHaveBeenCalledTimes(1);
    // Every launch reports again; an unchanged language writes nothing.
    await handle(event, "es-MX");
    expect(save).toHaveBeenCalledTimes(2);
    await handle(event, "it");
    expect(desktopLocale()).toBe("en");
    expect(save).toHaveBeenLastCalledWith("it");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("refuses reports that are not language tags", async () => {
    startDesktopLocale(null);
    const save = vi.fn(async () => undefined);
    const onChange = vi.fn();
    const handle = createLocaleHandler(save, onChange);
    for (const value of [3, null, {}, "", "e", "es-", "../es", "es\nde", "x".repeat(36), "es;de"])
      await handle(event, value);
    expect(save).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(desktopLocale()).toBe("en");
  });

  it("keeps error messages English for reports and shows their translated detail", () => {
    startDesktopLocale("es");
    const error = withDetail(new Error("Page failed to load."), t("Page failed to load."));
    expect(error.message).toBe("Page failed to load.");
    expect(errorDetail(error)).toBe(ES_MESSAGES["Page failed to load."]);
    expect(errorDetail(new Error("plain"))).toBeUndefined();
    expect(errorDetail(null)).toBeUndefined();
  });

  it("keeps the last report when an earlier save finishes later", async () => {
    startDesktopLocale(null);
    const saved: string[] = [];
    const firstWrite = deferred();
    const save = vi.fn(async (locale: string) => {
      if (locale === "es") await firstWrite.promise;
      saved.push(locale);
    });
    const handle = createLocaleHandler(save, () => undefined);
    const first = handle(event, "es");
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith("es"));
    const second = handle(event, "en");
    firstWrite.resolve();
    await Promise.all([first, second]);
    expect(saved).toEqual(["es", "en"]);
    expect(desktopLocale()).toBe("en");
  });

  it("saves the same language again after a failed save", async () => {
    startDesktopLocale(null);
    const save = vi
      .fn(async (_locale: string) => undefined)
      .mockRejectedValueOnce(new Error("disk full"));
    const handle = createLocaleHandler(save, () => undefined);
    await handle(event, "es");
    await handle(event, "es");
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("skips writing a report a later one already replaced", async () => {
    startDesktopLocale(null);
    const save = vi.fn(async (_locale: string) => undefined);
    const handle = createLocaleHandler(save, () => undefined);
    await Promise.all(["es", "en", "es", "en"].map((locale) => handle(event, locale)));
    expect(save).not.toHaveBeenCalledWith("es");
    expect(save).toHaveBeenLastCalledWith("en");
  });

  it.each(["es-AR", "pl-PL"])(
    "opens the next launch in the reported language %s",
    async (locale) => {
      const userData = await mkdtemp(path.join(tmpdir(), "rakazo-locale-"));
      try {
        await expect(readUiLocale(userData)).resolves.toBeNull();
        const handle = createLocaleHandler(
          (locale) => writeUiLocale(userData, locale),
          () => undefined,
        );
        startDesktopLocale(await readUiLocale(userData));
        await handle(event, locale);
        startDesktopLocale(null);
        expect(startDesktopLocale(await readUiLocale(userData))).toBe(locale.split("-")[0]);
      } finally {
        await rm(userData, { recursive: true, force: true });
      }
    },
  );
});

describe.each(Object.entries(CATALOGS))(
  "%s catalog",
  (_locale, catalog: Readonly<Record<string, string>>) => {
    it("keeps every placeholder and leaves no entry empty", () => {
      const empty = Object.entries(catalog).filter(([, value]) => !value.trim());
      const mismatched = Object.entries(catalog).filter(
        ([id, value]) => JSON.stringify(placeholders(id)) !== JSON.stringify(placeholders(value)),
      );
      expect(empty).toEqual([]);
      expect(mismatched).toEqual([]);
    });

    it("keeps the source product identity in every catalog", () => {
      expect(JSON.stringify(catalog)).not.toContain("Rakazo");
      expect(catalog["Check for Updates…"]).toBeTruthy();
    });

    it("translates every desktop t() id and setup page string, and nothing else", () => {
      const ids = new Set(setupPageStrings());
      for (const file of readdirSync(srcDir, { recursive: true, encoding: "utf8" })) {
        if (!/\.(ts|js|cjs)$/.test(file) || file.endsWith(".test.ts")) continue;
        if (file.includes("locales")) continue;
        for (const id of translationIds(readFileSync(path.join(srcDir, file), "utf8"))) ids.add(id);
      }
      const missing = [...ids].filter((id) => !catalog[id]?.trim()).sort();
      const unused = Object.keys(catalog)
        .filter((id) => !ids.has(id))
        .sort();
      expect(missing).toEqual([]);
      expect(unused).toEqual([]);
    });
  },
);

function appFrame(url = "https://app.example.com/bots") {
  const frame = { url };
  const contents = { mainFrame: frame, isDestroyed: () => false } as unknown as WebContents;
  const event = { sender: contents, senderFrame: frame } as IpcMainInvokeEvent;
  return { event, target: { webContents: contents, url: "https://app.example.com" } };
}
