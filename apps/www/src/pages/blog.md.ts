import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { markdownResponse } from "../agent-content";
import { blogIndexMarkdown } from "../blog/markdown";

const posts = (await getCollection("blog")).sort(
  (a, b) => b.data.updated.getTime() - a.data.updated.getTime(),
);

export const GET: APIRoute = ({ request }) =>
  markdownResponse(blogIndexMarkdown(posts), request.method);
