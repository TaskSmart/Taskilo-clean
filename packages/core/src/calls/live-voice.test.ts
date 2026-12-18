import type { LiveVoiceAnswer } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { deferred } from "../primitives/async.test-support.js";
import { createLiveVoice } from "./live-voice.js";

const answer: LiveVoiceAnswer = {
  sdp: "answer",
  events: {
    started: "started",
    transcript: "input",
    caption: "output",
    delegate: "delegate",
    progress: "progress",
    reply: "reply",
    close: "close",
    closed: "closed",
    error: "error",
  },
};

function setup() {
  vi.useFakeTimers();
  const handshake = deferred<LiveVoiceAnswer>();
  const send = vi.fn();
  const dispose = vi.fn();
  const onTurn = vi.fn();
  const onFailure = vi.fn();
  const onClosed = vi.fn();
  const onReady = vi.fn();
  const mount = vi.fn((_receive: (message: unknown) => void) => ({ send, dispose }));
  const prepare = vi.fn((_sdp: string, _signal: AbortSignal) => handshake.promise);
  const call = createLiveVoice({
    capability: { label: "Test voice", channel: "voice-events" },
    mount,
    prepare,
    onReady,
    onCaption: vi.fn(),
    onTurn,
    onFailure,
    onClosed,
  });
  function receive(message: unknown) {
    mount.mock.calls[0]?.[0](message);
  }
  function event(event: Record<string, unknown>) {
    receive({ kind: "event", event });
  }
  receive({ kind: "ready" });
  receive({ kind: "offer", sdp: "offer" });
  return {
    handshake,
    send,
    dispose,
    prepare,
    call,
    receive,
    event,
    onReady,
    onTurn,
    onFailure,
    onClosed,
  };
}

afterEach(() => vi.useRealTimers());

it("routes a caller's delegated transcript through the app and plays the reply", async () => {
  const voice = setup();
  voice.handshake.resolve(answer);
  await vi.advanceTimersByTimeAsync(0);
  voice.event({ type: "started" });
  expect(voice.onReady).toHaveBeenCalledOnce();
  voice.event({ type: "delegate", delegation: { id: "turn-1" } });
  voice.event({ type: "input", delta: "Change the appointment." });
  await vi.advanceTimersByTimeAsync(800);
  expect(voice.onTurn).toHaveBeenCalledWith("Change the appointment.");
  voice.call.reply("Which time would you like?");
  expect(voice.send).toHaveBeenLastCalledWith({
    kind: "event",
    event: expect.objectContaining({
      type: "reply",
      content: "Which time would you like?",
      delegation_id: "turn-1",
    }),
  });
  voice.call.close();
});

it("aborts a pending offer and discards the late answer on hangup", async () => {
  const voice = setup();
  voice.call.close();
  expect(voice.prepare.mock.calls[0]?.[1].aborted).toBe(true);
  voice.handshake.resolve(answer);
  await vi.advanceTimersByTimeAsync(1_200);
  expect(voice.send).not.toHaveBeenCalledWith({ kind: "answer", answer });
  expect(voice.dispose).toHaveBeenCalledOnce();
});

it("releases the media after the call limit", async () => {
  const voice = setup();
  voice.handshake.resolve(answer);
  await vi.advanceTimersByTimeAsync(0);
  voice.event({ type: "started" });
  await vi.advanceTimersByTimeAsync(5 * 60_000 + 1_200);
  expect(voice.onClosed).toHaveBeenCalledOnce();
  expect(voice.send).toHaveBeenLastCalledWith({ kind: "close" });
  expect(voice.dispose).toHaveBeenCalledOnce();
});
