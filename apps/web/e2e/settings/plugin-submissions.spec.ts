import { expect, test } from "@playwright/test";
import type { PluginSubmission, PluginSubmissionReview } from "@rakazo/contracts";
import { chooseOption } from "../helpers/helpers";

for (const viewport of [
  { width: 1440, height: 1000, theme: "light" },
  { width: 390, height: 844, theme: "dark" },
]) {
  test(`owner reviews a pinned revision with a reason (${viewport.width})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const row: PluginSubmission = {
      id: "fixture-submission",
      revision: 4,
      name: "Planning notes",
      email: "author@example.test",
      source: "https://github.com/example/planning-notes",
      logo: "https://tracker.example.test/logo.svg",
      website: null,
      claim: null,
      description: "<script>Literal submission description</script>",
      testing: "Use fixture data without credentials.",
      status: "pending",
      reason: null,
      createdAt: "2026-11-15T00:00:00Z",
      reviewedAt: null,
    };
    const mutations: PluginSubmissionReview[] = [],
      external: string[] = [];
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:"))
        external.push(request.url());
    });
    await page.route("**/api/auth/get-session*", (route) =>
      route.fulfill({
        json: {
          user: {
            id: "fixture-user",
            email: "owner@example.test",
            name: "Owner",
            emailVerified: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          session: {
            id: "fixture-session",
            userId: "fixture-user",
            token: "fixture-token",
            expiresAt: "2099-01-01T00:00:00Z",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        },
      }),
    );
    await page.route("/rpc/**", async (route) => {
      expect(route.request().headers()["x-rakazo-space-id"]).toBe("fixture-space");
      const path = new URL(route.request().url()).pathname.slice(5),
        input = route.request().postDataJSON()?.json;
      let result: unknown;
      if (path === "me") result = { isDeploymentOwner: true };
      else if (path === "marketplace/submissions")
        result = input.status === row.status ? [row] : [];
      else if (path === "marketplace/review") {
        expect(input.revision).toBe(row.revision);
        mutations.push(input);
        row.revision++;
        row.status = input.decision === "approve" ? "approved" : "rejected";
        row.reason = input.reason ?? null;
        result = row;
      } else throw new Error(`Unexpected RPC ${path}`);
      await route.fulfill({ json: { json: result } });
    });
    await page.goto(`/e2e/fixtures/plugin-submissions.html?theme=${viewport.theme}`);
    await expect(page.getByText(row.description, { exact: true })).toBeVisible();
    await page.getByText("Testing", { exact: true }).click();
    await expect(page.getByText(row.testing!, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("textbox", { name: "Reason", exact: true })
      .fill("Please document the requested permissions.");
    await page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }).click();
    await expect(page.getByText("No submissions", { exact: true })).toBeVisible();
    await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
    expect(mutations).toEqual([
      {
        id: row.id,
        revision: 4,
        decision: "reject",
        reason: "Please document the requested permissions.",
      },
    ]);
    await chooseOption(page.getByRole("combobox", { name: "Plugin submissions" }), "Rejected");
    await expect(page.getByText(row.reason!, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(external).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`review-${viewport.width}.png`),
      fullPage: true,
    });
  });
}
