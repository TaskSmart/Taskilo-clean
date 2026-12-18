export function createAudioTransport(emit) {
  const player = document.createElement("audio");
  player.autoplay = true;
  player.playsInline = true;
  let peer;
  let audio;
  let channel;
  let startTimer;
  let stopTimer;
  let events;
  let ended = false;
  let muted = true;

  function release() {
    if (ended) return;
    ended = true;
    clearTimeout(startTimer);
    clearTimeout(stopTimer);
    for (const track of audio?.getTracks() ?? []) track.stop();
    channel?.close();
    peer?.close();
    player.srcObject = null;
    emit({ kind: "released" });
  }

  function fail() {
    if (ended) return;
    emit({ kind: "failed" });
    release();
  }

  async function open(label) {
    startTimer = setTimeout(fail, 25_000);
    const microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true },
    });
    if (ended) {
      for (const track of microphone.getTracks()) track.stop();
      return;
    }
    audio = microphone;
    peer = new RTCPeerConnection();
    channel = peer.createDataChannel(label);
    channel.addEventListener("message", ({ data }) => {
      if (typeof data !== "string" || !events) return;
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      if (event?.type === events.started) clearTimeout(startTimer);
      if (event?.type === events.closed) {
        emit({ kind: "closed" });
        release();
        return;
      }
      if (
        [events.started, events.transcript, events.caption, events.delegate, events.error].includes(
          event?.type,
        )
      )
        emit({ kind: "event", event });
    });
    channel.addEventListener("close", fail);
    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "failed") fail();
    });
    peer.addEventListener("track", ({ track, streams }) => {
      player.srcObject = streams[0] ?? new MediaStream([track]);
      void player.play().catch(fail);
    });
    for (const track of audio.getTracks()) {
      track.enabled = !muted;
      peer.addTrack(track, audio);
    }
    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== "complete") {
      await new Promise((resolve) => {
        peer.addEventListener("icegatheringstatechange", function gatheringChanged() {
          if (peer.iceGatheringState !== "complete") return;
          peer.removeEventListener("icegatheringstatechange", gatheringChanged);
          resolve();
        });
      });
    }
    if (!ended) emit({ kind: "offer", sdp: peer.localDescription.sdp });
  }

  async function receive(message) {
    if (ended || !message) return;
    if (message.kind === "open" && !startTimer) await open(message.label);
    if (message.kind === "answer" && peer && !events) {
      events = message.answer.events;
      await peer.setRemoteDescription({ type: "answer", sdp: message.answer.sdp });
    }
    if (message.kind === "event" && channel?.readyState === "open")
      channel.send(JSON.stringify(message.event));
    if (message.kind === "mute") {
      muted = message.muted;
      for (const track of audio?.getAudioTracks() ?? []) track.enabled = !muted;
    }
    if (message.kind === "close" && !stopTimer) {
      for (const track of audio?.getTracks() ?? []) track.stop();
      player.muted = true;
      if (!events || channel?.readyState !== "open") release();
      else {
        channel.send(JSON.stringify({ type: events.close }));
        stopTimer = setTimeout(release, 1_000);
      }
    }
  }

  return {
    send(message) {
      void receive(message).catch(fail);
    },
    dispose: release,
  };
}

const nativeHost = window.ReactNativeWebView;
if (nativeHost) {
  const emit = (message) => nativeHost.postMessage(JSON.stringify(message));
  const transport = createAudioTransport(emit);
  const onMessage = (event) => {
    try {
      transport.send(typeof event.data === "string" ? JSON.parse(event.data) : event.data);
    } catch {
      emit({ kind: "failed" });
      transport.dispose();
    }
  };
  window.addEventListener("message", onMessage);
  document.addEventListener("message", onMessage);
  window.addEventListener("pagehide", transport.dispose, { once: true });
  emit({ kind: "ready" });
}
