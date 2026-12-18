import type * as FileSystem from "node:fs/promises";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildArchive, chunked } from "./account/account-import.test-support.js";
import type { ArchiveEntry, ArchiveSink } from "./account-import-archive.js";
import { ACCOUNT_IMPORT_LIMITS, readArchive } from "./account-import-archive.js";

const writes = vi.hoisted(() => ({ spool: Infinity, spill: Infinity, zero: false }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof FileSystem>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      const write = handle.write.bind(handle);
      handle.write = (async (data: Uint8Array) => {
        if (writes.zero) return { bytesWritten: 0, buffer: data };
        const limit = String(args[0]).endsWith(".entry") ? writes.spill : writes.spool;
        return write(data.subarray(0, limit));
      }) as typeof handle.write;
      return handle;
    },
  };
});
afterEach(() => {
  writes.spool = Infinity;
  writes.spill = Infinity;
  writes.zero = false;
});

describe("private import file writes", () => {
  it.each([
    [1, Infinity],
    [Infinity, 1],
    [13, 7],
  ])(
    "preserves every byte with spool writes of %s and spill writes of %s",
    async (spool, spill) => {
      writes.spool = spool;
      writes.spill = spill;
      const directory = await mkdtemp(join(tmpdir(), "taskilo-short-archive-"));
      const received: Array<{ entry: ArchiveEntry; bytes: Uint8Array[] }> = [];
      const sink: ArchiveSink = {
        async open(entry) {
          received.push({ entry, bytes: [] });
        },
        async write(data) {
          received.at(-1)!.bytes.push(data);
        },
        async close() {},
      };
      const content = new Uint8Array(Array.from({ length: 256 }, (_, index) => index));
      try {
        await readArchive(
          chunked(
            buildArchive([
              ["manifest.json", "{}"],
              ["spaces/s1/artifacts/a1", content],
            ]),
          ),
          { ...ACCOUNT_IMPORT_LIMITS, artifactBytes: 1024 },
          sink,
          { spoolDir: directory },
        );
        expect(received.map((item) => item.entry.kind)).toEqual(["manifest", "artifact"]);
        expect(Buffer.concat(received[1]!.bytes)).toEqual(Buffer.from(content));
        expect(await readdir(directory)).toEqual([]);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it("fails rather than spinning on a zero-progress disk write and cleans its spool", async () => {
    writes.zero = true;
    const directory = await mkdtemp(join(tmpdir(), "taskilo-zero-archive-"));
    const sink = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    try {
      await expect(
        readArchive(
          chunked(buildArchive([["manifest.json", "{}"]])),
          { ...ACCOUNT_IMPORT_LIMITS, artifactBytes: 1024 },
          sink,
          { spoolDir: directory },
        ),
      ).rejects.toThrow("Unable to write import archive");
      expect(sink.open).not.toHaveBeenCalled();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
