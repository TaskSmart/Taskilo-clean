import { expect, test } from "@playwright/test";
import { captureScreenshot } from "../helpers/helpers";

test("diagrams render in both themes, copy source, and preserve malformed or streaming code", async ({
  page,
}, testInfo) => {
  await page.goto("/e2e/fixtures/markdown-diagram.html");
  const diagram = page.locator(".rk-chat-mermaid img");
  await expect(diagram).toBeVisible();
  await expect
    .poll(() =>
      diagram.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0),
    )
    .toBe(true);
  const dark = await diagram.getAttribute("src");
  expect(decodeURIComponent(dark!)).toContain("Review");
  await expect(page.locator("pre")).toBeHidden();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy diagram source" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("graph LR; A[Clone]-->B[Test]-->C[Review]");
  await captureScreenshot(page, testInfo, "diagram-dark");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await expect.poll(() => diagram.getAttribute("src")).not.toBe(dark);
  await expect(diagram).toBeVisible();
  await captureScreenshot(page, testInfo, "diagram-light");
  for (const state of [
    { markdown: "```mermaid\nnot a diagram\n```", streaming: false },
    { markdown: "```mermaid\ngraph LR; A-->B", streaming: true },
  ]) {
    await page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent("diagram-update", { detail })),
      state,
    );
    await expect(page.locator("pre")).toBeVisible();
    await expect(diagram).toHaveCount(0);
    await expect(page.locator("pre")).toContainText(state.streaming ? "graph LR" : "not a diagram");
  }
});
