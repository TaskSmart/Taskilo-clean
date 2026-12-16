import Module from "node:module";
import { ATTACHMENT_MAX_COUNT } from "@rakazo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  pickFromLibrary as PickFromLibrary,
  readDroppedFiles as ReadDroppedFiles,
  takePhoto as TakePhoto,
} from "./pick-attachments";

const state = vi.hoisted(() => ({
  asset: {
    uri: "file:///fake/photo.jpg",
    fileName: "photo.jpg" as string | null,
    mimeType: "image/jpeg",
    width: 4000 as number | undefined,
    height: 3000 as number | undefined,
  },
  assets: [] as Array<{
    uri: string;
    fileName: string | null;
    mimeType: string;
    width: number | undefined;
    height: number | undefined;
  }>,
  file: vi.fn(),
  readBytes: vi.fn(),
  close: vi.fn(),
  info: vi.fn(),
  manipulate: vi.fn(),
  resize: vi.fn(),
  render: vi.fn(),
  save: vi.fn(),
  base64: vi.fn(),
  optionalNativeModule: vi.fn(),
  loadManipulator: vi.fn(),
  deleted: [] as string[],
  release: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("expo-file-system", () => ({
  FileMode: { ReadOnly: "r" },
  File: class {
    constructor(private uri: string) {
      state.file(uri);
    }
    open() {
      return { readBytes: state.readBytes, close: state.close };
    }
    info() {
      return state.info();
    }
    base64() {
      return state.base64(this.uri);
    }
    delete() {
      state.deleted.push(this.uri);
    }
  },
}));
vi.mock("./file-drop", () => ({ releaseDroppedFile: state.release }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: vi.fn(async () => ({ canceled: false, assets: state.assets })),
  launchCameraAsync: vi.fn(async () => ({ canceled: false, assets: [state.asset] })),
  requestCameraPermissionsAsync: vi.fn(async () => ({ granted: true })),
}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: state.optionalNativeModule,
}));

// Vitest's ESM mocks do not intercept Metro's CommonJS require.
const nodeModule = Module as unknown as {
  _load: (id: string, ...args: unknown[]) => unknown;
};
const originalLoad = nodeModule._load;

let pickFromLibrary: typeof PickFromLibrary;
let takePhoto: typeof TakePhoto;
let readDroppedFiles: typeof ReadDroppedFiles;

function asset(overrides: Partial<typeof state.asset> = {}) {
  state.asset = {
    uri: "file:///fake/photo.jpg",
    fileName: "photo.jpg" as string | null,
    mimeType: "image/jpeg",
    width: 4000,
    height: 3000,
    ...overrides,
  };
  state.assets = [state.asset];
}

beforeEach(async () => {
  vi.resetModules();
  state.optionalNativeModule.mockReset().mockReturnValue({});
  state.loadManipulator.mockReset().mockImplementation(() => ({
    ImageManipulator: { manipulate: state.manipulate },
    SaveFormat: { JPEG: "jpeg", PNG: "png" },
  }));
  vi.spyOn(nodeModule, "_load").mockImplementation((id, ...args) =>
    id === "expo-image-manipulator"
      ? state.loadManipulator(id)
      : originalLoad.call(Module, id, ...args),
  );
  ({ pickFromLibrary, takePhoto, readDroppedFiles } = await import("./pick-attachments"));
  asset();
  state.assets = [state.asset];
  state.file.mockReset();
  state.readBytes.mockReset().mockResolvedValue(png(false));
  state.close.mockReset();
  state.info.mockReset().mockReturnValue({ size: 2 * 1024 * 1024 });
  state.manipulate.mockReset();
  state.resize.mockReset();
  state.render.mockReset();
  state.save.mockReset();
  state.base64.mockReset();
  state.manipulate.mockImplementation(() => ({ resize: state.resize, renderAsync: state.render }));
  state.render.mockResolvedValue({ saveAsync: state.save });
  state.save.mockResolvedValue({ uri: "file:///fake/photo-resized.jpg" });
  state.base64.mockResolvedValue("aGVsbG8=");
  state.deleted.length = 0;
  state.release.mockReset().mockResolvedValue(undefined);
});

afterEach(() => vi.restoreAllMocks());

describe("image attachment preparation", () => {
  it("names a library image with no filename using its reported MIME type", async () => {
    asset({ fileName: null, mimeType: "image/png", width: 100, height: 100 });
    const { attachments } = await pickFromLibrary();
    expect(attachments[0]).toMatchObject({
      name: expect.stringMatching(/^photo-.*\.png$/),
      mimeType: "image/png",
    });
  });

  it("names a camera image with no filename using its reported MIME type", async () => {
    asset({ fileName: null, mimeType: "image/png", width: 100, height: 100 });
    const { attachments } = await takePhoto();
    expect(attachments[0]).toMatchObject({
      name: expect.stringMatching(/^photo-.*\.png$/),
      mimeType: "image/png",
    });
  });

  it("keeps the JPEG fallback when the picker cannot supply a useful MIME type", async () => {
    asset({ fileName: null, mimeType: "application/octet-stream", width: 100, height: 100 });
    const { attachments } = await pickFromLibrary();
    expect(attachments[0]).toMatchObject({
      name: expect.stringMatching(/^photo-.*\.jpg$/),
      mimeType: "image/jpeg",
    });
  });

  it("keeps the original when the native module is absent", async () => {
    state.optionalNativeModule.mockReturnValue(null);

    const result = await pickFromLibrary();
    await pickFromLibrary();

    expect(state.optionalNativeModule).toHaveBeenCalledExactlyOnceWith("ExpoImageManipulator");
    expect(state.loadManipulator).not.toHaveBeenCalled();
    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.jpg",
      mimeType: "image/jpeg",
      previewUri: "file:///fake/photo.jpg",
      contentBase64: "aGVsbG8=",
    });
  });

  it("keeps the original when loading the manipulator throws", async () => {
    state.loadManipulator.mockImplementation(() => {
      throw new Error("native module unavailable");
    });

    const result = await pickFromLibrary();
    await pickFromLibrary();

    expect(state.loadManipulator).toHaveBeenCalledExactlyOnceWith("expo-image-manipulator");
    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.jpg",
      mimeType: "image/jpeg",
      previewUri: "file:///fake/photo.jpg",
      contentBase64: "aGVsbG8=",
    });
  });

  it.each(["jpeg", "png"])("leaves a small %s image untouched", async (format) => {
    const extension = format === "jpeg" ? "jpg" : "png";
    asset({
      uri: `file:///fake/photo.${extension}`,
      fileName: `photo.${extension}`,
      mimeType: `image/${format}`,
      width: 1000,
      height: 800,
    });

    const result = await pickFromLibrary();

    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: `photo.${extension}`,
      previewUri: state.asset.uri,
    });
  });

  it.each([
    ["heic", 1000, 800],
    ["heif", 1600, 1200],
    ["heic", undefined, undefined],
  ])("converts a %s photo without enlarging it (%s x %s)", async (extension, width, height) => {
    asset({
      uri: `file:///fake/photo.${extension}`,
      fileName: `photo.${extension}`,
      mimeType: `image/${extension}`,
      width,
      height,
    });

    const result = await pickFromLibrary();

    expect(state.manipulate).toHaveBeenCalledExactlyOnceWith(state.asset.uri);
    expect(state.resize).not.toHaveBeenCalled();
    expect(state.save).toHaveBeenCalledWith({ compress: 0.7, format: "jpeg" });
    expect(result.skipped).toEqual([]);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.jpg",
      mimeType: "image/jpeg",
      previewUri: "file:///fake/photo-resized.jpg",
    });
  });

  it("converts a small camera HEIC photo without resizing", async () => {
    asset({ fileName: "photo.heic", mimeType: "image/heic", width: 800, height: 600 });

    const result = await takePhoto();

    expect(state.resize).not.toHaveBeenCalled();
    expect(result.skipped).toEqual([]);
    expect(result.attachments[0]).toMatchObject({ name: "photo.jpg", mimeType: "image/jpeg" });
  });

  it("still resizes a large HEIC photo while converting it", async () => {
    asset({ fileName: "photo.heic", mimeType: "image/heic" });

    const result = await pickFromLibrary();

    expect(state.resize).toHaveBeenCalledWith({ width: 1600 });
    expect(result.skipped).toEqual([]);
    expect(result.attachments[0]).toMatchObject({ name: "photo.jpg", mimeType: "image/jpeg" });
  });

  it.each(["missing", "failed"])(
    "skips an unconverted small HEIC when conversion is %s",
    async (failure) => {
      asset({ fileName: "photo.heic", mimeType: "image/heic", width: 800, height: 600 });
      if (failure === "missing") state.optionalNativeModule.mockReturnValue(null);
      else state.render.mockRejectedValue(new Error("conversion failed"));

      const result = await pickFromLibrary();

      expect(result.attachments).toEqual([]);
      expect(result.skipped).toEqual([{ name: "photo.heic", reason: "unsupported type" }]);
    },
  );

  it("resizes a wide image by width", async () => {
    const result = await pickFromLibrary();

    expect(state.file).toHaveBeenCalledExactlyOnceWith("file:///fake/photo-resized.jpg");
    expect(state.base64).toHaveBeenCalledExactlyOnceWith("file:///fake/photo-resized.jpg");
    expect(state.resize).toHaveBeenCalledWith({ width: 1_600 });
    expect(state.save).toHaveBeenCalledWith({ compress: 0.7, format: "jpeg" });
    expect(result.attachments[0]?.previewUri).toBe("file:///fake/photo-resized.jpg");
  });

  it("resizes a tall image by height", async () => {
    asset({ width: 3000, height: 4000 });

    await pickFromLibrary();

    expect(state.file).toHaveBeenCalledExactlyOnceWith("file:///fake/photo-resized.jpg");
    expect(state.base64).toHaveBeenCalledExactlyOnceWith("file:///fake/photo-resized.jpg");
    expect(state.resize).toHaveBeenCalledWith({ height: 1_600 });
  });

  it("keeps the original when dimensions are missing", async () => {
    asset({ width: undefined, height: 3000 });

    const result = await pickFromLibrary();

    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledWith(state.asset.uri);
    expect(result.attachments[0]?.previewUri).toBe("file:///fake/photo.jpg");
  });

  it("does not flatten a GIF", async () => {
    asset({ uri: "file:///fake/photo.gif", fileName: "photo.gif", mimeType: "image/gif" });

    const result = await pickFromLibrary();

    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.gif",
      mimeType: "image/gif",
    });
  });

  it("preserves a large WebP", async () => {
    asset({ uri: "file:///fake/photo.webp", fileName: "photo.webp", mimeType: "image/webp" });

    const result = await pickFromLibrary();

    expect(state.optionalNativeModule).not.toHaveBeenCalled();
    expect(state.manipulate).not.toHaveBeenCalled();
    expect(state.file).toHaveBeenCalledExactlyOnceWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledExactlyOnceWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.webp",
      mimeType: "image/webp",
      previewUri: state.asset.uri,
    });
  });

  it.each([0, 1])(
    "does not process over-limit assets with %i slots remaining",
    async (remaining) => {
      state.assets = [state.asset, { ...state.asset, fileName: "extra.jpg" }];

      const result = await pickFromLibrary(ATTACHMENT_MAX_COUNT - remaining);

      expect(state.manipulate).toHaveBeenCalledTimes(remaining);
      expect(state.file).toHaveBeenCalledTimes(remaining);
      expect(state.base64).toHaveBeenCalledTimes(remaining);
      expect(result.attachments).toHaveLength(remaining);
      expect(result.skipped).toEqual(
        state.assets.slice(remaining).map((item) => ({
          name: item.fileName,
          reason: `max ${ATTACHMENT_MAX_COUNT} attachments`,
        })),
      );
    },
  );

  it("keeps a later photo when an oversized photo leaves a slot open", async () => {
    state.assets = [
      state.asset,
      { ...state.asset, fileName: "next.jpg" },
      { ...state.asset, fileName: "extra.jpg" },
    ];
    state.info.mockReturnValueOnce({ size: 100 * 1024 * 1024 }).mockReturnValue({ size: 2 });

    const result = await pickFromLibrary(ATTACHMENT_MAX_COUNT - 1, 50 * 1024 * 1024);
    expect(state.manipulate).toHaveBeenCalledTimes(2);
    expect(state.file).toHaveBeenCalledTimes(2);
    expect(result.attachments[0]?.name).toBe("next.jpg");
    expect(result.skipped).toEqual([
      { name: "photo.jpg", reason: "over 50 MiB" },
      { name: "extra.jpg", reason: `max ${ATTACHMENT_MAX_COUNT} attachments` },
    ]);
  });

  it("keeps the original when manipulation fails", async () => {
    state.manipulate.mockImplementation(() => {
      throw new Error("unsupported image");
    });

    const result = await pickFromLibrary();

    expect(state.file).toHaveBeenCalledExactlyOnceWith(state.asset.uri);
    expect(state.base64).toHaveBeenCalledExactlyOnceWith(state.asset.uri);
    expect(result.attachments[0]).toMatchObject({
      name: "photo.jpg",
      mimeType: "image/jpeg",
      previewUri: "file:///fake/photo.jpg",
    });
  });
});

