import type { APIRoute } from "astro";
import { markdownResponse } from "../../agent-content";
import { useCaseMarkdown } from "../../use-case-content";
import type { TaskiloUseCase } from "../../use-cases";
import { TASKILO_USE_CASES } from "../../use-cases";

export function getStaticPaths() {
  return TASKILO_USE_CASES.map((item) => ({
    params: { slug: item.slug },
    props: { item },
  }));
}

export const GET: APIRoute = ({ props, request }) =>
  markdownResponse(useCaseMarkdown((props as { item: TaskiloUseCase }).item), request.method);
