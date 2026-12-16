import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import { expect, it } from "vitest";
import {
  browserActFromTool,
  browserNavigateFromTool,
  browserSnapshotFromTool,
} from "./browser/browser-tools.js";
import { ComputerBrowserProvider } from "./computers/screens/computer-browser.js";

const context: AdapterContext = {
  operationId: "dialog",
  traceId: "dialog",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};
const computer: ComputerRef = {
  id: "computer",
  botId: "bot",
  kind: "docker",
  providerRef: "computer",
};

it("preserves an unanswered question, partial progress and saved downloads through the tool", async () => {
  const browser = new ComputerBrowserProvider({
    liveDriver: async () => ({
      ok: false,
      completed: 1,
      uncertain: true,
      dialog: "confirm",
      error: "A confirm dialog is open",
      note: "Saved an earlier file",
      downloads: [{ name: "report.txt", path: "Downloads/report.txt", size: 4 }],
      fallback: "computer_act",
    }),
  });
  expect(
    await browserActFromTool(browser, computer, context, {
      actions: [
        { kind: "click", ref: "first" },
        { kind: "click", ref: "question" },
        { kind: "click", ref: "later" },
      ],
    }),
  ).toMatchObject({
    ok: false,
    completed: 1,
    uncertain: true,
    dialog: "confirm",
    note: expect.stringContaining("Saved an earlier file"),
    downloads: [{ name: "report.txt", size: 4 }],
  });
});

it("preserves dialog metadata on navigation and snapshot failures", async () => {
  const browser = new ComputerBrowserProvider({
    liveDriver: async () => ({
      ok: false,
      dialog: "prompt",
      note: "Page question",
      error: "A prompt dialog is open",
      fallback: "computer_act",
    }),
  });
  for (const result of [
    await browserNavigateFromTool(browser, computer, context, { url: "https://example.test" }),
    await browserSnapshotFromTool(browser, computer, context, {}),
  ]) {
    expect(result).toMatchObject({
      dialog: "prompt",
      note: expect.stringContaining("Page question"),
      fallback: "computer_act",
    });
  }
});

it("retains the reported alert note after a successful page read", async () => {
  const browser = new ComputerBrowserProvider({
    liveDriver: async () => ({
      ok: true,
      url: "https://example.test",
      title: "Fixture",
      tree: "Fixture",
      elements: [],
      note: "The page showed an alert, now closed",
    }),
  });
  expect(await browserSnapshotFromTool(browser, computer, context, {})).toMatchObject({
    note: "The page showed an alert, now closed",
  });
});