function png(animated: boolean) {
  const bytes = new Uint8Array(animated ? 61 : 41);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  if (animated) bytes.set([0, 0, 0, 8, 97, 99, 84, 76, 0, 0, 0, 2], 33);
  bytes.set([0, 0, 0, 0, 73, 68, 65, 84], animated ? 53 : 33);
  return bytes;
}

it("preserves a large APNG and closes the bounded header read", async () => {
  asset({ fileName: "animation.png", mimeType: "image/png" });
  state.readBytes.mockResolvedValue(png(true));
  const result = await pickFromLibrary();
  expect(state.manipulate).not.toHaveBeenCalled();
  expect(result.attachments[0]?.previewUri).toBe(state.asset.uri);
  expect(state.readBytes).toHaveBeenCalledWith(64 * 1024);
  expect(state.close).toHaveBeenCalledOnce();
});
it("preserves PNG and closes the handle when inspection fails", async () => {
  asset({ fileName: "animation.png", mimeType: "image/png" });
  state.readBytes.mockRejectedValue(new Error("unreadable header"));
  expect((await pickFromLibrary()).attachments[0]?.previewUri).toBe(state.asset.uri);
  expect(state.manipulate).not.toHaveBeenCalled();
  expect(state.close).toHaveBeenCalledOnce();
});

