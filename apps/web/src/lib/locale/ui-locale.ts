import type { UiLocale } from "@rakazo/i18n";
import { normalizeUiLocale } from "@rakazo/i18n";
import { readableLocalStorage } from "../preferences/stored-preference";

export type { UiLocale } from "@rakazo/i18n";
export { isUiLocale, normalizeUiLocale, UI_LOCALE_LABELS, UI_LOCALES } from "@rakazo/i18n";
export const UI_LOCALE_STORAGE_KEY = "rakazo.uiLocale";

function readStoredLocale(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(UI_LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function readEnvDefault(env: { VITE_DEFAULT_UI_LOCALE?: string } | undefined): string | null {
  const value = env?.VITE_DEFAULT_UI_LOCALE;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export type ResolveUiLocaleOptions = {
  stored?: string | null;
  envDefault?: string | null;
  storage?: Pick<Storage, "getItem"> | null;
  env?: { VITE_DEFAULT_UI_LOCALE?: string };
};

/** Order: saved choice (`localStorage`) → `VITE_DEFAULT_UI_LOCALE` → English. */
export function resolveUiLocale(options: ResolveUiLocaleOptions = {}): UiLocale {
  const stored =
    options.stored !== undefined
      ? options.stored
      : readStoredLocale(options.storage ?? readableLocalStorage());
  if (stored) return normalizeUiLocale(stored);
  const envDefault =
    options.envDefault !== undefined
      ? options.envDefault
      : readEnvDefault(
          options.env ??
            (typeof import.meta !== "undefined"
              ? {
                  VITE_DEFAULT_UI_LOCALE: (import.meta as ImportMeta).env?.VITE_DEFAULT_UI_LOCALE,
                }
              : undefined),
        );
  return normalizeUiLocale(envDefault);
}

export function persistUiLocale(
  locale: UiLocale,
  storage: Pick<Storage, "setItem"> | null = readableLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(UI_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore quota / private-mode failures; in-memory locale still applies.
  }
}
