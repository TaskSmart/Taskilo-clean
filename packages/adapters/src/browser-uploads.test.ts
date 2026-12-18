import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { browserActFromTool, parseBrowserActions } from "./browser/browser-tools.js";
import { FakeBrowserProvider } from "./browser/fake-browser.js";
import {
  resolveBotUploadPath,
  teamBotWorkspaceDirectory,
} from "./computers/screens/computer-support.js";

const context: AdapterContext = {
  operationId: "upload",
  traceId: "upload",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const computer: ComputerRef = { id: "c", botId: "b1", kind: "fake", providerRef: "c" };

describe("browser uploads", () => {
  it("normalizes paths and drops untrusted roots and extra fields", () => {
    expect(
      parseBrowserActions([
        {
          kind: "upload",
          ref: " e1 ",
          paths: [" result.csv "],
          roots: ["/"],
          origin: "https://foreign.test",
        },
      ]),
    ).toEqual([{ kind: "upload", ref: "e1", paths: ["result.csv"] }]);
  });
  it.each([
    undefined,
    [],
    [""],
    [null],
    [4],
    ["a\0b"],
    ["x".repeat(4097)],
    Array.from({ length: 11 }, () => "a"),
  ])("refuses malformed paths before dispatch: %j", async (paths) => {
    const browser = new FakeBrowserProvider();
    const act = vi.spyOn(browser, "act");
    expect(
      await browserActFromTool(browser, computer, context, {
        actions: [{ kind: "upload", ref: "e1", paths }],
      }),
    ).toMatchObject({ ok: false, uncertain: false });
    expect(act).not.toHaveBeenCalled();
  });
  it("maps bot and shared paths with only executor-provided roots", async () => {
    const browser = new FakeBrowserProvider();
    const act = vi
      .spyOn(browser, "act")
      .mockResolvedValue({ ok: true, completed: 1, url: "https://fixture.test", title: "Fixture" });
    await browserActFromTool(
      browser,
      computer,
      context,
      {
        actions: [
          { kind: "upload", ref: "e1", paths: ["report.csv", "shared/public.csv"], roots: ["."] },
        ],
      },
      {
        resolveUploadPath: (path) => resolveBotUploadPath("team", "b1", path),
        uploadRoots: [teamBotWorkspaceDirectory("b1"), "shared"],
      },
    );
    expect(act).toHaveBeenCalledWith(
      computer,
      {
        actions: [
          {
            kind: "upload",
            ref: "e1",
            paths: ["bots/b1/report.csv", "shared/public.csv"],
            roots: ["bots/b1", "shared"],
          },
        ],
        signal: context.signal,
      },
      context,
    );
  });
  it.each(["bots/b2/private.csv", "../private.csv", "shared/../bots/b2/private.csv"])(
    "preflights confinement before earlier clicks: %s",
    async (path) => {
      const browser = new FakeBrowserProvider();
      const act = vi.spyOn(browser, "act");
      expect(
        await browserActFromTool(
          browser,
          computer,
          context,
          {
            actions: [
              { kind: "click", ref: "e0" },
              { kind: "upload", ref: "e1", paths: [path] },
            ],
          },
          {
            resolveUploadPath: (path) => resolveBotUploadPath("team", "b1", path),
            uploadRoots: ["bots/b1", "shared"],
          },
        ),
      ).toMatchObject({ ok: false, uncertain: false });
      expect(act).not.toHaveBeenCalled();
    },
  );
  it("reports an in-process session's unsupported upload without false success", async () => {
    const browser = new FakeBrowserProvider({
      pages: { "https://fixture.test/": { html: '<label>Attachment<input type="file"></label>' } },
    });
    await browser.navigate(computer, { url: "https://fixture.test/" }, context);
    const snapshot = await browser.snapshot(computer, {}, context);
    const result = await browserActFromTool(browser, computer, context, {
      actions: [{ kind: "upload", ref: snapshot.elements[0]!.ref, paths: ["fixture.txt"] }],
    });
    expect(result).toMatchObject({ ok: false, completed: 0, fallback: "computer_act" });
  });
});