it("resizes an oversized dropped photo and keeps its preview after source cleanup", async () => {
  const result = await readDroppedFiles(
    [
      {
        uri: "file:///cache/dropped/large",
        name: "photo.jpg",
        mimeType: "image/jpeg",
        size: 12 * 1024 * 1024,
        width: 4000,
        height: 3000,
      },
    ],
    0,
    3 * 1024 * 1024,
  );
  expect(result.skipped).toEqual([]);
  expect(state.resize).toHaveBeenCalledWith({ width: 1600 });
  expect(result.attachments[0]?.previewUri).toBe("data:image/jpeg;base64,aGVsbG8=");
  expect(state.release).toHaveBeenCalledWith("file:///cache/dropped/large");
  expect(state.deleted).toEqual(["file:///fake/photo-resized.jpg"]);
});

it("preserves a dropped APNG instead of flattening it during resizing", async () => {
  state.readBytes.mockResolvedValue(png(true));
  const result = await readDroppedFiles([
    {
      uri: "file:///cache/dropped/animated",
      name: "animated.png",
      mimeType: "image/png",
      size: 2 * 1024 * 1024,
      width: 4000,
      height: 3000,
    },
  ]);
  expect(result.skipped).toEqual([]);
  expect(state.manipulate).not.toHaveBeenCalled();
  expect(result.attachments[0]?.previewUri).toBe("data:image/png;base64,aGVsbG8=");
  expect(state.release).toHaveBeenCalledOnce();
  expect(state.deleted).toEqual([]);
});

it("removes a resized drop even when reading it fails", async () => {
  state.base64.mockRejectedValue(new Error("cannot read"));
  const result = await readDroppedFiles([
    {
      uri: "file:///cache/dropped/photo",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      size: 2 * 1024 * 1024,
      width: 4000,
      height: 3000,
    },
  ]);
  expect(result.attachments).toEqual([]);
  expect(result.skipped[0]?.reason).toBe("permission denied");
  expect(state.release).toHaveBeenCalledOnce();
  expect(state.deleted).toEqual(["file:///fake/photo-resized.jpg"]);
});
