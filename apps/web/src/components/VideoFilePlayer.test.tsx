// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { VideoFilePlayer } from "./VideoFilePlayer";

afterEach(() => vi.unstubAllGlobals());
it("plays protected bytes through a local URL and revokes it when closed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const createObjectURL = vi.fn((_blob: Blob) => "blob:fake-protected-video");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    },
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <VideoFilePlayer bytes={new Uint8Array([1, 2, 3])} mimeType="video/mp4" name="Recording" />,
      );
    });
    const video = container.querySelector("video")!;
    expect(video.src).toBe("blob:fake-protected-video");
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.playsInline).toBe(true);
    expect(video.getAttribute("aria-label")).toBe("Recording");
    expect(createObjectURL.mock.calls[0]![0]).toBeInstanceOf(Blob);
  } finally {
    await act(async () => root.unmount());
  }
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-protected-video");
});
