import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import { browserActFromTool } from "./browser/browser-tools.js";
import { ComputerBrowserProvider } from "./computers/screens/computer-browser.js";

const context: AdapterContext = {
  operationId: "tabs",
  traceId: "tabs",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const computer: ComputerRef = { id: "c", botId: "b", kind: "docker", providerRef: "c" };
describe("page browser tab notices", () => {
  it("retains popup notices alongside tool fallback guidance", async () => {
    const browser = new ComputerBrowserProvider({
      liveDriver: async () => ({
        ok: false,
        completed: 1,
        uncertain: false,
        title: "Popup",
        fallback: "computer_act",
        tree: "fresh refs",
        elements: [],
        note: "A new tab opened",
        error: "Remaining actions were not run",
      }),
    });
    const result = await browserActFromTool(browser, computer, context, {
      actions: [
        { kind: "click", ref: "open" },
        { kind: "click", ref: "old" },
      ],
    });
    expect(result).toMatchObject({ ok: false, completed: 1, uncertain: false, tree: "fresh refs" });
    expect(result).toMatchObject({ note: expect.stringContaining("A new tab opened") });
    expect(result).toMatchObject({
      note: expect.stringContaining("Do not replay completed or uncertain actions"),
    });
  });
  it("preserves the popup snapshot and confirmed progress on an interrupted batch", async () => {
    const browser = new ComputerBrowserProvider({
      liveDriver: async () => ({
        ok: false,
        completed: 1,
        uncertain: false,
        url: "https://popup.test",
        title: "Popup",
        fallback: "computer_act",
        tree: "fresh refs",
        elements: [{ ref: "fresh", role: "button", name: "Continue" }],
        note: "A new tab opened",
        error: "Remaining actions were not run",
      }),
    });
    expect(
      await browser.act(
        computer,
        {
          actions: [
            { kind: "click", ref: "open" },
            { kind: "click", ref: "old" },
          ],
        },
        context,
      ),
    ).toMatchObject({
      ok: false,
      completed: 1,
      uncertain: false,
      tree: "fresh refs",
      elements: [{ ref: "fresh" }],
      note: "A new tab opened",
    });
  });
  it("keeps bounded helper notices on navigate, snapshot and completed actions", async () => {
    const browser = new ComputerBrowserProvider({
      liveDriver: async () => ({
        ok: true,
        completed: 1,
        url: "https://popup.test",
        title: "Popup",
        fallback: "computer_act",
        tree: "fresh",
        elements: [],
        note: "A new tab opened",
      }),
    });
    expect(await browser.navigate(computer, { url: "https://popup.test" }, context)).toMatchObject({
      note: "A new tab opened",
    });
    expect(await browser.snapshot(computer, {}, context)).toMatchObject({
      note: "A new tab opened",
    });
    expect(
      await browser.act(computer, { actions: [{ kind: "click", ref: "open" }] }, context),
    ).toMatchObject({ note: "A new tab opened" });
  });
});
