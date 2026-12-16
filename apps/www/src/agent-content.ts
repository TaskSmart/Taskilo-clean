import { ALTERNATIVES, alternativeMarkdown } from "./alternatives.js";
import { OPENCLAW_MARKDOWN, SELF_HOST_MARKDOWN } from "./guide.js";
import { getHomeCopy } from "./i18n/home.js";
import { DEFAULT_LOCALE, isLocale } from "./i18n/locales";
import { roundupMarkdown } from "./roundup.js";
import { WEB_APP_URL } from "./site.js";
import { TASKILO_USE_CASES } from "./use-cases.js";

export const AGENT_DISCOVERY_LINKS =
  '</llms.txt>; rel="describedby"; type="text/plain", </.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/ai-catalog+json"';

export const HOME_MARKDOWN = `# Taskilo

> Persistent AI teammates for web, desktop and mobile.

Taskilo is a Grok Bot alternative that gives each bot a sandboxed browser and shell. Bots can use connected tools, save repeatable routines as readable Markdown, work on a schedule, and pause for approval when a task crosses a boundary you set. Supported self-hosting is coming soon.

Sign in with Claude Pro/Max or ChatGPT Plus/Pro, or use an API key, OpenRouter, Grok or SuperGrok, or a local OpenAI-compatible server (Ollama, LM Studio). Taskilo does not pay the model bill. Use the desktop and mobile apps with your Taskilo account. Supported self-hosting is coming soon.

## Best-fit jobs

- Repeated browser and shell workflows that should keep running after the first chat.
- Inbox, sales, recruiting, expense, support, and operational routines that need durable context.
- Coding Agent interviews you about the repo and the change, then works on the computer you run and checks back before going further.
- Repeatable AI automation with connected tools, audit logs and approval boundaries.

## FAQ

${getHomeCopy("en")
  .faq.items.map((item) => `### ${item.question}\n\n${item.answer}`)
  .join("\n\n")}

## Get started

