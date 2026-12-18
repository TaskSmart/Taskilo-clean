export const UI_LOCALES = [
  "en",
  "de",
  "ko",
  "tr",
  "hi",
  "pt-BR",
  "zh-CN",
  "es",
  "ru",
  "fr",
  "zh-TW",
  "he",
  "nl",
  "ja",
  "pl",
  "th",
  "am",
] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
/** Decorative flags for the language menu. The locale code controls translation. */
export const UI_LOCALE_FLAGS: Record<UiLocale, string> = {
  en: "🇬🇧",
  de: "🇩🇪",
  ko: "🇰🇷",
  tr: "🇹🇷",
  hi: "🇮🇳",
  "pt-BR": "🇧🇷",
  "zh-CN": "🇨🇳",
  es: "🇪🇸",
  ru: "🇷🇺",
  fr: "🇫🇷",
  "zh-TW": "🇹🇼",
  he: "🇮🇱",
  nl: "🇳🇱",
  ja: "🇯🇵",
  pl: "🇵🇱",
  th: "🇹🇭",
  am: "🇪🇹",
};
export const UI_LOCALE_LABELS: Record<UiLocale, string> = {
  en: "English",
  de: "Deutsch",
  ko: "한국어",
  tr: "Türkçe",
  hi: "हिन्दी",
  "pt-BR": "Português (Brasil)",
  "zh-CN": "简体中文",
  es: "Español",
  ru: "Русский",
  fr: "Français",
  "zh-TW": "繁體中文",
  he: "עברית",
  nl: "Nederlands",
  ja: "日本語",
  pl: "Polski",
  th: "ไทย",
  am: "አማርኛ",
};
export function isUiLocale(value: string | null | undefined): value is UiLocale {
  return typeof value === "string" && (UI_LOCALES as readonly string[]).includes(value);
}
/** Explicit Chinese script takes precedence over region; legacy iw denotes Hebrew. */
export function normalizeUiLocale(raw: string | null | undefined): UiLocale {
  if (!raw?.trim()) return "en";
  const normalized = raw.trim().toLowerCase().replace(/_/g, "-");
  const [language, scriptOrRegion] = normalized.split("-");
  if (language === "pt") return "pt-BR";
  if (language === "iw") return "he";
  if (language === "zh") {
    return ["hant", "tw", "hk", "mo"].includes(scriptOrRegion ?? "") ? "zh-TW" : "zh-CN";
  }
  return isUiLocale(language) ? language : "en";
}
