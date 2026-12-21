import { describe, expect, it } from "vitest";
import { parseSkillReferenceFiles, SKILL_REFERENCE_LIMITS } from "./skill-reference-files.js";

describe("skill reference files", () => {
  it("preserves supported text files and empty/null collections", () => {
    const files = { "reference/guide.md": "Guide", "data/example.json": '{"value":1}' };
    expect(parseSkillReferenceFiles(files)).toEqual(files);
    expect(parseSkillReferenceFiles(null)).toBeNull();
    expect(parseSkillReferenceFiles({})).toEqual({});
  });

  it.each([
    undefined,
    [],
    "text",
    42,
    { "script.sh": "echo hello" },
    { "image.png": "bytes" },
    { "SKILL.md": "replacement" },
    { "../other.md": "escape" },
    { "/absolute.md": "escape" },
    { "a//b.md": "alias" },
    { "./guide.md": "alias" },
    { "a/../guide.md": "alias" },
    { "a\\guide.md": "windows" },
    { "C:guide.md": "drive" },
    { "a\0.md": "null" },
    { "guide.md": 1 },
    { "guide.md": "binary\0data" },
    { "Guide.md": "first", "guide.md": "second" },
    { "caf\u00e9.md": "first", "cafe\u0301.md": "second" },
    { "constructor/guide.md": "reserved" },
    JSON.parse('{"__proto__":{"polluted":true}}'),
    { [`${"a".repeat(513)}.md`]: "long" },
  ])("rejects unsafe or unsupported file collections %#", (files) => {
    expect(() => parseSkillReferenceFiles(files)).toThrow();
  });

  it("bounds file count and UTF-8 bytes per file and collection", () => {
    const max = SKILL_REFERENCE_LIMITS;
    expect(() =>
      parseSkillReferenceFiles(
        Object.fromEntries(Array.from({ length: max.files + 1 }, (_, i) => [`${i}.md`, ""])),
      ),
    ).toThrow();
    expect(() => parseSkillReferenceFiles({ "large.md": "x".repeat(max.fileBytes + 1) })).toThrow();
    expect(() =>
      parseSkillReferenceFiles({ "unicode.md": "\u00e9".repeat(max.fileBytes / 2 + 1) }),
    ).toThrow();
    const files = Object.fromEntries(
      Array.from({ length: 4 }, (_, i) => [`${i}.md`, "x".repeat(max.fileBytes)]),
    );
    expect(parseSkillReferenceFiles(files)).toEqual(files);
    expect(() => parseSkillReferenceFiles({ ...files, "extra.md": "x" })).toThrow();
  });
});
