import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { markImportedExecutable, writeImportedHome } from "./account-import-home.js";

const directories: string[] = [];
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "taskilo-import-home-test-"));
  directories.push(root);
  const staging = path.join(root, "staging");
  await mkdir(staging, { mode: 0o700 });
  const outside = path.join(root, "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "secret.txt"), "unchanged");
  return { root, staging, outside, seen: new Set<string>() };
}
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
const bytes = new TextEncoder().encode("imported");
describe("account import workspace staging", () => {
  it("creates private parents and files, then marks the actual file executable", async () => {
    const f = await fixture();
    await writeImportedHome(f.staging, "bots/b1/bin/start.sh", bytes, f.seen);
    const target = path.join(f.staging, "bots/b1/bin/start.sh");
    expect(await readFile(target, "utf8")).toBe("imported");
    expect((await stat(target)).mode & 0o777).toBe(0o600);
    await markImportedExecutable(f.staging, "bots/b1/bin/start.sh");
    expect((await stat(target)).mode & 0o777).toBe(0o755);
  });
  it("refuses a symlink parent from checkout before writing outside staging", async () => {
    const f = await fixture();
    await symlink(f.outside, path.join(f.staging, "linked"));
    await expect(
      writeImportedHome(f.staging, "linked/secret.txt", bytes, f.seen),
    ).rejects.toThrow();
    expect(await readFile(path.join(f.outside, "secret.txt"), "utf8")).toBe("unchanged");
  });
  it("refuses a symlink final file for both writing and executable mode", async () => {
    const f = await fixture();
    const target = path.join(f.outside, "secret.txt");
    const before = (await stat(target)).mode;
    await symlink(target, path.join(f.staging, "linked"));
    await expect(writeImportedHome(f.staging, "linked", bytes, f.seen)).rejects.toThrow();
    await expect(markImportedExecutable(f.staging, "linked")).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("unchanged");
    expect((await stat(target)).mode).toBe(before);
  });
  it("refuses hard links before truncating or changing permissions", async () => {
    const f = await fixture();
    const target = path.join(f.outside, "secret.txt");
    await link(target, path.join(f.staging, "hard"));
    await expect(writeImportedHome(f.staging, "hard", bytes, f.seen)).rejects.toThrow();
    await expect(markImportedExecutable(f.staging, "hard")).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("unchanged");
  });
  it("rejects case and Unicode aliases without overwriting the first file", async () => {
    const f = await fixture();
    await writeImportedHome(f.staging, "Résumé", bytes, f.seen);
    await expect(
      writeImportedHome(f.staging, "RE\u0301SUME\u0301", new Uint8Array(), f.seen),
    ).rejects.toThrow();
    expect(await readFile(path.join(f.staging, "Résumé"), "utf8")).toBe("imported");
  });
  it("rejects directory aliases instead of merging separate source directories", async () => {
    const f = await fixture();
    await writeImportedHome(f.staging, "Reports/one.txt", bytes, f.seen);
    await expect(writeImportedHome(f.staging, "reports/two.txt", bytes, f.seen)).rejects.toThrow();
    expect(await readFile(path.join(f.staging, "Reports/one.txt"), "utf8")).toBe("imported");
  });
  it.each(["../outside/secret.txt", "/outside", "a//b", "a/./b", "a\\b", "a\0b"])(
    "rejects unsafe path %s",
    async (relative) => {
      const f = await fixture();
      await expect(writeImportedHome(f.staging, relative, bytes, f.seen)).rejects.toThrow();
    },
  );
});
