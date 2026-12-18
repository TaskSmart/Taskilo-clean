import { polishPluralCategory } from "@rakazo/core";

/** The plural category of a whole number, for the languages mobile ships. */
export function pluralCategory(locale: string, value: number): Intl.LDMLPluralRule {
  const count = Math.abs(value);
  const language = locale.split("-")[0];
  if (language === "zh" || language === "ja" || language === "ko" || language === "th")
    return "other";
  if (
    count &&
    count % 1_000_000 === 0 &&
    (language === "fr" || language === "pt" || language === "es")
  )
    return "many";
  // These languages use the cardinal "one" category for both 0 and 1.
  if (language === "am" || language === "fr" || language === "pt" || language === "hi")
    return count <= 1 ? "one" : "other";
  if (language === "he") return count === 1 ? "one" : count === 2 ? "two" : "other";
  if (language === "pl") return polishPluralCategory(count);
  if (language === "ru") {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    return "many";
  }
  return count === 1 ? "one" : "other";
}

/** Shipped messages use cardinal integer counts; unsupported fractions/ordinals use other. */
export function installPluralRules(): void {
  if (typeof Intl.PluralRules === "function") return;
  class PluralRules {
    readonly #locale: string;
    readonly #ordinal: boolean;
    constructor(
      locales?: string | readonly string[],
      options?: {
        type?: string;
      },
    ) {
      this.#locale = (Array.isArray(locales) ? locales[0] : locales) ?? "en";
      this.#ordinal = options?.type === "ordinal";
    }
    select(count: number): Intl.LDMLPluralRule {
      return this.#ordinal || !Number.isInteger(count)
        ? "other"
        : pluralCategory(this.#locale, count);
    }
  }
  (
    Intl as {
      PluralRules: unknown;
    }
  ).PluralRules = PluralRules;
}
