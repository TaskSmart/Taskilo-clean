import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test.skip(!process.env.TASKILO_MCP_BROWSER_TEST, "Requires a disposable offline MCP API fixture");
for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`checks MCP connection health (${variant})`, async ({ page }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(page, `mcp-health-${randomUUID()}@example.test`, "password12", "MCP fixture");
    await completeOnboarding(page);
    await rpc(page, "threads/stop", { botId: activeBotId(page) });
    for (const [slug, name, path] of [
      ["read-tools", "Offline read tools", "mcp"],
      ["failed-tools", "Unavailable tools", "failure"],
    ])
      await rpc(page, "mcp/servers/create", {
        slug,
        name,
        transport: "streamable_http",
        endpoint: `https://mcp.example.test/${path}`,
        headers: { Authorization: "Bearer synthetic-browser-mcp-secret" },
      });
    await rpc(page, "mcp/servers/create", {
      slug: "automatic-local",
      name: "Automatic local check",
      transport: "stdio",
      command: "offline-probe-fixture",
    });
    if (variant === "narrow-dark")
      await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("button", { name: "Integrations", exact: true }).click();
    await page.getByTestId("integrations-advanced").evaluate((element) => {
      (element as HTMLDetailsElement).open = true;
    });
    await page.getByRole("button", { name: "Manage MCP servers", exact: true }).click();
    const success = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Offline read tools", { exact: true }) });
    await expect(success.getByRole("status")).toHaveText("Connection successful");
    await success.getByRole("button", { name: "Test connection", exact: true }).click();
    await expect(success.getByRole("status")).toHaveText("Connection successful");
    const failed = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Unavailable tools", { exact: true }) });
    await expect(failed.getByRole("status")).toBeVisible();
    await failed.getByRole("button", { name: "Test connection", exact: true }).click();
    await expect(failed.getByRole("status")).toBeVisible();
    await expect(failed.getByRole("status")).not.toHaveText("");
    await expect(failed.getByRole("status")).not.toContainText("synthetic-browser-mcp-secret");
    const automatic = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Automatic local check", { exact: true }) });
    await expect(automatic.getByRole("status")).toHaveText("Checking…");
    await expect(automatic.getByRole("button", { name: "Checking…", exact: true })).toBeDisabled();
    await expect(automatic.getByRole("status")).toHaveText("Connection successful", {
      timeout: 15000,
    });
    await success.getByRole("button", { name: "OAuth client", exact: true }).click();
    const clientDialog = page.getByRole("dialog", { name: "OAuth client", exact: true });
    await clientDialog.getByLabel("Client ID", { exact: true }).fill("registered-browser-client");
    await clientDialog
      .getByLabel("Client secret", { exact: true })
      .fill("synthetic-browser-client-secret");
    await clientDialog.getByRole("button", { name: "Save client", exact: true }).click();
    await expect(clientDialog).not.toBeVisible();
    let clients = (await rpc(page, "mcp/servers/list", {})) as {
      name: string;
      oauthClientId: string | null;
    }[];
    expect(clients.find((row) => row.name === "Offline read tools")?.oauthClientId).toBe(
      "registered-browser-client",
    );
    expect(JSON.stringify(clients)).not.toContain("synthetic-browser-client-secret");
    await success.getByRole("button", { name: "OAuth client", exact: true }).click();
    await expect(clientDialog.getByLabel("Client ID", { exact: true })).toHaveValue(
      "registered-browser-client",
    );
    await expect(clientDialog.getByLabel("Client secret", { exact: true })).toHaveValue("");
    await clientDialog.getByRole("button", { name: "Remove client", exact: true }).click();
    await expect(clientDialog).not.toBeVisible();
    clients = (await rpc(page, "mcp/servers/list", {})) as {
      name: string;
      oauthClientId: string | null;
    }[];
    expect(clients.find((row) => row.name === "Offline read tools")?.oauthClientId).toBeNull();
    const addCard = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Add server", { exact: true }) });
    await addCard.getByLabel("Server name", { exact: true }).fill("Registered remote tools");
    await addCard.getByLabel("Server URL", { exact: true }).fill("https://mcp.example.test/mcp");
    await addCard.getByText("OAuth client", { exact: true }).click();
    await addCard.getByLabel("Client ID", { exact: true }).fill("new-browser-client");
    await addCard.getByLabel("Client secret", { exact: true }).fill("synthetic-new-client-secret");
    await addCard.getByRole("button", { name: "Add server", exact: true }).click();
    await expect(page.getByText("Registered remote tools", { exact: true })).toBeVisible();
    await expect(addCard.getByLabel("Client ID", { exact: true })).toHaveValue("");
    await expect(addCard.getByLabel("Client secret", { exact: true })).toHaveValue("");
    await page.getByRole("tab", { name: "STDIO", exact: true }).click();
    await page.getByLabel("Server name", { exact: true }).fill("Private local tools");
    await page.getByLabel("Command", { exact: true }).fill("node");
    await page
      .getByLabel("Arguments (JSON array)", { exact: true })
      .fill('["--token","synthetic-browser-argument"]');
    await page.getByText("Credential files", { exact: true }).click();
    await page
      .getByLabel("Credential files", { exact: true })
      .fill('{"AUTH_FILE":"synthetic-browser-file"}');
    await addCard
      .locator("details")
      .filter({ has: page.getByLabel("Client ID", { exact: true }) })
      .evaluate((element) => {
        (element as HTMLDetailsElement).open = true;
      });
    await addCard
      .getByLabel("Authorization server", { exact: true })
      .fill("https://issuer.example.test");
    await addCard.getByLabel("Client ID", { exact: true }).fill("stdio-browser-client");
    await addCard
      .getByLabel("Client secret", { exact: true })
      .fill("synthetic-stdio-client-secret");
    await addCard.getByText("Advanced", { exact: true }).click();
    await addCard
      .getByLabel("Environment variables", { exact: true })
      .fill('{"AUTH":"Bearer {{oauth.access_token}}"}');
    await page.getByRole("button", { name: "Add server", exact: true }).click();
    await expect(page.getByText("Private local tools", { exact: true })).toBeVisible();
    const saved = (await rpc(page, "mcp/servers/list", {})) as {
      name: string;
      args: string[];
      hasArgs: boolean;
      fileKeys: string[];
    }[];
    expect(saved.find((row) => row.name === "Private local tools")).toMatchObject({
      args: [],
      hasArgs: true,
      fileKeys: ["AUTH_FILE"],
    });
    expect(saved.find((row) => row.name === "Private local tools")).toMatchObject({
      oauthClientId: "stdio-browser-client",
      oauthAuthorizationServer: "https://issuer.example.test/",
      envKeys: ["AUTH"],
    });
    expect(JSON.stringify(saved)).not.toContain("synthetic-stdio-client-secret");
    const local = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Private local tools", { exact: true }) });
    await local.getByRole("button", { name: "OAuth client", exact: true }).click();
    await expect(clientDialog.getByLabel("Authorization server", { exact: true })).toHaveValue(
      "https://issuer.example.test/",
    );
    await expect(clientDialog.getByLabel("Client secret", { exact: true })).toHaveValue("");
    await clientDialog.getByRole("button", { name: "Save client", exact: true }).click();
    await expect(clientDialog).not.toBeVisible();
    await expect(addCard.getByLabel("Environment variables", { exact: true })).toHaveValue("");
    expect(JSON.stringify(saved)).not.toContain("synthetic-browser-argument");
    expect(JSON.stringify(saved)).not.toContain("synthetic-browser-file");
    await expect(page.getByLabel("Arguments (JSON array)", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Credential files", { exact: true })).toHaveValue("");
    if (variant === "narrow-dark") {
      const add = await page
        .locator('[data-slot="card"]')
        .filter({
          has: page.locator('[data-slot="card-title"]').filter({ hasText: /^Add server$/ }),
        })
        .boundingBox();
      const configured = await page
        .getByRole("heading", { name: "Configured servers", exact: true })
        .boundingBox();
      expect(add).not.toBeNull();
      expect(configured).not.toBeNull();
      expect(add!.y + add!.height).toBeLessThanOrEqual(configured!.y);
    }
    await captureScreenshot(page, testInfo, `mcp-health-${variant}`);
  });
}
