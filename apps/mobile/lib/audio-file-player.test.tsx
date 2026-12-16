import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AudioFilePlayer } from "../components/audio-file-player";

const audio = vi.hoisted(() => ({
  player: {
    play: vi.fn(),
    pause: vi.fn(),
    seekTo: vi.fn(async (_position: number): Promise<void> => undefined),
  },
  status: {
    playing: false,
    isLoaded: true,
    didJustFinish: false,
    duration: 10,
    currentTime: 0,
    error: null,
    playbackState: "ready",
  },
  useAudioPlayer: vi.fn(),
}));
vi.mock("expo-audio", () => ({
  useAudioPlayer: (source: unknown) => {
    audio.useAudioPlayer(source);
    return audio.player;
  },
  useAudioPlayerStatus: () => audio.status,
}));
vi.mock("react-native", () => ({ View: "div", Text: "span" }));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("./native/native", () => ({ useMobileTokens: () => ({ destructive: "red" }) }));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  Object.assign(audio.status, {
    playing: false,
    isLoaded: true,
    didJustFinish: false,
    currentTime: 0,
  });
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
it("uses the protected local cache and waits for loading before playback", async () => {
  audio.status.isLoaded = false;
  await act(async () => root.render(<AudioFilePlayer uri="file:///fake-artifact.m4a" />));
  expect(audio.useAudioPlayer).toHaveBeenCalledWith({ uri: "file:///fake-artifact.m4a" });
  expect(container.querySelector("button")!.disabled).toBe(true);
  audio.status.isLoaded = true;
  await act(async () => root.render(<AudioFilePlayer uri="file:///fake-artifact.m4a" />));
  await act(async () => container.querySelector("button")!.click());
  expect(audio.player.play).toHaveBeenCalledOnce();
  audio.status.playing = true;
  await act(async () => root.render(<AudioFilePlayer uri="file:///fake-artifact.m4a" />));
  expect(container.textContent).toContain("Pause");
  await act(async () => container.querySelector("button")!.click());
  expect(audio.player.pause).toHaveBeenCalledOnce();
});
it("rewinds an ended clip and does not start it after the preview closes", async () => {
  audio.status.didJustFinish = true;
  let finishSeek!: () => void;
  audio.player.seekTo.mockImplementationOnce(() => {
    const pendingResult = deferred<void>();
    finishSeek = pendingResult.resolve;
    return pendingResult.promise;
  });
  await act(async () => root.render(<AudioFilePlayer uri="file:///fake-artifact.m4a" />));
  await act(async () => container.querySelector("button")!.click());
  expect(audio.player.seekTo).toHaveBeenCalledWith(0);
  await act(async () => root.render(null));
  await act(async () => finishSeek());
  expect(audio.player.play).not.toHaveBeenCalled();
});
