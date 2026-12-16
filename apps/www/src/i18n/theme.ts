import type { Locale } from "./locales.js";

const themeLabels = {
  en: ["Color theme", "System", "Light", "Dark"],
  de: ["Farbschema", "System", "Hell", "Dunkel"],
  ko: ["색상 테마", "시스템", "라이트", "다크"],
  zh: ["颜色主题", "跟随系统", "浅色", "深色"],
  ja: ["カラーテーマ", "システムに合わせる", "ライト", "ダーク"],
  es: ["Tema de color", "Sistema", "Claro", "Oscuro"],
  fr: ["Thème de couleur", "Système", "Clair", "Sombre"],
  "pt-br": ["Tema de cores", "Sistema", "Claro", "Escuro"],
  nl: ["Kleurthema", "Systeem", "Licht", "Donker"],
  ru: ["Цветовая тема", "Системная", "Светлая", "Тёмная"],
  tr: ["Renk teması", "Sistem", "Açık", "Koyu"],
  he: ["ערכת צבעים", "לפי המערכת", "בהירה", "כהה"],
  hi: ["रंग थीम", "सिस्टम", "हल्की", "गहरी"],
  "zh-tw": ["色彩主題", "跟隨系統", "淺色", "深色"],
  pl: ["Motyw kolorystyczny", "Systemowy", "Jasny", "Ciemny"],
  am: ["የቀለም ገጽታ", "የስርዓት ቅንብር", "ብርሃናማ", "ጨለማ"],
} satisfies Record<Locale, readonly [string, string, string, string]>;

export function getThemeCopy(locale: Locale) {
  const [label, system, light, dark] = themeLabels[locale];
  return { label, system, light, dark };
}