- [Open Taskilo](${WEB_APP_URL})
- [Download the apps](https://taskilo.ai/download/)
- [Self-hosting updates (coming soon)](https://taskilo.ai/self-hosted-ai-agent/)
- [OpenClaw comparison](https://taskilo.ai/openclaw-alternative/)

## Site index

- [Agent instructions](https://taskilo.ai/llms.txt)
- [Self-hosted AI agent](https://taskilo.ai/self-hosted-ai-agent/)
- [OpenClaw comparison](https://taskilo.ai/openclaw-alternative/)
- [Alternatives](https://taskilo.ai/alternatives/)
- [Blog](https://taskilo.ai/blog/)
- [AI agent playbooks](https://taskilo.ai/use-cases/)
- [Best open source AI agents in 2026](https://taskilo.ai/blog/best-open-source-ai-agents-2026/)
- [OpenClaw vs Hermes Agent vs Taskilo](https://taskilo.ai/blog/openclaw-vs-hermes-vs-taskilo/)
- [Self-hosting availability](https://taskilo.ai/blog/self-host-an-ai-agent/)
- [About](https://taskilo.ai/about/)
- [Support](https://taskilo.ai/support/)
- [Privacy](https://taskilo.ai/privacy/)
- [Terms](https://taskilo.ai/terms/)
- [Sitemap](https://taskilo.ai/sitemap-index.xml)
`;

export const NOT_FOUND_MARKDOWN = `# Page not found

The requested Taskilo page does not exist.

- [Agent instructions](https://taskilo.ai/llms.txt)
- [Site map](https://taskilo.ai/sitemap-index.xml)
- [Home](https://taskilo.ai/)
- [Self-hosting updates (coming soon)](https://taskilo.ai/self-hosted-ai-agent/)
`;

const BLOG_MARKDOWN_PATHS = new Set([
  "/blog",
  "/blog/best-open-source-ai-agents-2026",
  "/blog/openclaw-vs-hermes-vs-taskilo",
  "/blog/self-host-an-ai-agent",
]);

const USE_CASE_MARKDOWN_PATHS = new Set([
  "/use-cases",
  ...TASKILO_USE_CASES.map((item) => `/use-cases/${item.slug}`),
]);

type MediaPreference = {
  quality: number;
  specificity: number;
};

export type Representation = "html" | "markdown" | "not-acceptable";

function normalizePathname(pathname: string): string {
  if (pathname === "/") return pathname;
  return pathname.replace(/\/+$/, "");
}

function preferenceFor(accept: string, desiredType: string): MediaPreference {
  const [desiredMajor, desiredMinor] = desiredType.split("/");
  let best: MediaPreference = { quality: 0, specificity: -1 };
  for (const rawRange of accept.split(",")) {
    const [rawType = "", ...rawParameters] = rawRange.trim().toLowerCase().split(";");
    const [major, minor] = rawType.trim().split("/");
    if (!major || !minor) continue;
    const specificity =
      major === desiredMajor && minor === desiredMinor
        ? 2
        : major === desiredMajor && minor === "*"
          ? 1
          : major === "*" && minor === "*"
            ? 0
            : -1;
    if (specificity < 0) continue;
    const qualityParameter = rawParameters.find((parameter) => parameter.trim().startsWith("q="));
    const parsedQuality = qualityParameter
      ? Number.parseFloat(qualityParameter.trim().slice(2))
      : 1;
    const quality =
      Number.isFinite(parsedQuality) && parsedQuality >= 0 && parsedQuality <= 1
        ? parsedQuality
        : 0;
    if (
      specificity > best.specificity ||
      (specificity === best.specificity && quality > best.quality)
    ) {
      best = { quality, specificity };
    }
  }
  return best;
}

export function negotiateRepresentation(acceptHeader: string | null): Representation {
  if (!acceptHeader?.trim()) return "html";
  const markdown = preferenceFor(acceptHeader, "text/markdown");
  const html = preferenceFor(acceptHeader, "text/html");
  if (markdown.quality <= 0 && html.quality <= 0) return "not-acceptable";
  if (markdown.quality > html.quality) return "markdown";
  if (
    markdown.quality > 0 &&
    markdown.quality === html.quality &&
    markdown.specificity > html.specificity
  )
    return "markdown";
  return "html";
}

/** Pages built without a Markdown twin: translations, which share the English one, and claim forms. */
function hasNoTwin(pathname: string): boolean {
  const [, first] = pathname.split("/");
  return (
    (first !== DEFAULT_LOCALE && isLocale(first)) || /^\/integrations\/[^/]+\/claim$/.test(pathname)
  );
}

/** The path of a page's Markdown twin, which every other page has beside its HTML. */
export function getMarkdownAlternate(pathname: string): string | undefined {
  const normalizedPathname = normalizePathname(pathname);
  if (normalizedPathname === "/") return "/index.md";
  // A path such as `//host/x` would name another origin once resolved as a URL.
  if (!/^\/[^/\\]/.test(normalizedPathname) || normalizedPathname.includes("\\")) return undefined;
  const known =
    MARKDOWN_DOCUMENTS.has(normalizedPathname) ||
    BLOG_MARKDOWN_PATHS.has(normalizedPathname) ||
    USE_CASE_MARKDOWN_PATHS.has(normalizedPathname) ||
    normalizedPathname === "/integrations" ||
    normalizedPathname.startsWith("/integrations/") ||
    normalizedPathname === "/docs" ||
    normalizedPathname.startsWith("/docs/");
  return known && !hasNoTwin(normalizedPathname) ? `${normalizedPathname}.md` : undefined;
}

export function markdownResponse(body: string, method = "GET", status = 200): Response {
  return new Response(method === "HEAD" ? null : body, {
    status,
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Language": "en",
      "Content-Type": "text/markdown; charset=utf-8",
      Link: '</llms.txt>; rel="describedby"; type="text/plain"',
      Vary: "Accept, Accept-Encoding",
      "X-Robots-Tag": status === 404 ? "noindex" : "noindex, follow",
    },
  });
}

export const ABOUT_MARKDOWN = `# About Taskilo

Taskilo is a Grok Bot alternative for persistent AI teammates: bots that can use a browser and shell, remember the work around a job, run routines on a schedule, and ask for approval when they reach a boundary. It is designed for practical operational work rather than one-off chat.

The project started from a simple premise: useful agents should be understandable and controllable by the people who run them. Taskilo keeps routines in readable Markdown, supports multiple model providers, records actions in an audit log, and lets operators keep model keys, browser sessions, and deployment infrastructure under their own control.

Taskilo targets the web, macOS, Linux, iOS, and Android. Supported self-hosting is coming soon; use the hosted apps in the meantime. TaskSmart maintains the project and offers support at hello@taskilo.ai.

- [Self-hosting updates (coming soon)](https://taskilo.ai/self-hosted-ai-agent/)
- [Support](https://taskilo.ai/support/)
`;

export const SUPPORT_MARKDOWN = `# Taskilo support

For help with the Taskilo mobile app or a hosted Taskilo account, email [hello@taskilo.ai](mailto:hello@taskilo.ai). Include the email address on the account, what you expected to happen, and any error message you saw. Never send passwords, API keys, access tokens, or other secrets.

Supported self-hosting is coming soon. Check the [availability page](https://taskilo.ai/self-hosted-ai-agent/) for updates. For help with the hosted apps, contact support above.

Hosted users can permanently delete their account and associated personal Space data from the Account screen in the Taskilo app.
`;

export const PRIVACY_MARKDOWN = `# Taskilo privacy

Last updated: September 14, 2026

Taskilo processes account details, user-provided bot content, connection information, and technical records needed to operate and secure the service. Content comes from what you enter, upload, record, or authorize your bots to access. Taskilo does not sell personal information or use Taskilo content for third-party advertising.

Before submitting content or starting AI work, the Taskilo mobile app names the configured recipients, explains the data and purpose, and asks permission. Messages, relevant history, instructions, memories, attachments, screenshots, and connected-app content may be sent to model services for responses and tasks, including scheduled tasks. Recorded audio may be sent for transcription and text for speech generation. Conversation summaries, memories, queries, and bot and Space identifiers may be sent to a configured memory service.

Supported connections include OpenAI, Anthropic, Google, OpenRouter, Vercel AI Gateway, Cursor, custom model servers, ElevenLabs, Cartesia, Fish Audio, and Supermemory. The mobile disclosure identifies the configured services. Gateways forward requests to model providers according to their routing settings and provider agreements. The mobile permission flow does not modify provider routing or promise zero retention.

Permission records include the recipient, Space, disclosure version, and time. Choose Not now to decline, or withdraw permission in Account → AI data sharing for new mobile actions. Stop existing runs and disable routines separately. Withdrawal cannot recall data already sent. Web, desktop, and self-hosted server workflows do not use this mobile permission flow.

Services we select must provide protection equal to or greater than the safeguards in our complete policy, including limited processing purposes, security, retention, and deletion protections. We review provider terms and safeguards before enabling a provider. Self-hosted operators are responsible for the services they select and their agreements. Provider terms govern processing and retention after receipt; provider policy links are available in AI data sharing and in the complete policy.

Hosted users can delete their account and associated personal Space data from Account. In self-hosted deployments, the server operator controls information sent to that deployment. For privacy requests, email [hello@taskilo.ai](mailto:hello@taskilo.ai).

Read the [complete privacy policy](https://taskilo.ai/privacy/) for account information, other service providers, retention, deletion, security, international transfers, children, and your rights.
`;

export const TERMS_MARKDOWN = `# Taskilo terms

Last updated: October 7, 2026

These terms are an agreement between you and TaskSmart for the Taskilo service we host, the Taskilo apps, and taskilo.ai. A supported self-hosted edition and an open-source release are planned but are not available yet. These terms do not grant rights to the Taskilo name or logo.

You are responsible for your account and for actions your bots take on your behalf, including in scheduled routines; give bots only the access they need and require approval for actions that are hard to undo. AI output can be wrong, so review it before relying on it, and do not use the Service where an error could cause serious harm. Do not use the Service to break the law, send spam or malware, access systems without authorization, abuse its computers, or violate the terms of connected providers. You keep ownership of your content and bot output, and you pay any fees charged by third-party services, including usage on your own API keys.

Free trials convert to a paid plan when they end unless cancelled before then. Plans may include usage limits, and we may slow or pause usage that exceeds them. Paid plans renew automatically until cancelled and are charged through Stripe. Cancel at any time from billing settings or by emailing [hello@taskilo.ai](mailto:hello@taskilo.ai); access continues until the end of the paid period. Payments are non-refundable and not prorated except where required by law. Charges made in error are refunded when reported within 30 days. If we close your account or stop offering the Service for reasons other than a violation of these terms, we refund prepaid fees for the unused period. Consumers in the EU and UK can withdraw from a new subscription within 14 days and are refunded less the value of the Service already provided.

The Service is provided as is. Our liability is limited to the greater of what you paid us in the previous 12 months or US$100, except where the law does not allow a limit. Delaware law governs these terms.

Read the [complete terms](https://taskilo.ai/terms/) for acceptable use, termination and data deletion, disclaimers, indemnity, app store terms, changes, and contact details.
`;

const MARKDOWN_DOCUMENTS = new Map<string, string>([
  [
    "/plugins/submit",
    `# Submit a plugin to Taskilo

Submit a public GitHub repository containing a hosted MCP server, skills, or both at [the submission form](https://taskilo.ai/plugins/submit/).

Include your email, plugin name, public logo URL, repository URL, description and instructions for testing without real credentials. Confirm that you have tested it in Taskilo. Every submission is reviewed. Never include passwords or tokens.

Read [Build a plugin](https://github.com/TaskSmart/Taskilo-clean/blob/main/docs/plugins.md).
`,
  ],
  ["/", HOME_MARKDOWN],
  ["/about", ABOUT_MARKDOWN],
  ["/openclaw-alternative", OPENCLAW_MARKDOWN],
  ["/privacy", PRIVACY_MARKDOWN],
  ["/self-hosted-ai-agent", SELF_HOST_MARKDOWN],
  ["/support", SUPPORT_MARKDOWN],
  ["/alternatives", roundupMarkdown()],
  ...ALTERNATIVES.map((page) => [`/${page.slug}`, alternativeMarkdown(page)] as const),
  ["/terms", TERMS_MARKDOWN],
]);

export function getMarkdownDocument(pathname: string): string | undefined {
  return MARKDOWN_DOCUMENTS.get(normalizePathname(pathname));
}

export function markdownDocumentPaths(): string[] {
  return [...MARKDOWN_DOCUMENTS.keys()];
}
