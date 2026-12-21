import { SELF_HOST_GUIDE_PATH, SITE_URL, WEB_APP_URL } from "./site.js";

export const OPENCLAW_DOCS_URL = "https://docs.openclaw.ai/";
export const OPENCLAW_GETTING_STARTED_URL = "https://docs.openclaw.ai/start/getting-started";
export const OPENCLAW_FEATURES_URL = "https://docs.openclaw.ai/concepts/features";
export const OPENCLAW_SANDBOX_URL = "https://docs.openclaw.ai/gateway/sandboxing";
export const OPENCLAW_GITHUB_URL = "https://github.com/openclaw/openclaw";

export const SOURCE_CHECKOUT = `git clone https://github.com/TaskSmart/Taskilo-clean.git taskilo
cd taskilo
cp .env.example .env`;

export const SOURCE_COMPOSE_START = `docker compose --env-file .env \\
  -f infra/compose/docker-compose.yml \\
  up -d --build --wait`;

export const SOURCE_COMPOSE_STATUS = `docker compose --env-file .env \\
  -f infra/compose/docker-compose.yml ps`;

export const SOURCE_COMPOSE_LOGS = `docker compose --env-file .env \\
  -f infra/compose/docker-compose.yml logs -f api worker`;

export const SOURCE_COMPOSE_UPDATE = `git pull --ff-only
docker compose --env-file .env \\
  -f infra/compose/docker-compose.yml \\
  up -d --build --wait`;

export const SOURCE_DEV = `docker compose --env-file .env \\
  -f infra/compose/docker-compose.yml \\
  -f infra/compose/docker-compose.postgres-host.yml \\
  up postgres -d
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm sandbox:build
pnpm dev`;

export const CADDY_SNIPPET = `app.example.com {
	reverse_proxy 127.0.0.1:5173
}`;

export const RUN_ON_YOUR_MAC =
  "Download the macOS app and sign in to your Taskilo account. Supported self-hosting is coming soon.";

export type FaqItem = {
  question: string;
  answer: string;
};

export type ComparisonRow = {
  aspect: string;
  taskilo: string;
  openclaw: string;
};

export const SELF_HOST_TITLE = "Self-hosting is coming soon – Taskilo";
export const SELF_HOST_DESCRIPTION =
  "Supported self-hosting for Taskilo is coming soon. Use Taskilo Cloud and the web, desktop or mobile apps in the meantime.";

export const OPENCLAW_H1 = "OpenClaw alternative";
export const OPENCLAW_TITLE = "OpenClaw Alternative – Taskilo";
export const OPENCLAW_UPDATED = "October 7, 2026";
export const OPENCLAW_DESCRIPTION =
  "Compare Taskilo and OpenClaw: chat-based AI teammates, model choice and deployment options. Supported Taskilo self-hosting is coming soon.";

export const SELF_HOST_FAQS: readonly FaqItem[] = [
  {
    question: "Can I self-host Taskilo now?",
    answer:
      "Not yet. Supported self-hosting is coming soon. Installation instructions will be published when it is ready.",
  },
  {
    question: "How can I use Taskilo today?",
    answer:
      "Use Taskilo Cloud with your account, or visit the downloads page for desktop and mobile availability.",
  },
  {
    question: "Do I need Docker or my own server?",
    answer: "No. You do not need to install a server to use the hosted Taskilo apps.",
  },
  {
    question: "When will self-hosting be ready?",
    answer:
      "There is no announced release date yet. This page will be updated when supported self-hosting is available.",
  },
];

export const OPENCLAW_SETUP_PARAGRAPHS = [
  "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
  "OpenClaw's getting-started guide installs the CLI, then runs a wizard. Quick start is the short path when a Claude Code or Codex login, or an API key, is already on the machine. Custom setup walks through the full flow, and `openclaw onboard --classic` is the step-by-step wizard. Quick start leaves the Gateway in that terminal until you stop it, so you can chat before installing a service. `openclaw gateway install` is the later step that keeps it in the background: a LaunchAgent on macOS, a systemd user unit on Linux, or a Scheduled Task on Windows. You check `openclaw gateway status` (the guide says port 18789) and open `openclaw dashboard`. Messaging from a phone, such as Telegram, is a separate Channels step.",
] as const;

