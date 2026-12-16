import { afterEach, describe, expect, it, vi } from "vitest";

import { persistUiLocale, resolveUiLocale, UI_LOCALE_STORAGE_KEY } from "./ui-locale";

describe("resolveUiLocale", () => {
  it("prefers the saved choice over the deployment default", () => {
    expect(
      resolveUiLocale({
        stored: "ko",
        envDefault: "de",
      }),
    ).toBe("ko");
  });

  it("uses the deployment default when there is no saved choice", () => {
    expect(
      resolveUiLocale({
        stored: null,
        env: { VITE_DEFAULT_UI_LOCALE: " pl-PL " },
      }),
    ).toBe("pl");
  });

  it("starts in English in a Spanish browser without a saved or deployment language", () => {
    vi.stubGlobal("navigator", { language: "es-ES", languages: ["es-ES"] });
    try {
      expect(resolveUiLocale({ stored: null, envDefault: null })).toBe("en");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads localStorage via the storage helper", () => {
    const storage = {
      getItem: (key: string) => (key === UI_LOCALE_STORAGE_KEY ? "de" : null),
    };
    expect(resolveUiLocale({ storage, envDefault: null })).toBe("de");
  });
});

describe("blocked storage", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  it("falls back to English and skips saving when reading storage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Access is denied for this document.", "SecurityError");
      },
    });
    expect(resolveUiLocale({ envDefault: null })).toBe("en");
    expect(() => persistUiLocale("de")).not.toThrow();
  });
});

describe("persistUiLocale", () => {
  it("writes the storage key", () => {
    const store = new Map<string, string>();
    persistUiLocale("ko", {
      setItem: (key, value) => {
        store.set(key, value);
      },
    });
    expect(store.get(UI_LOCALE_STORAGE_KEY)).toBe("ko");
  });
});
