import { UI_LOCALES } from "@rakazo/i18n";
import { afterEach, expect, it, vi } from "vitest";
import { installPluralRules, pluralCategory } from "./i18n/plural-rules";

afterEach(() => vi.unstubAllGlobals());
it("matches the host cardinal rules for supported integer counts", () => {
  for (const locale of UI_LOCALES) {
    const real = new Intl.PluralRules(locale);
    for (const n of [0, 1, 2, 3, 4, 5, 10, 11, 12, 14, 21, 22, 100, 101, 102, 112, -2, 1_000_000]) {
      expect(pluralCategory(locale, n), `${locale}:${n}`).toBe(real.select(n));
    }
  }
});
it("preserves a host implementation and fills in missing Hermes rules", () => {
  const original = Intl.PluralRules;
  installPluralRules();
  expect(Intl.PluralRules).toBe(original);
  vi.stubGlobal("Intl", { ...Intl, PluralRules: undefined });
  installPluralRules();
  expect(new Intl.PluralRules("pl").select(22)).toBe("few");
  expect(new Intl.PluralRules("he").select(2)).toBe("two");
  expect(new Intl.PluralRules("en", { type: "ordinal" }).select(1)).toBe("other");
  expect(new Intl.PluralRules("ru").select(1.5)).toBe("other");
});