export const OPENCLAW_DAY_TO_DAY_PARAGRAPHS = [
  "Day to day, you manage Taskilo from the same chat. Schedules, memory, and approval boundaries stay with that bot, on the web, desktop, and mobile apps. Optional connectors can attach Slack, WhatsApp, Telegram, iMessage via Sendblue, and Feishu/Lark. They are not required to use the product.",
  "OpenClaw's docs send later changes through `openclaw configure` and a JSON config file, `~/.openclaw/openclaw.json` unless you override the path. `openclaw doctor` and `openclaw triage` diagnose the install. The Gateway is the process you keep running, in a terminal or as the installed background service, and chat apps are the main way you message the assistant, alongside the Control UI.",
] as const;

export const OPENCLAW_FAQS: readonly FaqItem[] = [
  {
    question: "Is Taskilo simpler to set up than OpenClaw?",
    answer:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
  },
  {
    question: "Can I chat with OpenClaw before installing a background service?",
    answer:
      "Yes. Quick start leaves the Gateway in that terminal until you stop it, so you can send a message before `openclaw gateway install`. That command is the later step that keeps the Gateway in the background: a LaunchAgent on macOS, a systemd user unit on Linux, or a Scheduled Task on Windows. Taskilo does not add a gateway service. The Taskilo apps connect to your Taskilo account. Supported self-hosting is coming soon.",
  },
  {
    question: "Do I manage OpenClaw from the chat?",
    answer:
      "You message the assistant from chat apps or the Control UI. The docs send later changes through `openclaw configure` and `~/.openclaw/openclaw.json`. `openclaw doctor` and `openclaw gateway status` are separate commands. Taskilo keeps schedules, memory, and approval boundaries in the same chat, the way Grok Bot does.",
  },
  {
    question: "Is Taskilo just chat, like Grok Bot?",
    answer:
      "After the install, yes. You set up the bot and manage it from that chat on the web, desktop, and mobile apps. OpenClaw is also a conversation, and its docs add a Gateway you keep running and a config file for later changes. The two are not interchangeable. Taskilo does not import an OpenClaw setup.",
  },
  {
    question: "Is Taskilo a drop-in replacement for OpenClaw?",
    answer:
      "No. Taskilo does not import OpenClaw configuration, skills, or channel sessions. It is a separate product. Supported self-hosting is coming soon.",
  },
  {
    question: "How do the licenses differ?",
    answer:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
  },
  {
    question: "Do both keep data on my machine?",
    answer:
      "Yes for the software you run. OpenClaw's documentation says state, memory, and credentials live on your hardware, and that there is no hosted service in the middle. A Taskilo deployment stores its database and bot data on your host. In both cases, prompts go to the model provider you configure, and to any chat service you connect.",
  },
  {
    question: "Can I choose my own model with either one?",
    answer:
      "Yes. Taskilo supports OpenAI, Anthropic, Google, OpenRouter, Vercel AI Gateway, an OpenAI-compatible endpoint, and a local model server, with a choice per bot. OpenClaw documents Anthropic, OpenAI, Google, and other providers, including self-hosted OpenAI-compatible and Anthropic-compatible endpoints, plus failover.",
  },
  {
    question: "Does either project charge for the software?",
    answer:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
  },
];

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    aspect: "Setup",
    taskilo:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
    openclaw:
      "CLI install, then Quick start or Custom setup. The Gateway can stay in that terminal for a first chat. `openclaw gateway install` is the background service (LaunchAgent, systemd user unit, or Windows Scheduled Task). Then `openclaw gateway status` and `openclaw dashboard`. A phone channel is a separate step.",
  },
  {
    aspect: "Day-to-day management",
    taskilo:
      "You manage the bot from the same chat on the web, desktop, and mobile apps. Routines are readable Markdown and can run on a schedule. A bot can pause for approval at a boundary you set.",
    openclaw:
      "Later changes go through `openclaw configure` and `~/.openclaw/openclaw.json`. `openclaw doctor` and `openclaw triage` diagnose the install. The Gateway stays running in a terminal or as the installed background service.",
  },
  {
    aspect: "What it is",
    taskilo:
      "An open source platform for persistent AI teammates. Bots keep conversations, memory, routines, and history, and can use a browser, shell, and desktop.",
    openclaw:
      "A self-hosted gateway that connects chat apps to an AI assistant on your machine. The project describes one Gateway for the channels you already use.",
  },
  {
    aspect: "License",
    taskilo:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
    openclaw: "MIT. Stewarded by the OpenClaw Foundation, an independent 501(c)(3).",
  },
  {
    aspect: "Where it runs",
    taskilo:
      "Taskilo is in beta for web, desktop and mobile. Supported self-hosting is coming soon. Visit the downloads page for current app availability.",
    openclaw:
      "You run the Gateway on your own computer or a server. The docs say there is no hosted service in the middle. Interfaces include a browser Control UI, companion apps, and iOS and Android nodes.",
  },
  {
    aspect: "How you talk to it",
    taskilo:
      "The Taskilo web app, Electron desktop app, and Expo mobile app. Optional connectors can attach Slack, WhatsApp, Telegram, iMessage via Sendblue, and Feishu/Lark.",
    openclaw:
      "Chat apps are the primary surface. Documented channels include Discord, Google Chat, iMessage, Matrix, Microsoft Teams, Signal, Slack, Telegram, WhatsApp, Zalo, and others via plugins, plus WebChat.",
  },
  {
    aspect: "Models",
    taskilo:
      "Bring your own keys for OpenAI, Anthropic, Google, OpenRouter, or Vercel AI Gateway. OpenAI-compatible endpoints and a local model server (Ollama, LM Studio, llama.cpp, or MLX) are supported. Each bot can use a different model.",
    openclaw:
      "Many providers, including Anthropic, OpenAI, and Google, plus OAuth for some subscriptions such as OpenAI Codex. Self-hosted endpoints include vLLM, SGLang, Ollama, llama.cpp, LM Studio, and other OpenAI-compatible or Anthropic-compatible servers, with failover.",
  },
  {
    aspect: "Computers and tools",
    taskilo:
      "Browser, terminal, files, and a graphical desktop. The default computer is local Docker. Optional remote computers are E2B, Daytona, CreateOS, and Box. An explicit desktop provider can run on the host; it is not the default.",
    openclaw:
      "Tools include browser automation and exec. Sandboxing is off by default. When enabled, documented backends include Docker, Podman, SSH, OpenShell, and Crabbox. The Gateway process stays on the host.",
  },
  {
    aspect: "Routines and memory",
    taskilo:
      "Routines are saved as readable Markdown. Memory, schedules, an audit log, and approval boundaries are part of the product.",
    openclaw:
      "Sessions, memory, skills, cron, hooks, and plugins. Direct chats can share a main session. Group chats are isolated by default.",
  },
  {
    aspect: "Integrations",
    taskilo:
      "Optional Composio or Pipedream catalogs, plus MCP servers, Treg, and OpenAPI tools you add.",
    openclaw: "Channel plugins, skills, a plugin SDK, and web search through several providers.",
  },
  {
    aspect: "More than one agent",
    taskilo: "Bots can delegate to peer bots or short-lived subagents.",
    openclaw: "Multi-agent routing with isolated sessions per agent, workspace, or sender.",
  },
  {
    aspect: "Software cost",
    taskilo: "See current Taskilo Cloud plans. Supported self-hosting is coming soon.",
    openclaw: "The docs say there is no paid tier. You pay the models and the machine you run.",
  },
];

