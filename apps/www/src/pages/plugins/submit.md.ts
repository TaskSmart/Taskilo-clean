import type { APIRoute } from "astro";
import { getMarkdownDocument, markdownResponse } from "../../agent-content";
export const GET: APIRoute = ({ request }) =>
  markdownResponse(getMarkdownDocument("/plugins/submit")!, request.method);
