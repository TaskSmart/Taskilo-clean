import { expect, test } from "@playwright/test";

test.skip(
  !process.env.TASKILO_MARKETPLACE_E2E,
  "Requires the offline marketplace catalog and configured app origin",
);

// Run against a static build with TASKILO_INTEGRATION_CATALOG pointing to the offline fixture.
test("public form validates and sends a credential-free submission under the built CSP", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bodies: Record<string, unknown>[] = [];
  await page.route("https://**", (route) => route.abort());
  await page.route("https://app.example.test/api/v1/**", (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "content-type",
        },
      });
    expect(route.request().headers().cookie).toBeUndefined();
    expect(route.request().headers().referer).toBeUndefined();
    bodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      headers: { "access-control-allow-origin": "*" },
      json: { status: "pending" },
    });
  });
  await page.goto("/plugins/submit/");
  const policy = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute("content");
  expect(policy).toContain("https://app.example.test");
  expect(policy).not.toMatch(/script-src[^;]*'unsafe/);
  await page.getByRole("button", { name: "Submit plugin" }).click();
  await expect(page.getByRole("alert")).toContainText("Check the highlighted fields");
  expect(bodies).toEqual([]);
  await page.getByLabel("Email", { exact: false }).fill("author@example.test");
  await page.getByLabel("Plugin name").fill("Fixture plugin");
  await page.getByLabel("Logo URL").fill("example.test/logo.svg");
  await page.getByLabel("GitHub repository").fill("github.com/example/plugin");
  await page.getByLabel("Description").fill("A fixture plugin");
  await page.getByLabel("Testing instructions").fill("Try the fixture data");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Submit plugin" }).click();
  await expect(page.getByRole("status")).toContainText("awaiting review");
  expect(bodies).toEqual([
    {
      email: "author@example.test",
      name: "Fixture plugin",
      logo: "https://example.test/logo.svg",
      source: "https://github.com/example/plugin",
      description: "A fixture plugin",
      testing: "Try the fixture data",
      tested: true,
    },
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("public-submission.png"), fullPage: true });
});
test("catalog search, action permissions, Markdown and claim confirmation pages", async ({
  page,
  request,
}, testInfo) => {
  await page.route("https://**", (route) => route.abort());
  await page.goto("/integrations/");
  await page.getByLabel("Find an app").fill("Fixture App");
  await expect(page.locator("[data-integration]:visible")).toHaveCount(1);
  await page.getByRole("link", { name: "Fixture App", exact: true }).click();
  await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(page.locator('link[type="text/markdown"]')).toHaveAttribute(
    "href",
    "/integrations/fixture-app.md",
  );
  const markdown = await request.get("/integrations/fixture-app.md");
  expect(await markdown.text()).toContain("Read notes");
  await page.getByRole("link", { name: "Claim this page" }).click();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  await page.getByLabel("Work email").fill("owner@fixture.example.test");
  await page.getByLabel("Your app's website").fill("fixture.example.test");
  const claims: unknown[] = [];
  await page.route("https://app.example.test/api/v1/integration-claims", (route) => {
    if (route.request().method() !== "OPTIONS") claims.push(route.request().postDataJSON());
    return route.fulfill({
      status: route.request().method() === "OPTIONS" ? 204 : 201,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type",
      },
      body: "",
    });
  });
  await page.getByRole("button", { name: "Request confirmation" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Check your email" })).toBeVisible();
  expect(claims).toEqual([
    {
      claim: "fixture-app",
      name: "Fixture App",
      email: "owner@fixture.example.test",
      website: "https://fixture.example.test",
    },
  ]);
  await page.goto("/integrations/fixture-app/claim/?confirmed=1");
  await expect(page.getByText("Your email is confirmed", { exact: false })).toBeVisible();
  await expect(page.locator("form[data-submission]")).toBeHidden();
  await page.goto("/integrations/fixture-app/claim/?expired=1");
  await expect(page.getByRole("alert").filter({ hasText: "expired" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("integration-claim.png"), fullPage: true });
});