export function faqPageStructuredData(items: readonly FaqItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}

function faqMarkdown(items: readonly FaqItem[]): string {
  return items.map((item) => `### ${item.question}\n\n${item.answer}`).join("\n\n");
}

function comparisonMarkdown(): string {
  const header = "| | Taskilo | OpenClaw |\n| --- | --- | --- |";
  const rows = COMPARISON_ROWS.map((row) => `| ${row.aspect} | ${row.taskilo} | ${row.openclaw} |`);
  return [header, ...rows].join("\n");
}

export const SELF_HOST_MARKDOWN = `# Self-hosting is coming soon

Supported self-hosting for Taskilo is not available yet. There is no announced release date. Installation instructions will be published when the supported edition is ready.

Use Taskilo Cloud with your account in the meantime. You do not need Docker or your own server to use the hosted apps.

- [Open Taskilo](${WEB_APP_URL})
- [Download desktop and mobile apps](${SITE_URL}/download/)
- [Self-hosting updates](${SITE_URL}${SELF_HOST_GUIDE_PATH})

## Questions

${faqMarkdown(SELF_HOST_FAQS)}
`;

export const OPENCLAW_RELATED = [
  { href: "/grok-bot-alternative/", label: "Grok Bot alternative" },
  { href: "/muse-alternative/", label: "Meta Muse" },
  { href: "/dots-alternative/", label: "OpenAI Dots" },
  { href: "/instinct-alternative/", label: "Instinct AI" },
  { href: "/hark-alternative/", label: "Hark Pro" },
  { href: "/hermes-alternative/", label: "Hermes Agent" },
  { href: "/alternatives/", label: "All comparisons" },
] as const;

