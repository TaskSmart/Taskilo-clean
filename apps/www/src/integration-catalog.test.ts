import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  integrationPath,
  loadIntegrationCatalog,
  readIntegrationSource,
} from "./integration-catalog";
import { integrationMarkdown } from "./integration-markdown";

const entry = {
  slug: "fixture_app",
  name: "Fixture",
  description: "Fixture description",
  logo: null,
  categories: ["productivity"],
  auth: "oauth",
  actions: [{ name: "Read", description: "Read a record", readOnly: true }],
};
const catalog = (entries = [entry]) => JSON.stringify({ version: 1, integrations: entries });
it("makes no source requests without an operator-provided catalog", async () => {
  const read = vi.fn();
  expect(await loadIntegrationCatalog(undefined, "claims", read)).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});
it("canonicalizes page slugs and attaches only approved owner links", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(catalog())
    .mockResolvedValueOnce(
      JSON.stringify({ claims: [{ slug: "fixture-app", website: "https://owner.example.test" }] }),
    );
  const entries = await loadIntegrationCatalog("catalog", "claims", read);
  expect(integrationPath(entries[0]!.slug)).toBe("/integrations/fixture-app/");
  expect(entries[0]!.website).toBe("https://owner.example.test");
});
it("refuses alias collisions instead of overwriting generated pages", async () => {
  await expect(
    loadIntegrationCatalog("catalog", undefined, async () =>
      catalog([entry, { ...entry, slug: "fixture-app" }]),
    ),
  ).rejects.toThrow("Duplicate integration page");
});
it("fails a malformed configured catalog", async () => {
  await expect(loadIntegrationCatalog("catalog", undefined, async () => "{}")).rejects.toThrow();
});
it("omits owner links when the optional claims source fails validation", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const read = vi
      .fn()
      .mockResolvedValueOnce(catalog())
      .mockResolvedValueOnce(
        JSON.stringify({ claims: [{ slug: "fixture-app", website: "javascript:alert(1)" }] }),
      );
    expect((await loadIntegrationCatalog("catalog", "claims", read))[0]!.website).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});
it("bounds local reads and refuses non-HTTPS network sources", async () => {
  const dir = await mkdtemp(join(tmpdir(), "taskilo-catalog-"));
  try {
    const file = join(dir, "catalog.json");
    await writeFile(file, catalog());
    expect(await readIntegrationSource(file)).toBe(catalog());
    await writeFile(file, Buffer.alloc(4 * 1024 * 1024 + 1));
    await expect(readIntegrationSource(file)).rejects.toThrow("4 MiB");
    await expect(readIntegrationSource("http://example.test/catalog")).rejects.toThrow("HTTPS");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("escapes supplied Markdown and preserves the action permission distinction", () => {
  const markdown = integrationMarkdown({
    ...entry,
    auth: "oauth",
    name: "[link](evil)",
    description: "<script>",
  });
  expect(markdown).toContain("\\[link\\]\\(evil\\)");
  expect(markdown).toContain("\\<script\\>");
  expect(markdown).toContain("read-only");
});
