import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { readUiLocale, writeUiLocale } from "./locale-store.js";

const directories: string[] = [];
async function directory() {
  const dir = await mkdtemp(path.join(tmpdir(), "taskilo-locale-"));
  directories.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("stores just the validated language privately and leaves server settings intact", async () => {
  const dir = await directory();
  const settings = path.join(dir, "setup.json");
  await writeFile(settings, "synthetic server settings");
  await writeUiLocale(dir, "zh-Hant-TW");
  expect(await readUiLocale(dir)).toBe("zh-Hant-TW");
  expect(await readFile(settings, "utf8")).toBe("synthetic server settings");
  const file = path.join(dir, "desktop-locale.json");
  expect(await readFile(file, "utf8")).toBe('"zh-Hant-TW"\n');
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
  await expect(writeUiLocale(dir, "../en")).rejects.toThrow("Invalid language tag");
  expect(await readUiLocale(dir)).toBe("zh-Hant-TW");
});

it("ignores missing, malformed, oversized and symlink preferences", async () => {
  const dir = await directory();
  const file = path.join(dir, "desktop-locale.json");
  expect(await readUiLocale(dir)).toBeNull();
  for (const raw of ['{"locale":"es"}', '"../es"', '"es', `"es"${" ".repeat(129)}`]) {
    await writeFile(file, raw);
    expect(await readUiLocale(dir)).toBeNull();
  }
  const target = path.join(dir, "outside.json");
  await writeFile(target, '"es"');
  await rm(file);
  await symlink(target, file);
  expect(await readUiLocale(dir)).toBeNull();
  await writeUiLocale(dir, "fr");
  expect(await readUiLocale(dir)).toBe("fr");
  expect(await readFile(target, "utf8")).toBe('"es"');
});
