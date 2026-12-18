import { ATTACHMENT_MAX_COUNT } from "@rakazo/contracts";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  size: 4,
  read: vi.fn().mockResolvedValue("dGVzdA=="),
  release: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn(),
}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => ({}) }));
vi.mock("./file-drop", () => ({ releaseDroppedFile: mock.release }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(public uri: string) {}
    info() {
      return { size: mock.size };
    }
    base64() {
      return mock.read(this.uri);
    }
    delete() {
      mock.remove(this.uri);
    }
  },
}));

import { readDroppedFiles } from "./pick-attachments";

const file = (name = "notes.txt", extra = {}) => ({
  name,
  uri: "file:///cache/dropped/one",
  mimeType: "text/plain",
  size: 4,
  ...extra,
});
beforeEach(() => {
  vi.clearAllMocks();
  mock.size = 4;
  mock.read.mockResolvedValue("dGVzdA==");
  mock.release.mockResolvedValue(undefined);
});
it("reads local copies into pending content and releases their native sources", async () => {
  const result = await readDroppedFiles([file()]);
  expect(result.attachments).toMatchObject([
    { name: "notes.txt", mimeType: "text/plain", contentBase64: "dGVzdA==" },
  ]);
  expect(mock.release).toHaveBeenCalledWith("file:///cache/dropped/one");
});
it.each(["https://example.test/file", "file://remote/file", "content://external/file", undefined])(
  "does not read an untrusted or missing source %s",
  async (uri) => {
    const result = await readDroppedFiles([file("notes.txt", { uri })]);
    expect(result.attachments).toHaveLength(0);
    expect(result.skipped[0]?.reason).toBe("permission denied");
    expect(mock.read).not.toHaveBeenCalled();
  },
);
it("skips oversized metadata, unsupported types and excess count before reading", async () => {
  expect(
    (
      await readDroppedFiles(
        [file("large.txt", { size: 2 * 1024 * 1024, uri: undefined })],
        0,
        1024 * 1024,
      )
    ).skipped[0]?.reason,
  ).toBe("over 1 MiB");
  expect(
    (await readDroppedFiles([file("run.exe", { mimeType: "application/octet-stream" })])).skipped[0]
      ?.reason,
  ).toBe("unsupported type");
  expect((await readDroppedFiles([file()], ATTACHMENT_MAX_COUNT)).skipped[0]?.reason).toBe(
    `max ${ATTACHMENT_MAX_COUNT} attachments`,
  );
  expect(mock.read).not.toHaveBeenCalled();
});
it("checks the actual copy size rather than trusting provider metadata", async () => {
  mock.size = 2 * 1024 * 1024;
  const result = await readDroppedFiles([file()], 0, 1024 * 1024);
  expect(result.skipped[0]?.reason).toBe("over 1 MiB");
  expect(mock.read).not.toHaveBeenCalled();
  expect(mock.release).toHaveBeenCalledOnce();
});
it("preserves the rest of the drop when one copy cannot be read and cleanup fails", async () => {
  mock.read.mockRejectedValueOnce(new Error("gone"));
  mock.release.mockRejectedValue(new Error("cleanup failed"));
  const result = await readDroppedFiles([file("first.txt"), file("second.txt")]);
  expect(result.attachments).toMatchObject([{ name: "second.txt" }]);
  expect(result.skipped).toEqual([{ name: "first.txt", reason: "permission denied" }]);
  expect(mock.release).toHaveBeenCalledTimes(2);
});
it("keeps image previews after their copied source is released and reports native skipped names", async () => {
  const result = await readDroppedFiles(
    [file("photo.gif", { mimeType: "image/gif", width: 20, height: 20 })],
    0,
    10,
    ["extra.txt"],
  );
  expect(result.attachments[0]?.previewUri).toBe("data:image/gif;base64,dGVzdA==");
  expect(result.skipped).toEqual([
    { name: "extra.txt", reason: `max ${ATTACHMENT_MAX_COUNT} attachments` },
  ]);
});
it.each([Number.NaN, -1, Number.POSITIVE_INFINITY])(
  "refuses invalid native size %s",
  async (size) => {
    const result = await readDroppedFiles([file("notes.txt", { size })]);
    expect(result.attachments).toHaveLength(0);
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.release).toHaveBeenCalledOnce();
  },
);
