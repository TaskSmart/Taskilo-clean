import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const describeFast = process.env.VERIFY_PROVIDERS ? describe.skip : describe;
const repoRoot = path.resolve(import.meta.dirname, "../../../..");

describeFast("compose installer smoke scripts", () => {
  const dir = path.resolve(repoRoot, "infra/compose");
  const scripts = readdirSync(dir).filter((file) => file.endsWith(".smoke.sh"));
  it("discovers installer checks", () => {
    expect(scripts.length).toBeGreaterThan(0);
  });
  it.each(scripts)("passes %s", (script) => {
    execFileSync("bash", [path.join(dir, script)], {
      stdio: ["ignore", "pipe", "pipe"],
      cwd: repoRoot,
    });
  });
});
