import { next, rewrite } from "@vercel/functions";
import {
  AGENT_DISCOVERY_LINKS,
  getMarkdownAlternate,
  getMarkdownDocument,
  markdownResponse,
  negotiateRepresentation,
} from "./src/agent-content.js";

const VARY_HEADER = "Accept, Accept-Encoding";
const APEX_ORIGIN = "https://taskilo.ai";
const WWW_HOST = "www.taskilo.ai";

export const config = {
  matcher: ["/((?!api|_astro|.*\\..*).*)", "/sitemap.xml"],
};

function permanentRedirect(location: string): Response {
  return new Response(null, {
    status: 301,
    headers: { Location: location },
  });
}

export default function middleware(request: Request): Response {
  const url = new URL(request.url);

  if (url.hostname.toLowerCase() === WWW_HOST) {
    // Set the path after parsing the origin so leading slashes cannot replace the host.
    const destination = new URL(APEX_ORIGIN);
    destination.pathname = url.pathname;
    destination.search = url.search;
    return permanentRedirect(destination.toString());
  }

  if (url.pathname === "/sitemap.xml") {
    const destination = new URL(`/sitemap-index.xml${url.search}`, APEX_ORIGIN);
    return permanentRedirect(destination.toString());
  }

  if (request.method !== "GET" && request.method !== "HEAD") return next();

  const markdownAlternate = getMarkdownAlternate(url.pathname);
  const representation = negotiateRepresentation(request.headers.get("accept"));
  if (markdownAlternate && representation === "not-acceptable") {
    return new Response(request.method === "HEAD" ? null : "Request text/html or text/markdown.", {
      status: 406,
      headers: { Vary: VARY_HEADER, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (markdownAlternate && representation === "markdown") {
    const document = getMarkdownDocument(url.pathname);
    if (document !== undefined) return markdownResponse(document, request.method);
    const destination = new URL(url);
    destination.pathname = markdownAlternate;
    return rewrite(destination, {
      headers: {
        "Content-Language": "en",
        "Content-Type": "text/markdown; charset=utf-8",
        Link: AGENT_DISCOVERY_LINKS,
        Vary: VARY_HEADER,
      },
    });
  }
  return next({
    headers: {
      Link: [
        AGENT_DISCOVERY_LINKS,
        ...(markdownAlternate
          ? [`<${markdownAlternate}>; rel="alternate"; type="text/markdown"`]
          : []),
      ].join(", "),
      Vary: VARY_HEADER,
    },
  });
}
