import type { APIRoute } from "astro";
import { markdownResponse } from "../agent-content";
import { integrationCatalogMarkdown } from "../integration-markdown";
import { INTEGRATIONS } from "../integrations";
export const GET: APIRoute = ({ request }) =>
  markdownResponse(integrationCatalogMarkdown(INTEGRATIONS), request.method);
