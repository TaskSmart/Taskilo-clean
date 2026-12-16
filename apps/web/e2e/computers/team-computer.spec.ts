import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  openBotPanel,
  rpc,
  signup,
} from "../helpers/helpers";

test("Team Computer gives bots a home folder plus shared space while Private stays isolated", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const personalMarker = `personal-${stamp}`;
  const sharedMarker = `shared-${stamp}`;
  const privateMarker = `private-${stamp}`;
  await signup(page, `team-computer-${stamp}@rakazo.test`, "password12", "Team Computer");
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  await openComputerPanel(page);
  await expect(page.getByText("Team Computer", { exact: true }).last()).toBeVisible();
  await captureScreenshot(page, testInfo, "41-team-computer");
  const writerId = await createNamedBot(page, "Writer", { computerMode: "team" });
  await sendAndWait(
    page,
    writerId,
    `write a file in your home called notes/result.txt that says ${personalMarker}`,
  );
  await expect(readFile(page, writerId, "notes/result.txt")).resolves.toContain(personalMarker);
  await expect(readFileResponse(page, chiefId, "notes/result.txt")).resolves.toMatchObject({
    ok: false,
  });
  await expect(readFile(page, chiefId, `bots/${writerId}/notes/result.txt`)).resolves.toContain(
    personalMarker,
  );
  await captureScreenshot(page, testInfo, "42-team-bot-home-folder");
  await sendAndWait(
    page,
    writerId,
    `write a file called shared/notes/result.txt that says ${sharedMarker}`,
  );
  await expect(readFile(page, chiefId, "shared/notes/result.txt")).resolves.toContain(sharedMarker);
  const privateId = await createNamedBot(page, "Private Writer", { computerMode: "dedicated" });
  await openComputerPanel(page);
  await expect(page.getByText(/Private Writer['’]s screen/).last()).toBeVisible();
  await captureScreenshot(page, testInfo, "43-private-computer");
  await expect(readFileResponse(page, privateId, "notes/result.txt")).resolves.toMatchObject({
    ok: false,
  });
  await sendAndWait(
    page,
    privateId,
    `write a file in your home called notes/result.txt that says ${privateMarker}`,
  );
  await expect(readFile(page, privateId, "notes/result.txt")).resolves.toContain(privateMarker);
  await expect(readFileResponse(page, chiefId, "notes/result.txt")).resolves.toMatchObject({
    ok: false,
  });
  await setComputerMode(page, "Private Writer", privateId, "team");
  await expect(readFileResponse(page, privateId, "notes/result.txt")).resolves.toMatchObject({
    ok: false,
  });
  await expect(readFile(page, privateId, "shared/notes/result.txt")).resolves.toContain(
    sharedMarker,
  );
  await captureScreenshot(page, testInfo, "44-private-bot-joined-team-computer");
  await setComputerMode(page, "Private Writer", privateId, "dedicated");
  await expect(readFile(page, privateId, "notes/result.txt")).resolves.toContain(privateMarker);
  await expect(readFile(page, writerId, "notes/result.txt")).resolves.toContain(personalMarker);
  await captureScreenshot(page, testInfo, "45-private-computer-restored");
});

test("user control leaves another Team bot's screen available", async ({ page }, testInfo) => {
  const stamp = Date.now();
  const marker = `after-release-${stamp}`;
  await signup(page, `team-control-${stamp}@rakazo.test`, "password12", "Team Control");
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  const workerId = await createNamedBot(page, "Worker", { computerMode: "team" });
  await page.goto(`/app/${chiefId}`);
  await page.getByTitle("Agent computer").click();
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  await page
    .getByTestId("computer-chrome")
    .getByRole("button", { name: "Take control", exact: true })
    .click();
  await expect(page.getByText("You have control", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close computer" }).click();
  await page.goto(`/app/${workerId}`);
  const workerRunId = await sendMessage(
    page,
    `write a file in your home called notes/result.txt that says ${marker}`,
  );
  await waitForRun(page, workerId, workerRunId);
  await expect(
    rpc<{
      controlHolder: string;
      controlBotId: string | null;
    }>(page, "computer/status", {
      botId: workerId,
    }),
  ).resolves.toMatchObject({ controlHolder: "user", controlBotId: chiefId });
  await expect(readFile(page, workerId, "notes/result.txt")).resolves.toContain(marker);
  await captureScreenshot(page, testInfo, "46-team-computer-user-control-allows-parallel-bot");
  const releasedControl = await rpc<{
    controlLeaseId: string | null;
    controlRequestId: string | null;
  }>(page, "computer/status", { botId: chiefId });
  await rpc(page, "computer/release", {
    botId: chiefId,
    reason: "done",
    leaseId: releasedControl.controlLeaseId ?? undefined,
    requestId: releasedControl.controlRequestId ?? undefined,
  });
  await expect(
    rpc<{
      controlHolder: string;
      controlBotId: string | null;
    }>(page, "computer/status", {
      botId: chiefId,
    }),
  ).resolves.toMatchObject({ controlHolder: "bot", controlBotId: null });
  await expect(readFileResponse(page, chiefId, "notes/result.txt")).resolves.toMatchObject({
    ok: false,
  });
  await captureScreenshot(page, testInfo, "47-team-computer-control-released");
});

test("opening and releasing the computer keep a view-only stream with maintenance available", async ({
  page,
}, testInfo) => {
  await signup(page, `view-only-${Date.now()}@rakazo.test`, "password12", "Computer");
  await completeOnboarding(page);
  let takeovers = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/computer/takeover")) takeovers += 1;
  });
  await openComputerPanel(page);
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  const chrome = page.getByTestId("computer-chrome");
  const screen = page.getByTitle("Bot screen").last();
  const take = chrome.getByRole("button", { name: "Take control", exact: true });
  const release = chrome.getByRole("button", { name: "Release control", exact: true });
  const more = chrome.getByRole("button", { name: "More computer actions" });
  const checkViewOnly = async () => {
    await expect(take).toBeVisible();
    await expect(release).toHaveCount(0);
    await expect(screen).toHaveAttribute("src", /view_only=true/);
    await expect(screen).toHaveCSS("pointer-events", "none");
    await more.click();
    await expect(page.getByRole("menuitem", { name: "Recover computer" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Reset computer" })).toBeVisible();
    await more.click();
  };
  await checkViewOnly();
  expect(takeovers).toBe(0);
  await captureScreenshot(page, testInfo, "computer-open-view-only");
  await take.click();
  await expect(release).toBeVisible();
  await expect(take).toHaveCount(0);
  await expect(screen).toHaveAttribute("src", /view_only=false/);
  await expect(screen).toHaveCSS("pointer-events", "auto");
  expect(takeovers).toBe(1);
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Recover computer" })).toBeVisible();
  await more.click();
  await captureScreenshot(page, testInfo, "computer-controlling");
  await release.click();
  await checkViewOnly();
  expect(takeovers).toBe(1);
  await captureScreenshot(page, testInfo, "computer-released-view-only");
  await chrome.getByRole("button", { name: "Close computer" }).click();
  await expect(chrome).toBeHidden();
});

test("a failed control release keeps the computer open for retry", async ({ page }, testInfo) => {
  await signup(page, `team-release-${Date.now()}@rakazo.test`, "password12", "Team Release");
  await completeOnboarding(page);
  await page.getByTitle("Agent computer").click();
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  const chrome = page.getByTestId("computer-chrome");
  await chrome.getByRole("button", { name: "Take control", exact: true }).click();
  const release = chrome.getByRole("button", { name: "Release control", exact: true });
  await expect(release).toBeVisible();
  await page.route("**/rpc/computer/release", (route) =>
    route.fulfill({ status: 500, body: "release unavailable" }),
  );
  await release.click();
  await expect(page.getByText("Could not continue", { exact: true }).last()).toBeVisible();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  await captureScreenshot(page, testInfo, "48-team-computer-release-retry");
  await page.unroute("**/rpc/computer/release");
  await release.click();
  await expect(chrome.getByRole("button", { name: "Take control", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
});

test("an active Team bot must be stopped before user takeover", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(
    page,
    `active-team-control-${stamp}@rakazo.test`,
    "password12",
    "Active Team Control",
  );
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  await sendMessage(page, "keep working until I stop you");
  await expect
    .poll(async () => (await threadSnapshot(page, chiefId)).run?.status ?? "idle")
    .toBe("running");
  await captureScreenshot(page, testInfo, "48-active-team-bot-blocks-takeover");
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            state: string;
          }>(page, "computer/status", { botId: chiefId })
        ).state,
    )
    .toBe("running");
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            busyBotName: string | null;
          }>(page, "computer/status", {
            botId: chiefId,
          })
        ).busyBotName,
    )
    .not.toBeNull();
  const takeover = await page.request.post("/rpc/computer/takeover", {
    data: { json: { botId: chiefId } },
  });
  expect(takeover.status()).toBe(409);
  await expect
    .poll(async () => (await threadSnapshot(page, chiefId)).run?.status ?? "idle")
    .toBe("running");
  await page.getByTitle("Agent computer").click();
  const sidePanel = page.getByTestId("side-panel");
  await expect(sidePanel.getByRole("button", { name: /Take control/i })).toHaveCount(0);
  await page.getByTestId("computer-preview").hover();
  const openBusy = sidePanel.getByTestId("computer-preview-open");
  await expect(openBusy).toBeVisible();
  await expect(openBusy.getByText("Open", { exact: true })).toBeVisible();
  await openBusy.click();
  const chrome = page.getByTestId("computer-chrome");
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  // Open while the bot is busy must not grant control (takeover stays blocked).
  await expect(chrome.getByText("You have control", { exact: true })).toHaveCount(0);
  await expect(chrome.getByRole("button", { name: /Take control/i })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "48b-open-while-busy-no-control");
  await page.getByRole("button", { name: "Close computer" }).click();
  // Stop through the shell so the client refreshes computer status (API stop alone
  // does not emit a terminal thread event).
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await waitForIdle(page, chiefId);
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            busyBotName: string | null;
          }>(page, "computer/status", {
            botId: chiefId,
          })
        ).busyBotName,
    )
    .toBeNull();
  // After stop, opening stays view-only until Take control is clicked.
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  await expect(chrome.getByText("You have control", { exact: true })).toHaveCount(0);
  await chrome.getByRole("button", { name: "Take control", exact: true }).click();
  await expect(chrome.getByText("You have control", { exact: true })).toBeVisible();
  await expect(chrome.getByRole("button", { name: "Release control", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "49-team-computer-open-after-stop");
  await chrome.getByRole("button", { name: "Release control", exact: true }).click();
  await expect(chrome.getByRole("button", { name: "Take control", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
});

test("opening and releasing the computer keep a view-only stream; a failed release can be retried", async ({
  page,
}, testInfo) => {
  await signup(page, `view-only-${Date.now()}@rakazo.test`, "password12", "Computer");
  await completeOnboarding(page);
  let takeovers = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/computer/takeover")) takeovers += 1;
  });
  await openComputerPanel(page);
  await captureScreenshot(page, testInfo, "computer-tab-asleep");
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  const chrome = page.getByTestId("computer-chrome");
  const screen = page.getByTitle("Bot screen").last();
  const take = chrome.getByRole("button", { name: "Take control", exact: true });
  const release = chrome.getByRole("button", { name: "Hand back control", exact: true });
  // The overlay covers the conversation header, which drags the desktop window.
  await expect(chrome).toHaveCSS("-webkit-app-region", "no-drag");
  const checkViewOnly = async () => {
    await expect(take).toBeVisible();
    await expect(release).toHaveCount(0);
    await expect(screen).toHaveAttribute("src", /view_only=true/);
    await expect(screen).toHaveCSS("pointer-events", "none");
  };
  await checkViewOnly();
  expect(takeovers).toBe(0);
  await captureScreenshot(page, testInfo, "computer-open-view-only");
  await take.click();
  await expect(release).toBeVisible();
  await expect(take).toHaveCount(0);
  await expect(screen).toHaveAttribute("src", /view_only=false/);
  await expect(screen).toHaveCSS("pointer-events", "auto");
  expect(takeovers).toBe(1);
  await captureScreenshot(page, testInfo, "computer-controlling");
  await release.click();
  await checkViewOnly();
  expect(takeovers).toBe(1);
  await captureScreenshot(page, testInfo, "computer-released-view-only");
  await page.getByRole("button", { name: "Close computer" }).click();
  await expect(page.getByTitle("Bot screen preview")).toBeVisible();
  await captureScreenshot(page, testInfo, "computer-tab-running");
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  await expect(take).toBeVisible();
  // A release that fails keeps the computer open so it can be retried.
  await take.click();
  await expect(release).toBeVisible();
  await page.route("**/rpc/computer/release", (route) =>
    route.fulfill({ status: 500, body: "release unavailable" }),
  );
  await release.click();
  await expect(page.getByText("Could not continue", { exact: true }).last()).toBeVisible();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  await captureScreenshot(page, testInfo, "48-team-computer-release-retry");
  await page.unroute("**/rpc/computer/release");
  await release.click();
  await expect(take).toBeVisible();
  await chrome.getByRole("button", { name: "Close computer" }).click();
  await expect(chrome).toBeHidden();
});

test("a person can take control while a Team bot works", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(
    page,
    `active-team-control-${stamp}@rakazo.test`,
    "password12",
    "Active Team Control",
  );
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  await sendMessage(page, "keep working until I stop you");
  await expect
    .poll(async () => (await threadSnapshot(page, chiefId)).run?.status ?? "idle")
    .toBe("running");
  await captureScreenshot(page, testInfo, "48-active-team-bot-working");
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            state: string;
          }>(page, "computer/status", { botId: chiefId })
        ).state,
    )
    .toBe("running");
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            busyBotName: string | null;
          }>(page, "computer/status", {
            botId: chiefId,
          })
        ).busyBotName,
    )
    .not.toBeNull();
  // A person can take control while the bot works; the bot's screen actions wait or are refused.
  await openBotPanel(page);
  const sidePanel = page.getByTestId("side-panel");
  await page.getByTestId("computer-preview").hover();
  await sidePanel.getByTestId("computer-preview-open").click();
  const chrome = page.getByTestId("computer-chrome");
  await chrome.getByRole("button", { name: "Take control", exact: true }).click();
  await expect(
    chrome.getByRole("button", { name: "Hand back control", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "48b-take-control-while-busy");
  // Closing the computer hands control back.
  await page.getByRole("button", { name: "Close computer" }).click();
  await expect
    .poll(
      async () =>
        (
          await rpc<{
            controlHolder: string;
          }>(page, "computer/status", {
            botId: chiefId,
          })
        ).controlHolder,
    )
    .toBe("none");
});

