import { expect, test } from "@playwright/test";
import type { DashboardActivity } from "@rakazo/contracts";
import { captureScreenshot } from "../helpers/helpers";

test("shows a dedicated email sign-in for the admin app", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session*", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: {
        sso: null,
        passwordAuth: true,
        passwordReset: false,
        resetUrl: null,
        emailCode: true,
        registrationOpen: true,
      },
    }),
  );
  await page.goto("http://localhost:5174/app?settings=models");
  await expect(page).toHaveURL("http://localhost:5174/admin");
  await expect(page.getByRole("heading", { name: "Admin sign in" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign up" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "admin-sign-in");
});

test("shows the dashboard in the standalone admin app", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/auth/get-session*", (route) =>
    route.fulfill({ json: { user: { id: "dashboard-test-user" }, session: {} } }),
  );
  await page.route("**/rpc/me", (route) =>
    route.fulfill({
      json: {
        json: {
          canOpenAdminDashboard: true,
          canManageDashboardAdmins: true,
          dashboardRole: "owner",
          isDeploymentOwner: true,
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/administrators", (route) =>
    route.fulfill({
      json: { json: [{ userId: "delegate", email: "delegate@example.test", role: "support" }] },
    }),
  );
  await page.route("**/rpc/adminDashboard/presence", (route) =>
    route.fulfill({ json: { json: [] } }),
  );
  await page.route("**/rpc/adminDashboard/accessSummary", (route) =>
    route.fulfill({
      json: {
        json: {
          signIns: 1,
          signedInAccounts: 1,
          sessions: 1,
          failures: 0,
          recentAccounts: 1,
          failedSources: 0,
          newClients: 0,
          unusual: 0,
          latestLogin: null,
          latestFailure: null,
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/history", (route) => {
    const input = route.request().postDataJSON().json;
    expect(input.userId).toBe("example-account");
    const row = {
      at: "2026-11-30T10:00:00.000Z",
      account: "e•••@example.test",
      event: "auth.sign_in",
      network: null,
      method: "password",
      device: "ios",
      expiresAt: null,
      lastRequestAt: null,
      outcome: null,
    };
    return route.fulfill({
      json: { json: { rows: input.platform === "desktop" ? [] : [row], nextCursor: null } },
    });
  });
  await page.route("**/rpc/adminDashboard/overview", (route) =>
    route.fulfill({
      json: {
        json: {
          accounts: 3,
          spaces: 2,
          activeBots: 4,
          signupsEnabled: true,
          signupRestrictionCount: 0,
          providers: [{ id: "example", label: "Example provider", configured: false }],
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/connectors", (route) =>
    route.fulfill({
      json: {
        json: [
          {
            id: "example",
            label: "Example provider",
            configured: false,
            fields: [{ id: "credential", label: "API key", type: "password" }],
          },
        ],
      },
    }),
  );
  const providers = [
    {
      id: "example",
      name: "Example provider",
      models: [{ id: "example-chat", label: "Example Chat" }],
    },
  ];
  let model = { provider: null as string | null, modelId: null as string | null, keySaved: false };
  await page.route("**/rpc/adminDashboard/modelSettings", (route) =>
    route.fulfill({
      json: {
        json: {
          ...model,
          providers,
          serverDefault: { providerName: "Server provider", modelName: "Server model" },
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/updateModelSettings", (route) => {
    const { provider, modelId, apiKey } = route.request().postDataJSON().json;
    expect({ provider, modelId, apiKey }).toEqual({
      provider: "example",
      modelId: "example-chat",
      apiKey: "fake-key",
    });
    model = { provider, modelId, keySaved: true };
    return route.fulfill({ json: { json: { ...model, providers } } });
  });
  const activity: DashboardActivity = {
    signups: 3,
    verifiedSignups: 2,
    dailySignups: Array.from({ length: 30 }, (_, index) => ({
      date: `2026-11-${String(index + 1).padStart(2, "0")}`,
      signups: index === 29 ? 2 : index === 10 ? 1 : 0,
    })),
    signupPlatforms: [{ platform: "web", signups: 3 }],
    modelUsers: 2,
    modelCalls: 4,
    usage: {
      modelSources: [
        { source: "taskilo", calls: 2, accounts: 2, measuredCalls: 2, reportedTokens: 400 },
        { source: "customer", calls: 2, accounts: 1, measuredCalls: 1, reportedTokens: 350 },
      ],
      models: [
        {
          source: "taskilo",
          provider: "Example",
          model: "Example chat model",
          calls: 2,
          accounts: 2,
          measuredCalls: 2,
          reportedTokens: 400,
        },
        {
          source: "customer",
          provider: "Example",
          model: "Example chat model",
          calls: 2,
          accounts: 1,
          measuredCalls: 1,
          reportedTokens: 350,
        },
      ],
      voiceSources: [
        { source: "taskilo", calls: 1, accounts: 1 },
        { source: "customer", calls: 1, accounts: 1 },
      ],
      voice: [
        {
          source: "taskilo",
          provider: "Example",
          model: "Example live",
          operation: "live",
          unit: "seconds",
          calls: 1,
          accounts: 1,
          measuredCalls: 0,
          reportedUnits: 0,
        },
        {
          source: "customer",
          provider: "Example",
          model: "Example voice",
          operation: "transcribe",
          unit: "seconds",
          calls: 1,
          accounts: 1,
          measuredCalls: 1,
          reportedUnits: 24,
        },
      ],
    },
    runs: { user: 2, messaging: 0, routine: 1, webhook: 0 },
  };
  await page.route("**/rpc/adminDashboard/activity", (route) =>
    route.fulfill({ json: { json: activity } }),
  );
  await page.route("**/rpc/adminDashboard/aiBilling", (route) =>
    route.fulfill({
      json: {
        json: {
          billingConfigured: true,
          creditPurchasesEnabled: true,
          models: [
            {
              provider: "Example",
              model: "Example hosted model",
              isDefault: true,
              connectionReady: true,
              ratePerMillion: { input: 1, output: 3, cacheRead: 0.1, cacheWrite: 1.5 },
            },
          ],
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/signupPolicy", (route) =>
    route.fulfill({ json: { json: { signupsEnabled: true, signupAllowlist: [] } } }),
  );
  await page.route("**/rpc/adminDashboard/accounts", (route) =>
    route.fulfill({
      json: {
        json: {
          accounts: [
            {
              id: "example-account",
              name: "Example account",
              email: "example@example.test",
              emailVerified: true,
              deactivated: false,
              createdAt: "2026-11-11T00:00:00.000Z",
            },
          ],
          nextCursor: null,
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/adoption", (route) =>
    route.fulfill({
      json: {
        json: {
          days: [],
          templates: [],
          coachUsers: 0,
          coachBots: 0,
          coachActive: 0,
          activeRoutines: 0,
          failedRoutines: 0,
          toolFailures: 0,
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/spend", (route) =>
    route.fulfill({
      json: {
        json: {
          paying: 0,
          started: 0,
          ended: 0,
          totalUsd: 0,
          hostedUsd: 0,
          unpriced: 0,
          bots: [],
          accounts: [],
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/profile", (route) =>
    route.fulfill({
      json: {
        json: {
          lastLogin: null,
          createdAt: "2026-11-11T00:00:00.000Z",
          verified: true,
          suspended: false,
          canManage: true,
          canReset: true,
          directoryManaged: false,
          bots: 1,
          methods: ["credential"],
          memberships: [],
          sessions: { rows: [], nextCursor: null },
        },
      },
    }),
  );
  await page.route("**/rpc/adminDashboard/accountUsage", (route) => {
    expect(route.request().postDataJSON().json).toEqual({ userId: "example-account" });
    return route.fulfill({ json: { json: { usage: activity.usage, runs: activity.runs } } });
  });
  await page.goto("http://localhost:5174/admin");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("Active bots", { exact: true })).toBeVisible();
  const logo = page.getByRole("banner").locator("img");
  await expect(logo).toBeVisible();
  await expect
    .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await captureScreenshot(page, testInfo, "admin-dashboard-overview");
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Daily sign-ups" })).toBeVisible();
  const models = page.getByRole("heading", { name: "Model usage" }).locator("..");
  await models.getByText("Taskilo provided", { exact: true }).click();
  await models.getByText("Customer connections", { exact: true }).click();
  await expect(models.getByRole("row", { name: /Example chat model/ })).toHaveCount(2);
  await expect(models.getByText("1 of 2 measured", { exact: true })).toBeVisible();
  const voice = page.getByRole("heading", { name: "Voice usage" }).locator("..");
  await voice.getByText("Taskilo provided", { exact: true }).click();
  await voice.getByText("Customer connections", { exact: true }).click();
  await expect(voice.getByRole("row", { name: /Live voice.*Unreported/ })).toBeVisible();
  await expect(voice.getByText("24 seconds", { exact: true })).toBeVisible();
  await page.getByText("Daily totals", { exact: true }).click();
  await expect(page.locator('time[datetime="2026-11-30"]')).toBeVisible();
  await page.getByText("Daily totals", { exact: true }).click();
  await expect(page.locator('time[datetime="2026-11-30"]')).toBeHidden();
  await captureScreenshot(page, testInfo, "admin-activity");
  await page.getByRole("link", { name: "People", exact: true }).click();
  await page.getByText("Dashboard administrators", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Revoke admin access for delegate@example.test" }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "admin-dashboard-administrators");
  await page.getByRole("button", { name: "View profile for Example account" }).click();
  await expect(page.getByText("Sign-in methods", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "admin-account-profile");
  await page.getByRole("button", { name: "Suspend account", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "View usage for Example account" }).click();
  const accountUsage = page.getByRole("dialog");
  await expect(
    accountUsage.getByRole("heading", { name: "Usage for Example account" }),
  ).toBeVisible();
  await expect(accountUsage.getByText("Customer connections", { exact: true })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Sign-in history", exact: true }).click();
  const signIn = page.getByText("e•••@example.test", { exact: true });
  await expect(signIn).toBeVisible();
  await captureScreenshot(page, testInfo, "admin-account-history");
  await page.getByRole("combobox", { name: "Platform", exact: true }).click();
  await page.getByRole("option", { name: "Desktop", exact: true }).click();
  await expect(page.getByText("No matching records", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Services", exact: true }).click();
  await page.getByRole("button", { name: "Set up Example provider" }).click();
  await expect(page.getByLabel("API key")).toHaveAttribute("type", "password");
  await captureScreenshot(page, testInfo, "admin-connector-setup");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Models", exact: true }).click();
  await expect(page).toHaveURL("http://localhost:5174/admin?section=services&service=models");
  await expect(page.getByText("Server model via Server provider")).toBeVisible();
  await page.getByRole("combobox", { name: "Provider" }).click();
  await page.getByRole("option", { name: "Example provider" }).click();
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveText(
    "Example Chat",
  );
  const key = page.getByLabel("API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("fake-key");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(key).toHaveAttribute("placeholder", "Saved");
  await expect(key).toHaveValue("");
  await captureScreenshot(page, testInfo, "admin-deployment-models");
  await expect(page.getByRole("banner").getByRole("link")).toHaveCount(0);
  await page.getByRole("link", { name: "AI & billing", exact: true }).click();
  await expect(page.getByRole("row", { name: /Example hosted model/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "admin-ai-billing");
});

test("signs out to the admin sign-in on the same host", async ({ page }) => {
  let signedIn = true;
  await page.route("**/api/auth/get-session*", (route) =>
    route.fulfill({ json: signedIn ? { user: { id: "dashboard-test-user" }, session: {} } : null }),
  );
  await page.route("**/api/auth/sign-out", (route) => {
    signedIn = false;
    return route.fulfill({ json: { success: true } });
  });
  await page.route("**/rpc/me", (route) =>
    route.fulfill({ json: { json: { canOpenAdminDashboard: false } } }),
  );
  await page.goto("http://localhost:5174/admin");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Admin sign in" })).toBeVisible();
  await expect(page).toHaveURL("http://localhost:5174/admin");
});
