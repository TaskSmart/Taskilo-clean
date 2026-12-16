import { expect, test } from "@playwright/test";
import type { MemoryDocument } from "@rakazo/contracts";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test("memory coverage and concurrent edit recovery use the real API", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `memory-coverage-${stamp}@rakazo.test`, "password12", "Memory test");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const botId = activeBotId(page);
  const notes = await rpc<MemoryDocument[]>(page, "memory/list", { botId, scope: "bot" });
  const note = notes.find((entry) => entry.path === "MEMORY.md")!;
  await rpc(page, "memory/update", {
    documentId: note.id,
    expectedRevision: note.revision,
    content: `Older fact\n${"🙂".repeat(10_000)}\nRecent fact`,
  });
  await page
    .locator("main")
    .getByRole("button", { name: /^Chief/ })
    .click();
  const settings = page.getByTestId("bot-settings");
  await settings.getByText("Advanced", { exact: true }).click();
  const memory = settings.getByTestId("bot-knowledge-memory");
  await expect(memory.getByTestId("memory-budget-note")).toContainText(
    "KB of memory no longer reaches the bot.",
  );
  await memory.getByTestId("memory-budget-note").scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "memory-prompt-coverage");
  const row = memory.getByRole("button", { name: /MEMORY\.md/ });
  await row.click();
  const editor = memory.locator("textarea");
  await editor.fill("My unsaved correction");
  const latest = (await rpc<MemoryDocument[]>(page, "memory/list", { botId, scope: "bot" })).find(
    (entry) => entry.id === note.id,
  )!;
  await rpc(page, "memory/update", {
    documentId: note.id,
    expectedRevision: latest.revision,
    content: "Concurrent fact",
  });
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    memory.getByText("Document changed. Reopen to edit the latest version."),
  ).toBeVisible();
  await expect(editor).toHaveValue("My unsaved correction");
  await memory
    .getByText("Document changed. Reopen to edit the latest version.")
    .scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "memory-revision-conflict");
  await memory.getByRole("button", { name: "Cancel", exact: true }).click();
  await row.click();
  await expect(editor).toHaveValue("Concurrent fact");
  await editor.fill("Merged correction");
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(memory.getByTestId("memory-budget-note")).toHaveCount(0);
  expect(await rpc<MemoryDocument[]>(page, "memory/list", { botId, scope: "bot" })).toContainEqual(
    expect.objectContaining({ content: "Merged correction" }),
  );
});
