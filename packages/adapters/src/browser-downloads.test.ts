import type { AdapterContext, ComputerRef, PageBrowserCommand } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  browserActFromTool,
  browserNavigateFromTool,
  browserSnapshotFromTool,
} from "./browser/browser-tools.js";
import { ComputerBrowserProvider } from "./computers/screens/computer-browser.js";
import {
  displayBotWorkspacePath,
  resolveBotWorkspacePath,
} from "./computers/screens/computer-support.js";

const context: AdapterContext = {
  operationId: "downloads",
  traceId: "downloads",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};
const computer: ComputerRef = { id: "c", botId: "b1", kind: "docker", providerRef: "c" };
const files = [
  { name: "report.csv", path: "bots/b1/Downloads/report.csv", size: 24, type: "text/csv" },
];
const options = {
  downloads: {
    folder: resolveBotWorkspacePath("team", "b1", "Downloads"),
    botPath: (stored: string) => displayBotWorkspacePath("team", "b1", "Downloads", stored),
  },
};

describe("owned browser workspace downloads", () => {
  it.each([
    ["navigate", browserNavigateFromTool, { url: "https://example.test" }],
    ["snapshot", browserSnapshotFromTool, {}],
    ["act", browserActFromTool, { actions: [{ kind: "click", ref: "open" }] }],
  ] as const)(
    "%s uses the executor destination and returns bot-relative paths",
    async (command, tool, args) => {
      const requests: PageBrowserCommand[] = [];
      const browser = new ComputerBrowserProvider({
        liveDriver: async (_computer, request) => {
          requests.push(request);
          return {
            ok: true,
            completed: 1,
            url: "https://example.test",
            title: "Page",
            tree: "",
            elements: [],
            downloads: files,
          };
        },
      });
      const result = await tool(
        browser,
        computer,
        context,
        { ...args, downloads: "bots/b2/private" },
        options,
      );
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ command, downloads: "bots/b1/Downloads" });
      expect(result).toMatchObject({ downloads: [{ ...files[0], path: "Downloads/report.csv" }] });
      expect(files[0]!.path).toBe("bots/b1/Downloads/report.csv");
    },
  );

  it.each(["navigate", "snapshot", "act"] as const)(
    "%s preserves saved and pending files after a later failure",
    async (command) => {
      const downloads = [
        ...files,
        {
          name: "slow.csv",
          path: "bots/b1/Downloads/slow.csv",
          state: "downloading" as const,
          size: 3,
        },
        { name: "large.csv", error: "Too large" },
      ];
      const browser = new ComputerBrowserProvider({
        liveDriver: async () => ({
          ok: false,
          completed: 1,
          uncertain: false,
          error: "Later read failed",
          fallback: "computer_act",
          downloads,
        }),
      });
      const result =
        command === "navigate"
          ? await browser.navigate(
              computer,
              { url: "https://example.test", downloads: options.downloads.folder },
              context,
            )
          : command === "snapshot"
            ? await browser.snapshot(computer, { downloads: options.downloads.folder }, context)
            : await browser.act(
                computer,
                {
                  actions: [
                    { kind: "click", ref: "open" },
                    { kind: "click", ref: "missing" },
                  ],
                  downloads: options.downloads.folder,
                },
                context,
              );
      expect(result).toMatchObject({ fallback: "computer_act", downloads });
      if (command === "act") expect(result).toMatchObject({ completed: 1, uncertain: false });
    },
  );
});
