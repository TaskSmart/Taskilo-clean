import type { CollectionEntry } from "astro:content";
import { formatPostDate } from "./format";
import { CATEGORY_LABEL } from "./indexability";

export function blogPostMarkdown(post: CollectionEntry<"blog">): string {
  const comparison = [
    `| ${post.data.comparison.columns.join(" | ")} |`,
    `| ${post.data.comparison.columns.map(() => "---").join(" | ")} |`,
    ...post.data.comparison.rows.map((row) => `| ${[row.topic, ...row.cells].join(" | ")} |`),
  ].join("\n");

  return `# ${post.data.title}

> ${post.data.description}

- Category: ${CATEGORY_LABEL[post.data.category]}
- Published: ${formatPostDate(post.data.published)}
- Updated: ${formatPostDate(post.data.updated)}
- Author: ${post.data.author}
- Canonical: https://taskilo.ai/blog/${post.id}/

## Direct answer

${post.data.tldr}

## Comparison

${comparison}

${post.body ?? ""}

## Frequently asked questions

${post.data.faq.map((item) => `### ${item.question}\n\n${item.answer}`).join("\n\n")}

## Sources

${post.data.sources.map((source) => `- [${source.label}](${source.href})`).join("\n")}

## Related

${post.data.related
  .map((link) => `- [${link.title}](https://taskilo.ai${link.href}) — ${link.description}`)
  .join("\n")}
`;
}

export function blogIndexMarkdown(posts: readonly CollectionEntry<"blog">[]): string {
  return `# Taskilo Journal

> Practical guides, product notes, and field research for people building and running useful AI companions.

${posts
  .map(
    (post) =>
      `## [${post.data.title}](https://taskilo.ai/blog/${post.id}/)\n\n${post.data.description}\n\nUpdated ${formatPostDate(post.data.updated)}.`,
  )
  .join("\n\n")}
`;
}
