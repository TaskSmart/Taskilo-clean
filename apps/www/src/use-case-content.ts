import { SITE_NAME, SITE_URL } from "./site";
import type { TaskiloUseCase } from "./use-cases";

function absolute(path: string): string {
  return new URL(path, SITE_URL).toString();
}

export function useCaseIndexStructuredData(useCases: readonly TaskiloUseCase[]) {
  const pageUrl = absolute("/use-cases/");
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#page`,
        url: pageUrl,
        name: "Taskilo AI agent use cases and playbooks",
        description:
          "Practical AI agent workflows with setup steps, permissions, guardrails, and starter instructions for Taskilo companions.",
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#software` },
        mainEntity: { "@id": `${pageUrl}#list` },
      },
      {
        "@type": "ItemList",
        "@id": `${pageUrl}#list`,
        name: "Taskilo playbooks",
        numberOfItems: useCases.length,
        itemListElement: useCases.map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: absolute(`/use-cases/${item.slug}/`),
          name: item.title,
          description: item.description,
        })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: absolute("/"),
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Use cases",
            item: pageUrl,
          },
        ],
      },
    ],
  };
}

export function useCaseStructuredData(item: TaskiloUseCase) {
  const pageUrl = absolute(`/use-cases/${item.slug}/`);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#page`,
        url: pageUrl,
        name: item.title,
        description: item.description,
        dateModified: item.reviewed,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#software` },
        mainEntity: { "@id": `${pageUrl}#howto` },
      },
      {
        "@type": "HowTo",
        "@id": `${pageUrl}#howto`,
        name: item.title,
        description: item.description,
        totalTime: "PT30M",
        tool: item.apps.map((name) => ({ "@type": "HowToTool", name })),
        step: item.steps.map((step, index) => ({
          "@type": "HowToStep",
          position: index + 1,
          name: step.title,
          text: step.body,
          url: `${pageUrl}#step-${index + 1}`,
        })),
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web, macOS, Windows, Linux, iOS, Android",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: absolute("/"),
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Use cases",
            item: absolute("/use-cases/"),
          },
          {
            "@type": "ListItem",
            position: 3,
            name: item.shortTitle,
            item: pageUrl,
          },
        ],
      },
    ],
  };
}

export function useCaseIndexMarkdown(useCases: readonly TaskiloUseCase[]): string {
  return `# Taskilo AI agent use cases and playbooks

> Practical workflows you can configure in Taskilo, with required apps, permissions, approval boundaries, and starter instructions.

${useCases
  .map(
    (item) => `## [${item.title}](${absolute(`/use-cases/${item.slug}/`)})

${item.description}

- Companion: ${item.companion}
- Category: ${item.category}
- Setup: ${item.setupTime}
- Modes: ${item.modes.join(", ")}`,
  )
  .join("\n\n")}
`;
}

export function useCaseMarkdown(item: TaskiloUseCase): string {
  return `# ${item.title}

> ${item.description}

- Companion: ${item.companion}
- Category: ${item.category}
- Expected outcome: ${item.outcome}
- Setup time: ${item.setupTime}
- Cadence: ${item.cadence}
- Execution modes: ${item.modes.join(", ")}
- Last reviewed: ${item.reviewed}
- Canonical: ${absolute(`/use-cases/${item.slug}/`)}

## What you need

${item.apps.map((app) => `- ${app}`).join("\n")}

## Permissions

${item.permissions.map((permission) => `- ${permission}`).join("\n")}

## Safety boundary

${item.guardrail}

## Setup

${item.steps.map((step, index) => `${index + 1}. **${step.title}.** ${step.body}`).join("\n")}

## Starter instruction

${item.starterInstruction}

## Start with Taskilo

[Download Taskilo](${absolute(`/download/?source=use-case&playbook=${item.slug}`)}) and configure this playbook with the permissions and approval boundary above.
`;
}
