import { t } from "@lingui/core/macro";
import type {
  LiveVoiceCall,
  LiveVoiceCapability,
  LiveVoiceMedia,
  LiveVoiceMediaCommand,
} from "@rakazo/core";
import { createLiveVoice } from "@rakazo/core";
import type { ApiRequestContext } from "../api/api";
import { rpc } from "../api/api";
import { ensureVoiceConsent } from "../voice/voice";

type MediaHost = {
  url: string;
  receive(message: unknown): void;
  send?: (command: LiveVoiceMediaCommand) => void;
};

const listeners = new Set<() => void>();
let currentHost: MediaHost | null = null;

export function subscribeLiveVoiceMedia(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLiveVoiceMediaHost() {
  return currentHost;
}

function mount(url: string, receive: MediaHost["receive"]): LiveVoiceMedia {
  const host: MediaHost = { url, receive };
  currentHost = host;
  for (const listener of listeners) listener();
  return {
    send: (command) => host.send?.(command),
    dispose: () => {
      if (currentHost !== host) return;
      currentHost = null;
      for (const listener of listeners) listener();
    },
  };
}

async function prepareMobileLiveVoice(requestContext: ApiRequestContext, signal: AbortSignal) {
  const url = new URL("/live-voice.html", requestContext.apiBase);
  if (url.protocol !== "https:") throw new Error(t`Live voice needs a secure connection.`);
  await ensureVoiceConsent(requestContext);
  const { AudioModule } = await import("expo-audio");
  if (signal.aborted) return url.href;
  const current = await AudioModule.getRecordingPermissionsAsync();
  if (signal.aborted) return url.href;
  const permission = current.granted
    ? current
    : await AudioModule.requestRecordingPermissionsAsync();
  if (!permission.granted)
    throw new Error(t`Allow microphone access in Settings to use live voice.`);
  return url.href;
}

export function connectMobileLiveVoice(
  botId: string,
  callId: string,
  requestContext: ApiRequestContext,
  callbacks: Pick<
    Parameters<typeof createLiveVoice>[0],
    "onReady" | "onCaption" | "onTurn" | "onFailure" | "onClosed"
  > & { capability: LiveVoiceCapability; initialMute(): boolean; greeting?: string },
) {
  const startup = new AbortController();
  let liveVoice: LiveVoiceCall | undefined;
  let muted: boolean | undefined;
  void prepareMobileLiveVoice(requestContext, startup.signal).then(
    (url) => {
      if (startup.signal.aborted) return;
      liveVoice = createLiveVoice({
        ...callbacks,
        mount: (receive) => mount(url, receive),
        prepare: (sdp, signal) =>
          rpc("voice/startLive", { botId, callId, sdp }, { requestContext, signal }),
        onReady: () => {
          callbacks.onReady();
          if (callbacks.greeting) liveVoice?.reply(callbacks.greeting);
        },
      });
      liveVoice.mute(muted ?? callbacks.initialMute());
    },
    (error: unknown) => {
      if (!startup.signal.aborted) callbacks.onFailure(error);
    },
  );
  return {
    mute(value: boolean) {
      muted = value;
      liveVoice?.mute(value);
    },
    reply: (text: string) => liveVoice?.reply(text),
    close() {
      startup.abort();
      liveVoice?.close();
    },
  };
}
