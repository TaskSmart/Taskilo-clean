import { mkdir } from "node:fs/promises";
import path from "node:path";
import { isLanguageTag } from "./main/i18n.js";
import { readPrivateFile, writePrivateFile } from "./main/setup/setup-store.js";

const LOCALE_FILE = "desktop-locale.json";

/** Preferences are separate from the server settings and never contain credentials. */
export async function readUiLocale(userDataDir: string): Promise<string | null> {
  const raw = await readPrivateFile(path.join(userDataDir, LOCALE_FILE), 128);
  try {
    const locale: unknown = raw === null ? null : JSON.parse(raw);
    return isLanguageTag(locale) ? locale : null;
  } catch {
    return null;
  }
}

export async function writeUiLocale(userDataDir: string, locale: string): Promise<void> {
  if (!isLanguageTag(locale)) throw new Error("Invalid language tag.");
  await mkdir(userDataDir, { recursive: true });
  await writePrivateFile(path.join(userDataDir, LOCALE_FILE), `${JSON.stringify(locale)}\n`);
}
