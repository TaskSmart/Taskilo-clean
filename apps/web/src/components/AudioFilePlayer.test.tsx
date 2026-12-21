// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AudioFilePlayer } from "./AudioFilePlayer";

afterEach(() => vi.unstubAllGlobals());
it("plays protected bytes through a local URL and revokes it when closed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const createObjectURL = vi.fn((_blob: Blob) => "blob:fake-protected-audio");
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
        <AudioFilePlayer
          bytes={new Uint8Array([1, 2, 3])}
          mimeType="audio/mpeg"
          name="Recording"
        />,
      );
    });
    const audio = container.querySelector("audio")!;
    expect(audio.src).toBe("blob:fake-protected-audio");
    expect(audio.controls).toBe(true);
    expect(audio.autoplay).toBe(false);
    expect(audio.getAttribute("aria-label")).toBe("Recording");
    expect(createObjectURL.mock.calls[0]![0]).toBeInstanceOf(Blob);
  } finally {
    await act(async () => root.unmount());
  }
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-protected-audio");
});
