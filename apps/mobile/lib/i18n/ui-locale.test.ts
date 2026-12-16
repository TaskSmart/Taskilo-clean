import { AppLocaleSchema } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { resolveUiLocale, UI_LOCALES } from "./ui-locale";

describe("UI_LOCALES", () => {
  it("offers every locale with a mobile catalog", () => {
    expect(UI_LOCALES).toEqual(AppLocaleSchema.options);
  });
});

describe("resolveUiLocale", () => {
  it("prefers the saved choice over the deployment default", () => {
    expect(resolveUiLocale({ stored: "zh-TW", envDefault: "en" })).toBe("zh-TW");
  });
  it("uses the deployment default when there is no saved choice", () => {
    expect(resolveUiLocale({ envDefault: "pl-PL" })).toBe("pl");
  });
  it("defaults to English", () => {
    expect(resolveUiLocale()).toBe("en");
  });
});
