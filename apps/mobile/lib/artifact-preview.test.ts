import type { File } from "expo-file-system";
import { expect, it } from "vitest";
import { computeArtifactPreview } from "./artifact-preview";

it("selects local video playback for authenticated downloaded MP4 files", async () => {
  expect(
    await computeArtifactPreview("video/mp4", { uri: "file:///cache/video.mp4" } as File),
  ).toEqual({ kind: "video", uri: "file:///cache/video.mp4" });
});
