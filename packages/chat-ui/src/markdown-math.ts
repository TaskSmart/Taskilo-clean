import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);
const literalNodes = new Set([
  "code",
  "inlineCode",
  "html",
  "link",
  "image",
  "definition",
  "linkReference",
  "imageReference",
]);

type MarkdownNode = {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: readonly MarkdownNode[];
};

function literalRanges(node: MarkdownNode, ranges: { start: number; end: number }[]) {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (literalNodes.has(node.type) && start !== undefined && end !== undefined) {
    ranges.push({ start, end });
    return;
  }
  for (const child of node.children ?? []) literalRanges(child, ranges);
}

function normalizeProse(source: string, inlineDelimiter: string) {
  const parts: string[] = [];
  let copied = 0;
  let opening: { token: string; index: number } | undefined;
  for (const { 0: token, index } of source.matchAll(/\\(?:\\|\[|\]|\(|\))/g)) {
    if (token === "\\(" || token === "\\[") {
      opening = { token, index };
      continue;
    }
    if (!opening || token !== (opening.token === "\\[" ? "\\]" : "\\)")) continue;
    const start = opening.index;
    opening = undefined;
    const expression = source.slice(start + 2, index).trim();
    if (!expression) continue;
    if (token === "\\)" && expression.includes("\n")) continue;

    const display = token === "\\]";
    parts.push(
      source.slice(copied, start),
      display
        ? `\n\n$$\n${expression}\n$$\n\n`
        : `${inlineDelimiter}${expression}${inlineDelimiter}`,
    );
    copied = index + 2;
  }
  return parts.length ? parts.join("") + source.slice(copied) : source;
}

/** Translate TeX delimiters before Markdown interprets their contents as prose. */
export function normalizeMathDelimiters(source: string, inlineDelimiter = "$$") {
  if (!source.includes("\\(") && !source.includes("\\[")) return source;
  const ranges: { start: number; end: number }[] = [];
  try {
    literalRanges(parser.parse(source), ranges);
  } catch {
    return source;
  }
  let copied = 0;
  const parts: string[] = [];
  for (const { start, end } of ranges) {
    parts.push(
      normalizeProse(source.slice(copied, start), inlineDelimiter),
      source.slice(start, end),
    );
    copied = end;
  }
  parts.push(normalizeProse(source.slice(copied), inlineDelimiter));
  return parts.join("");
}
