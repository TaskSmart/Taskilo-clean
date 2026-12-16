import { expect, test } from "@playwright/test";
import { TASKILO_USE_CASES } from "../src/use-cases";

test("playbook planner recommends and filters actionable workflows", async ({ page }) => {
  await page.goto("/use-cases/");
  await page
    .locator('astro-island[component-export="UseCaseExplorer"]:not([ssr])')
    .waitFor({ state: "attached" });

  await expect(page).toHaveTitle(/AI Agent Use Cases/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Real AI work");
  await expect(page.locator(".use-case-card")).toHaveCount(TASKILO_USE_CASES.length);

  await page
    .getByLabel("Describe the work")
    .fill("Review software bugs, reproduce them in my local repository, and prepare a safe fix.");
  await page.getByRole("button", { name: "Build my plan" }).click();

  await expect(
    page.locator(".use-case-results").getByRole("heading", { name: "Software bug triage" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\?q=/);

  await page.getByRole("button", { name: "Engineering" }).click();
  await expect(page.locator(".use-case-card")).toHaveCount(1);
  await expect(page.locator(".use-case-library__count")).toHaveText("1 playbook");
});

test("playbook detail exposes setup, safety, and machine-readable alternatives", async ({
  page,
}) => {
  await page.goto("/use-cases/software-bug-triage/");

  await expect(page.getByRole("heading", { level: 1 })).toContainText("local coding agent");
  await expect(page.locator(".use-case-steps li")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "Permissions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Keep a human/ })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://taskilo.ai/use-cases/software-bug-triage/",
  );
  await expect(page.locator('link[type="text/markdown"]')).toHaveAttribute(
    "href",
    "/use-cases/software-bug-triage.md",
  );
  expect(await page.locator('script[type="application/ld+json"]').textContent()).toContain("HowTo");
});

test("playbook library stays usable on a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/use-cases/");
  await page
    .locator('astro-island[component-export="UseCaseExplorer"]:not([ssr])')
    .waitFor({ state: "attached" });

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByLabel("Describe the work")).toBeVisible();
  await expect(page.locator(".use-case-card").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
