import type { APIRoute } from "astro";
import { markdownResponse } from "../../agent-content";
import { integrationMarkdown } from "../../integration-markdown";
import type { Integration } from "../../integrations";
import { INTEGRATIONS, integrationUrlSlug } from "../../integrations";
export function getStaticPaths() {
  return INTEGRATIONS.map((integration) => ({
    params: { slug: integrationUrlSlug(integration.slug) },
    props: { integration },
  }));
}
export const GET: APIRoute = ({ props, request }) =>
  markdownResponse(integrationMarkdown(props.integration as Integration), request.method);
