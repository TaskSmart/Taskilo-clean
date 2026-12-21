import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import { expect, it } from "vitest";
import {
  browserActFromTool,
  browserNavigateFromTool,
  browserSnapshotFromTool,
} from "./browser/browser-tools.js";
import { ComputerBrowserProvider } from "./computers/screens/computer-browser.js";

const context: AdapterContext = {
  operationId: "load",
  traceId: "load",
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
for (const command of ["navigate", "snapshot", "act"] as const)
  it(`retains loading state and available page content through ${command}`, async () => {
    const browser = new ComputerBrowserProvider({
      liveDriver: async () => ({
        ok: true,
        completed: 1,
        loading: true,
        url: "https://example.test",
        title: "Fixture",
        tree: "Updating",
        elements: [{ ref: "fresh", role: "button", name: "Continue" }],
      }),
    });
    const result =
      command === "navigate"
        ? await browserNavigateFromTool(browser, computer, context, { url: "https://example.test" })
        : command === "snapshot"
          ? await browserSnapshotFromTool(browser, computer, context, {})
          : await browserActFromTool(browser, computer, context, {
              actions: [{ kind: "click", ref: "old" }],
            });
    expect(result).toMatchObject({ loading: true, tree: "Updating", elements: [{ ref: "fresh" }] });
    expect(result).not.toHaveProperty("fallback", "computer_act");
    if (command === "act") expect(result).toMatchObject({ ok: true, completed: 1 });
  });

it("keeps confirmed action progress when a later loading result also needs desktop controls", async () => {
  const browser = new ComputerBrowserProvider({
    liveDriver: async () => ({
      ok: false,
      completed: 1,
      uncertain: false,
      loading: true,
      url: "https://example.test",
      title: "Fixture",
      tree: "Updating",
      elements: [],
      error: "Another control needs desktop tools",
      fallback: "computer_act",
    }),
  });
  expect(
    await browserActFromTool(browser, computer, context, {
      actions: [
        { kind: "click", ref: "first" },
        { kind: "click", ref: "later" },
      ],
    }),
  ).toMatchObject({ ok: false, completed: 1, uncertain: false, loading: true, tree: "Updating" });
});
