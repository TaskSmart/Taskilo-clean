import type { LiveVoiceAnswer, VoiceStatus } from "@rakazo/contracts";
import { abortableDelay } from "../primitives/async.js";
import { newClientId } from "../primitives/client-id.js";

export type LiveVoiceCapability = NonNullable<VoiceStatus["live"]>;

const LIVE_CALL_LIMIT_MS = 5 * 60_000;

export type LiveVoiceMediaCommand =
  | { kind: "open"; label: string }
  | { kind: "answer"; answer: LiveVoiceAnswer }
  | { kind: "event"; event: Record<string, unknown> }
  | { kind: "mute"; muted: boolean }
  | { kind: "close" };

export type LiveVoiceMedia = {
  send(command: LiveVoiceMediaCommand): void;
  dispose(): void;
};

type LiveVoiceOptions = {
  capability: LiveVoiceCapability;
  mount(receive: (message: unknown) => void): LiveVoiceMedia;
  prepare(sdp: string, signal: AbortSignal): Promise<LiveVoiceAnswer>;
  onReady(): void;
  onCaption(text: string): void;
  onTurn(text: string): void;
  onFailure(error?: unknown): void;
  onClosed(): void;
};

function packet(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

export function createLiveVoice(options: LiveVoiceOptions) {
  const lifetime = new AbortController();
  let answer: LiveVoiceAnswer | undefined;
  let offered = false;
  let muted = false;
  let ready = false;
  let released = false;
  let transcript = "";
  let caption = "";
  let delegationId: string | null = null;
  let delegationWait: AbortController | undefined;
  const media = options.mount(receive);

  void abortableDelay(25_000, lifetime.signal).then(
    () => {
      if (!ready) fail();
    },
    () => {
      /* The call ended before the connection deadline. */
    },
  );

  void abortableDelay(LIVE_CALL_LIMIT_MS, lifetime.signal).then(end, () => {
    // The caller hung up before the limit.
  });

  function dispose() {
    if (released) return;
    released = true;
    media.dispose();
  }

  function close() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    delegationWait?.abort();
    media.send({ kind: "close" });
    void abortableDelay(1_200).then(dispose);
  }

  function fail(error?: unknown) {
    if (lifetime.signal.aborted) return;
    close();
    options.onFailure(error);
  }

  function end() {
    close();
    options.onClosed();
  }

  function sendEvent(type: string, fields: Record<string, unknown>) {
    media.send({ kind: "event", event: { type, event_id: newClientId(), ...fields } });
  }

  function delegate(id: string) {
    if (!answer || muted) return;
    delegationWait?.abort();
    const wait = new AbortController();
    delegationWait = wait;
    sendEvent(answer.events.progress, { delegation_id: id, content: "" });
    // Transcript fragments and delegation can arrive in either order.
    void abortableDelay(transcript.trim() ? 240 : 800, wait.signal).then(
      () => {
        const text = transcript.trim();
        transcript = "";
        caption = "";
        if (!text || muted || lifetime.signal.aborted) return;
        delegationId = id;
        options.onTurn(text);
      },
      () => {
        /* The caller revised the request or ended the call. */
      },
    );
  }

  function receive(value: unknown) {
    const message = packet(value);
    if (message.kind === "released") {
      dispose();
      if (!lifetime.signal.aborted) fail();
    }
    if (lifetime.signal.aborted) return;
    if (message.kind === "ready") {
      media.send({ kind: "mute", muted });
      media.send({ kind: "open", label: options.capability.channel });
    }
    if (message.kind === "failed") fail();
    if (message.kind === "closed") end();
    if (!offered && message.kind === "offer" && typeof message.sdp === "string") {
      offered = true;
      void options.prepare(message.sdp, lifetime.signal).then((result) => {
        if (lifetime.signal.aborted) return;
        answer = result;
        media.send({ kind: "answer", answer });
        if (muted) media.send({ kind: "mute", muted });
      }, fail);
    }
    if (message.kind !== "event" || !answer) return;
    const event = packet(message.event);
    const { events } = answer;
    if (event.type === events.started && !ready) {
      ready = true;
      options.onReady();
    }
    if (event.type === events.transcript && !muted && typeof event.delta === "string")
      transcript = (transcript + event.delta).slice(-12_000);
    if (event.type === events.caption && typeof event.delta === "string") {
      caption = (caption + event.delta).slice(-600);
      options.onCaption(caption);
    }
    if (event.type === events.delegate) {
      const { id } = packet(event.delegation);
      if (typeof id === "string") delegate(id);
    }
    if (event.type === events.error && typeof event.client_event_id !== "string") fail();
  }

  return {
    close,
    mute(next: boolean) {
      if (muted === next) return;
      muted = next;
      if (muted) {
        transcript = "";
        delegationWait?.abort();
      }
      media.send({ kind: "mute", muted });
    },
    reply(text: string) {
      if (!ready || !answer || lifetime.signal.aborted) return;
      caption = "";
      sendEvent(answer.events.reply, { delegation_id: delegationId, content: text });
    },
  };
}

export type LiveVoiceCall = ReturnType<typeof createLiveVoice>;