async function openComputerPanel(page: Page) {
  await openBotPanel(page);
  await expect(page.getByTestId("computer-preview")).toBeVisible();
  await expect(page.getByTestId("computer-preview-open")).toHaveCount(1);
}

async function sendMessage(page: Page, text: string) {
  const composer = page.getByPlaceholder(/Message/);
  await composer.fill(text);
  const sent = page.waitForResponse(
    (response) =>
      response.url().includes("/rpc/threads/send") && response.request().method() === "POST",
  );
  await page.keyboard.press("Enter");
  const response = await sent;
  expect(response.ok()).toBe(true);
  const result = (await response.json()) as {
    json?: {
      runId?: string;
    };
  };
  if (!result.json?.runId) throw new Error("threads/send did not return a run id");
  return result.json.runId;
}

function threadSnapshot(page: Page, botId: string) {
  return rpc<{
    run: {
      id: string;
      status: string;
    } | null;
    messages: Array<{
      runId?: string | null;
    }>;
  }>(page, "threads/get", { botId });
}

async function waitForIdle(page: Page, botId: string) {
  await expect
    .poll(async () => (await threadSnapshot(page, botId)).run?.status ?? "idle", { timeout: 30000 })
    .toBe("idle");
}

async function waitForRun(page: Page, botId: string, runId: string) {
  await expect
    .poll(
      async () => {
        const { messages, run } = await threadSnapshot(page, botId);
        return !run && messages.some((message) => message.runId === runId);
      },
      { timeout: 30000 },
    )
    .toBe(true);
}

async function sendAndWait(page: Page, botId: string, text: string) {
  await waitForRun(page, botId, await sendMessage(page, text));
}

async function setComputerMode(
  page: Page,
  name: string,
  botId: string,
  mode: "team" | "dedicated",
) {
  await rpc(page, "bots/setComputer", { botId, mode });
  await page.reload();
  await expect(page.getByPlaceholder(`Message ${name}`)).toBeVisible();
}

async function readFile(page: Page, botId: string, path: string) {
  return (await rpc<{ content: string }>(page, "computer/readFile", { botId, path })).content;
}

async function readFileResponse(page: Page, botId: string, path: string) {
  const response = await page.request.post("/rpc/computer/readFile", {
    data: { json: { botId, path } },
  });
  expect(response.status()).toBeLessThan(500);
  return { ok: response.ok() };
}
