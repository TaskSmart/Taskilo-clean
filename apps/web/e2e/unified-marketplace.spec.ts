import { expect, test } from "@playwright/test";
import type { PluginMarketplaceEntry, PluginPreview } from "@rakazo/contracts";
import { captureScreenshot } from "./helpers/helpers";

const sha = "e".repeat(40);
const entry = (name: string, hasConnector = true): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name,
  description: `Recipes for ${name}`,
  keywords: [],
  category: "productivity",
  logo: null,
  homepage: null,
  domains: [],
  registry: "fixture",
  source: `https://github.com/example/${name.replaceAll(" ", "-")}`,
  installedSource: `https://github.com/example/${name.replaceAll(" ", "-")}`,
  hasConnector,
  skillCount: 1,
});
const entries = [entry("Fixture App"), entry("Planning notes"), entry("Writing pack", false)];
for (const viewport of [
  { name: "desktop", width: 1440, height: 1000, theme: "light" },
  { name: "narrow-dark", width: 390, height: 844, theme: "dark" },
]) {
  test(`combined apps and separate skills (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const external: string[] = [],
      failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:"))
        external.push(request.url());
    });
    await page.route("**/api/auth/get-session*", (route) =>
      route.fulfill({
        json: {
          user: {
            id: "fixture-user",
            email: "fixture@example.test",
            name: "Fixture",
            emailVerified: true,
            createdAt: "2026-01-01",
            updatedAt: "2026-01-01",
          },
          session: {
            id: "fixture-session",
            userId: "fixture-user",
            token: "synthetic",
            expiresAt: "2099-01-01T00:00:00Z",
            createdAt: "2026-01-01",
            updatedAt: "2026-01-01",
          },
        },
      }),
    );
    let preview: PluginPreview | undefined;
    await page.route("/rpc/**", async (route) => {
      expect(route.request().headers()["x-rakazo-space-id"]).toBe("fixture-space");
      const procedure = new URL(route.request().url()).pathname.slice(5),
        input = route.request().postDataJSON()?.json;
      let result: unknown;
      switch (procedure) {
        case "spaces/list":
          result = [];
          break;
        case "marketplace/catalog":
          result = { entries, unavailableRegistries: [], skippedEntries: 0 };
          break;
        case "connections/catalog":
          result = [
            {
              connectorId: "managed",
              slug: "fixture_app",
              name: "Fixture App",
              logo: null,
              connected: false,
              noAuth: false,
            },
          ];
          break;
        case "connections/list":
        case "connections/tools":
        case "capabilities/sourcePresets":
        case "capabilities/list":
        case "mcp/servers/list":
        case "mcp/assignments/list":
          result = [];
          break;
        case "capabilities/catalogSearch":
          result = { enabled: false, results: [] };
          break;
        case "capabilities/pluginPreview": {
          const item = entries.find((item) => item.source === input.source)!;
          preview = {
            format: "agent-plugins",
            name: item.displayName,
            version: "1.0.0",
            description: item.description,
            author: "Example",
            homepage: null,
            repository: item.source,
            license: "MIT",
            keywords: [],
            resolvedSha: sha,
            pinnedSource: `${item.source}@${sha}`,
            installedSource: item.source,
            digest: `sha256:${"b".repeat(64)}`,
            skills: [{ name: "fixture-recipe", description: "Plan the task", files: [] }],
            mcpServers: item.hasConnector
              ? [
                  {
                    name: "Fixture tools",
                    transport: "streamable_http",
                    endpoint: "https://mcp.example.test",
                    staticHeaderKeys: [],
                  },
                ]
              : [],
            skipped: [],
            builtinNames: [],
          };
          result = preview;
          break;
        }
        case "agentSkills/list":
          result = [
            {
              id: "builtin:fixture",
              name: "Built-in recipe",
              description: "A shared recipe",
              source: "builtin",
              readOnly: true,
            },
          ];
          break;
        case "agentSkills/get":
          result = {
            id: "builtin:fixture",
            name: "Built-in recipe",
            description: "A shared recipe",
            source: "builtin",
            readOnly: true,
            content: "# Literal recipe\n\n<script>not executable</script>",
            createdAt: "",
            updatedAt: "",
          };
          break;
        default:
          throw new Error(`Unexpected RPC: ${procedure}`);
      }
      await route.fulfill({ json: { json: result } });
    });
    await page.goto(`/e2e/fixtures/unified-marketplace.html?theme=${viewport.theme}`);
    await expect(page.getByRole("button", { name: "Fixture App", exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Planning notes/ })).toBeVisible();
    await expect(page.getByText("Writing pack", { exact: true })).toHaveCount(0);
    await captureScreenshot(page, testInfo, `combined-browse-${viewport.name}`);
    await page.getByRole("button", { name: "Fixture App", exact: true }).click();
    await expect(page.getByRole("button", { name: "Uninstall", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add skills", exact: true })).toBeVisible();
    await expect(page.getByText("fixture-recipe", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Connect tools", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /^Planning notes/ }).click();
    await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close integrations", exact: true }).click();
    await page.getByRole("button", { name: "Open skills", exact: true }).click();
    await page.getByRole("button", { name: /Built-in recipe/ }).click();
    await expect(page.getByRole("textbox", { name: "SKILL.md" })).toHaveAttribute("readonly", "");
    await expect(page.getByRole("textbox", { name: "SKILL.md" })).toContainText(
      "<script>not executable</script>",
    );
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Skill packs", exact: true }).click();
    await page.getByRole("button", { name: /Writing pack/ }).click();
    await expect(page.getByText("fixture-recipe", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Connect tools", exact: true })).toHaveCount(0);
    await captureScreenshot(page, testInfo, `skills-preview-${viewport.name}`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(external).toEqual([]);
    expect(failures).toEqual([]);
  });
}
