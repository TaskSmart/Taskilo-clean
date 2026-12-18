import { describe, expect, it } from "vitest";
import { AccountImportError } from "./account-import-archive.js";
import { AccountImportLines } from "./account-import-lines.js";

const encode = (value: string) => new TextEncoder().encode(value);
describe("account record byte limits", () => {
  it("counts multibyte text across chunks, including the piece ending at a newline", async () => {
    const seen: string[] = [];
    const lines = new AccountImportLines(5, async (line) => {
      seen.push(line);
    });
    await lines.write(encode("é"));
    await expect(lines.write(encode("éé\n"))).rejects.toMatchObject({ status: 413 });
    expect(seen).toEqual([]);
  });
  it("rejects an oversized complete line in one chunk before delivering it", async () => {
    const seen: string[] = [];
    const lines = new AccountImportLines(4, async (line) => {
      seen.push(line);
    });
    await expect(lines.write(encode("12345\nshort\n"))).rejects.toBeInstanceOf(AccountImportError);
    expect(seen).toEqual([]);
  });
  it("decodes a character split across byte boundaries and resets the limit per line", async () => {
    const seen: string[] = [];
    const lines = new AccountImportLines(4, async (line) => {
      seen.push(line);
    });
    for (const byte of encode("😀\néé\nlast")) await lines.write(new Uint8Array([byte]));
    await lines.finish();
    expect(seen).toEqual(["😀", "éé", "last"]);
  });
  it.each([new Uint8Array([0xff]), new Uint8Array([0xc0, 0xaf])])(
    "refuses invalid UTF-8",
    async (bytes) => {
      const lines = new AccountImportLines(100, async () => {});
      await expect(lines.write(bytes)).rejects.toThrow("UTF-8");
    },
  );
  it("refuses a truncated final character", async () => {
    const lines = new AccountImportLines(100, async () => {});
    await lines.write(new Uint8Array([0xf0, 0x9f]));
    await expect(lines.finish()).rejects.toThrow("UTF-8");
  });
});
