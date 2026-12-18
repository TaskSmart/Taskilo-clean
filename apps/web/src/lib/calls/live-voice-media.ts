import type { LiveVoiceMedia } from "@rakazo/core";

type AudioModule = {
  createAudioTransport(receive: (message: unknown) => void): LiveVoiceMedia;
};

export function mountLiveVoiceMedia(receive: (message: unknown) => void): LiveVoiceMedia {
  let disposed = false;
  let transport: LiveVoiceMedia | undefined;
  const url = new URL("/live-voice.js", window.location.origin);
  const loadAudioTransport: Promise<AudioModule> = import(/* @vite-ignore */ url.href);
  void loadAudioTransport.then(
    (module) => {
      if (disposed) return;
      transport = module.createAudioTransport(receive);
      receive({ kind: "ready" });
    },
    () => receive({ kind: "failed" }),
  );
  return {
    send: (command) => transport?.send(command),
    dispose() {
      disposed = true;
      transport?.dispose();
    },
  };
}
