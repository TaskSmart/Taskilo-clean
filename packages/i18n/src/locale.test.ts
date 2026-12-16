import { describe, expect, it } from "vitest";
import { normalizeUiLocale, UI_LOCALE_LABELS, UI_LOCALES } from "./locale.js";

describe("shared language registry", () => {
  it("keeps picker labels complete and supports language, region and script tags", () => {
    expect(Object.keys(UI_LOCALE_LABELS).sort()).toEqual([...UI_LOCALES].sort());
    for (const locale of UI_LOCALES) expect(normalizeUiLocale(locale)).toBe(locale);
    for (const [tag, locale] of [
      ["iw_IL", "he"],
      ["zh_Hant_HK", "zh-TW"],
      ["zh-Hans-TW", "zh-CN"],
      ["zh-HK", "zh-TW"],
      ["pt-PT", "pt-BR"],
      ["nl-BE", "nl"],
      ["ja-JP", "ja"],
      ["PL-pl", "pl"],
      ["am-ET", "am"],
      ["unknown", "en"],
    ]) {
      expect(normalizeUiLocale(tag)).toBe(locale);
    }
  });
});
