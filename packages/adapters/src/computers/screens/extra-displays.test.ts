import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { extraDisplayActionCommand, extraDisplayInputCommand } from "./extra-displays.js";

const run = promisify(execFile);
const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});
describe("extra display literal text input", () => {
  it.each([
    "-1200",
    "--help",
    "- first item\n- second item",
    "ordinary text",
    "中文",
    "single ' and double \" quotes",
    "$(printf injected); `printf injected`",
    "",
  ])("passes %j literally on both paths", async (text) => {
    const bin = mkdtempSync(path.join(tmpdir(), "rakazo-input-bin-"));
    cleanups.push(bin);
    const tool = path.join(bin, "xdotool");
    writeFileSync(tool, '#!/bin/sh\nprintf "%s\\0" "$@"\n');
    chmodSync(tool, 0o755);
    for (const command of [extraDisplayActionCommand, extraDisplayInputCommand]) {
      const { stdout } = await run(
        "sh",
        ["-c", command({ display: ":3", displayNumber: 3 }, { kind: "clipboard", text })],
        { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
      );
      expect(stdout.split("\0")).toEqual(["type", "--", text, ""]);
    }
  });
});
