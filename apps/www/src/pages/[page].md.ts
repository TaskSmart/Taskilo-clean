import type { APIRoute } from "astro";
import { getMarkdownDocument, markdownDocumentPaths, markdownResponse } from "../agent-content";

export function getStaticPaths() {
  return markdownDocumentPaths()
    .filter((path) => /^\/[^/]+$/.test(path))
    .map((path) => ({
      params: { page: path.slice(1) },
      props: { body: getMarkdownDocument(path) },
    }));
}

export const GET: APIRoute = ({ props, request }) => markdownResponse(props.body, request.method);
