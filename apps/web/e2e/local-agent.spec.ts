import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  chooseOption,
  completeOnboarding,
  openUserSettings,
  signup,
} from "./helpers/helpers";

test("local coding agents show paired hosts, explicit grants, and offline recovery", async ({
  page,
}, testInfo) => {
  await page.route("**/api/v1/local-agent/devices", (route) =>
    route.fulfill({
      json: {
        devices: [
          {
            hostId: "fixture-host",
            name: "Fixture desktop",
            os: "linux",
            appVersion: "1.0",
            protocolVersion: 1,
            state: "offline",
            lastSeenAt: "2026-10-19T12:00:00Z",
            revokedAt: null,
            runtimes: [
              {
                runtimeId: "codex",
                availability: "ready",
                authentication: "authenticated",
                version: "1.0",
                checkedAt: "2026-10-19T12:00:00Z",
                capabilities: {
                  approvals: true,
                  cancellation: true,
                  resume: true,
                  modelDiscovery: false,
                  plans: true,
                  fileChanges: true,
                  usage: true,
                },
              },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/local-agent/devices/fixture-host/grants", (route) =>
    route.fulfill({ json: { grants: [] } }),
  );
  await signup(page, `local-agent-${Date.now()}@rakazo.test`, "password12", "Local agents");
  await completeOnboarding(page);
  const settings = await openUserSettings(page, "models");
  await settings.getByText("Local coding agent", { exact: true }).click();
  await chooseOption(settings.getByLabel("Connected computer"), "Fixture desktop (Offline)");
  await expect(settings.getByText("Fixture desktop · linux", { exact: false })).toBeVisible();
  await expect(
    settings.getByText(
      "Open Taskilo desktop on Fixture desktop and reconnect it to run local tasks.",
    ),
  ).toBeVisible();
  await expect(
    settings.getByText("Approve a working folder in Taskilo desktop on Fixture desktop."),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "local-agent-paired-computer-offline");
});
