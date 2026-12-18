import { fileURLToPath } from "node:url";
import { createBabelExtractor } from "@lingui/cli/api/extractors/babel";
import { defineConfig } from "@lingui/conf";
import { formatter } from "@lingui/format-po";
import { UI_LOCALES } from "./src/locale";
import { nativeExtractor } from "./src/native-extractor";

export default defineConfig({
  rootDir: fileURLToPath(new URL("../../", import.meta.url)),
  sourceLocale: "en",
  locales: [...UI_LOCALES],
  catalogs: [
    {
      path: "<rootDir>/packages/i18n/locales/{locale}/messages",
      include: [
        "<rootDir>/apps/web/src",
        "<rootDir>/apps/mobile/app",
        "<rootDir>/apps/mobile/components",
        "<rootDir>/apps/mobile/lib",
      ],
      exclude: ["**/locales/**", "**/catalogs/**", "**/*.test.*"],
    },
  ],
  extractors: [nativeExtractor, createBabelExtractor()],
  compileNamespace: "es",
  format: formatter({ lineNumbers: false }),
});
