import type { APIRoute } from "astro";
import { markdownResponse } from "../agent-content";
import { useCaseIndexMarkdown } from "../use-case-content";
import { TASKILO_USE_CASES } from "../use-cases";

export const GET: APIRoute = ({ request }) =>
  markdownResponse(useCaseIndexMarkdown(TASKILO_USE_CASES), request.method);