export const OPENCLAW_MARKDOWN = `# OpenClaw alternative

Updated ${OPENCLAW_UPDATED}.

> A fair comparison of Taskilo and OpenClaw, two approaches to persistent AI agents.

The main difference is the interface. Taskilo uses your Cloud account and keeps daily work in chat; supported self-hosting is coming soon. OpenClaw is open source and self-hosted. Its [getting-started guide](${OPENCLAW_GETTING_STARTED_URL}) describes a CLI installer, onboarding wizard, Gateway process, and config file.

They are not the same product, and Taskilo does not import an OpenClaw setup. This comparison follows [OpenClaw's documentation](${OPENCLAW_DOCS_URL}) and this repository. Details change. Those docs are the full source for OpenClaw.

## Setup

${OPENCLAW_SETUP_PARAGRAPHS.join("\n\n")}

## Day-to-day management

${OPENCLAW_DAY_TO_DAY_PARAGRAPHS.join("\n\n")}

## Comparison

${comparisonMarkdown()}

## Key differences

Taskilo is a web, desktop, and mobile app for persistent teammates: a bot has a job, a computer, and routines saved as Markdown. OpenClaw is a Gateway you message from chat apps, with a browser Control UI and mobile nodes.

Taskilo runs bot work on a computer. Local Docker is the default. OpenClaw can sandbox tool execution, and its docs say sandboxing is off by default. The Gateway process stays on the host.

Supported Taskilo self-hosting is coming soon. Use Taskilo Cloud with your account in the meantime.

An open-source release of Taskilo is planned but is not available yet. OpenClaw is MIT.

## Which shape fits

Choose Taskilo for repeated browser and shell work, scheduled operational routines, an audit log, and approval boundaries, shared across the web, desktop, and mobile clients.

Choose OpenClaw when the assistant should live in chat apps you already use, with channel plugins, skills, and a gateway on your machine.

## Sources

- [OpenClaw docs](${OPENCLAW_DOCS_URL})
- [OpenClaw getting started](${OPENCLAW_GETTING_STARTED_URL})
- [OpenClaw features](${OPENCLAW_FEATURES_URL})
- [OpenClaw sandboxing](${OPENCLAW_SANDBOX_URL})
- [OpenClaw source](${OPENCLAW_GITHUB_URL})
- [Taskilo self-host guide](${SITE_URL}${SELF_HOST_GUIDE_PATH})

## FAQ

${faqMarkdown(OPENCLAW_FAQS)}

## Related

- [Home](${SITE_URL}/)
- [Self-hosted AI agent guide](${SITE_URL}${SELF_HOST_GUIDE_PATH})
${OPENCLAW_RELATED.map((item) => `- [${item.label}](${SITE_URL}${item.href})`).join("\n")}
`;
