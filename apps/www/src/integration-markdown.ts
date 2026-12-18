import type { Integration } from "./integration-catalog";
import { integrationPath } from "./integration-catalog";

const text = (value: string) =>
  value.replace(/[\\`*_{}[\]()<>#!|]/g, "\\$&").replace(/[\r\n]+/g, " ");
export function integrationMarkdown(integration: Integration): string {
  return `# ${text(integration.name)} integration for Taskilo\n\n${text(integration.description)}\n\nOpen Taskilo to connect this app, review its permissions and approve access for each bot.\n\n## Actions\n\n${integration.actions.map((action) => `- **${text(action.name)}** (${action.readOnly ? "read-only" : "can make changes"}): ${text(action.description)}`).join("\n")}\n\n[All integrations](https://taskilo.ai/integrations/)\n`;
}
export function integrationCatalogMarkdown(integrations: Integration[]): string {
  return `# Taskilo integrations\n\nExplore the apps and actions available to your Taskilo bots.\n\n${integrations.map((item) => `- [${text(item.name)}](https://taskilo.ai${integrationPath(item.slug)}): ${text(item.description)}`).join("\n")}\n\n[Submit a plugin](https://taskilo.ai/plugins/submit/)\n`;
}
