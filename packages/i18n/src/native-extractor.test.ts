import type { ExtractedMessage, ExtractorCtx } from "@lingui/conf";
import { expect, it } from "vitest";
import { generateMessageId } from "./message-id.js";
import { nativeExtractor } from "./native-extractor.js";

it("extracts native source literals with the same IDs as runtime translation", async () => {
  const messages: ExtractedMessage[] = [];
  const code = `t("Account"); t('Delete {name}?', { name }); t(\`Language\`); t(dynamic); t(flag ? "a" : "b");`;
  expect(nativeExtractor.match("apps/mobile/components/composer.tsx")).toBe(true);
  expect(nativeExtractor.match("/repo/apps/web/src/page.tsx")).toBe(false);
  if (!("extract" in nativeExtractor)) throw new Error("Expected per-file extractor");
  await nativeExtractor.extract(
    "apps/mobile/components/composer.tsx",
    code,
    (message) => messages.push(message),
    {} as ExtractorCtx,
  );
  expect(messages.map((message) => message.message)).toEqual([
    "Account",
    "Delete {name}?",
    "Language",
  ]);
  expect(messages.map((message) => message.id)).toEqual(
    ["Account", "Delete {name}?", "Language"].map((message) => generateMessageId(message)),
  );
});
