import { parse } from "@babel/parser";
import type { ExtractorType } from "@lingui/conf";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";

export const nativeExtractor: ExtractorType = {
  match: (filename) =>
    /(?:^|[/\\])apps[/\\]mobile[/\\]/.test(filename) && /\.[jt]sx?$/.test(filename),
  extract(filename, code, onMessageExtracted) {
    const source = parse(code, { sourceType: "unambiguous", plugins: ["typescript", "jsx"] });
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (!value || typeof value !== "object" || !("type" in value)) return;
      const node = value as Record<string, unknown>;
      if (
        node.type === "CallExpression" &&
        node.callee &&
        typeof node.callee === "object" &&
        "name" in node.callee &&
        node.callee.name === "t"
      ) {
        const argument = (node.arguments as Array<Record<string, unknown>>)[0];
        let message: string | undefined;
        if (argument?.type === "StringLiteral") message = argument.value as string;
        else if (
          argument?.type === "TemplateLiteral" &&
          (argument.expressions as unknown[]).length === 0
        ) {
          message =
            (argument.quasis as Array<{ value: { cooked: string | null } }>)[0]?.value.cooked ??
            undefined;
        }
        if (message !== undefined)
          onMessageExtracted({
            id: generateMessageId(message),
            message,
            origin: [
              filename,
              (node.loc as { start: { line: number } } | undefined)?.start.line ?? 1,
            ],
          });
      }
      for (const child of Object.values(node)) visit(child);
    };
    visit(source);
  },
};
