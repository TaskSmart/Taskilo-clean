import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { closeMcpResource, MCP_CLOSE_TIMEOUT_MS } from "./mcp/mcp-close.js";
import {
  McpSession,
  McpStdioLaunchError,
  mcpStdioAvailable,
  mcpStdioRefusal,
} from "./mcp/mcp-transport.js";

describe("managed stdio boundary", () => {
  it("requires both the deployment switch and an exact launcher allowlist", () => {
    expect(mcpStdioAvailable({ stdioEnabled: false, allowedCommands: ["npx"] })).toBe(false);
    expect(mcpStdioAvailable({ stdioEnabled: true, allowedCommands: [] })).toBe(false);
    expect(
      mcpStdioRefusal("/other/npx", { stdioEnabled: true, allowedCommands: ["npx"] }),
    ).toContain("isn't allowed");
    expect(
      mcpStdioRefusal(" npx ", { stdioEnabled: true, allowedCommands: ["npx"] }),
    ).toBeUndefined();
  });

  it.each([
    "npm",
    "pnpm",
    "pnpx",
    "yarn",
    "corepack",
    "bunx",
    "uvx",
    "pipx",
    "/usr/local/bin/bun",
    "deno",
  ])("blocks the package runner %s even if allowlisted", async (command) => {
    const session = new McpSession();
    try {
      await expect(session.connectStdio({ command, allowedCommands: [command] })).rejects.toThrow(
        "Only npx",
      );
    } finally {
      await session.close();
    }
  });

  it("refuses direct npx and a forged installed bin before spawning", async () => {
    const session = new McpSession();
    try {
      await expect(
        session.connectStdio({ command: "npx", args: ["package"], allowedCommands: ["npx"] }),
      ).rejects.toThrow("installed");
      await expect(
        session.connectStdio({
          command: "npx",
          installedBin: { binPath: process.execPath },
          allowedCommands: ["npx"],
        }),
      ).rejects.toThrow("not installed");
    } finally {
      await session.close();
    }
  });

  it("drains and bounds terminal stderr when a process fails to start", async () => {
    const session = new McpSession();
    try {
      const error = await session
        .connectStdio({
          command: process.execPath,
          args: [
            "-e",
            "process.stderr.write('\\u001b[31mnoise\\u001b[0m\\n'.repeat(10000), () => process.stderr.write('offline fixture exited', () => process.exit(127)))",
          ],
          allowedCommands: [process.execPath],
        })
        .catch((error: unknown) => error);
      expect(error).toBeInstanceOf(McpStdioLaunchError);
      const launch = error as McpStdioLaunchError;
      expect(launch.stderr).toContain("offline fixture exited");
      expect(launch.stderr).not.toContain("\u001b");
      expect(launch.stderr.length).toBeLessThanOrEqual(4096);
    } finally {
      await session.close();
    }
  });

  it("bounds cleanup and observes a late failure without leaving a timer", async () => {
    vi.useFakeTimers();
    let reject!: (error: Error) => void;
    try {
      const pending = closeMcpResource(() => {
        const pendingResult = deferred<void>();
        reject = pendingResult.reject;
        return pendingResult.promise;
      });
      await vi.advanceTimersByTimeAsync(MCP_CLOSE_TIMEOUT_MS);
      await pending;
      reject(new Error("late synthetic close failure"));
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
