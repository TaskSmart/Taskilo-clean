import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { markdownResponse } from "../../agent-content";
import { blogPostMarkdown } from "../../blog/markdown";

export async function getStaticPaths() {
  const posts = await getCollection("blog");
  return posts.map((post) => ({
    params: { slug: post.id },
    props: { body: blogPostMarkdown(post) },
  }));
}

export const GET: APIRoute = ({ props, request }) =>
  markdownResponse((props as { body: string }).body, request.method);
