import path from "node:path";
import { expect, it, vi } from "vitest";
import { pairedExecutable } from "./paired-executable.js";

it("selects a bare tool from the host even with a different working directory", async () => {
  const tool = path.basename(process.execPath);
  vi.stubEnv("PATH", [".", "", path.dirname(process.execPath)].join(path.delimiter));
  try {
    expect(await pairedExecutable({ argv: [tool], cwd: "other" })).toBe(process.execPath);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("rejects workspace-relative launch paths", async () => {
  expect(await pairedExecutable({ argv: ["./tool"] })).toBeUndefined();
});

it("refuses an executable outside the host search path", async () => {
  vi.stubEnv("PATH", ".");
  try {
    expect(await pairedExecutable({ argv: [path.resolve("other", "tool")] })).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
