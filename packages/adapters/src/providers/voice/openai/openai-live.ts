import { LiveVoiceAnswerSchema } from "@rakazo/contracts";
import { ClientError, deadlineSignal } from "@rakazo/core";
import { z } from "zod";
import type { LiveVoiceConnection } from "../../../voice/voice-provider-descriptor.js";
import { liveVoiceInstructions } from "./openai-live.prompt.js";

const liveSession = z.object({ transport: z.object({ sdp: z.string() }) });

export async function startOpenAiLive(
  connection: LiveVoiceConnection,
  sdp: string,
  signal?: AbortSignal,
) {
  const response = await fetch("https://api.openai.com/v1/live/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${connection.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      session: {
        model: connection.model,
        audio: { output: { voice: connection.voiceId } },
        wake_policy: { type: "speech" },
        idle_timeout_s: 30,
        instructions: liveVoiceInstructions,
        delegation: { type: "client", acknowledgement_delay_ms: 800 },
      },
      transport: { type: "webrtc", sdp },
    }),
    signal: deadlineSignal(15_000, signal),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ClientError(
      response.status === 429 ? "TOO_MANY_REQUESTS" : "SERVICE_UNAVAILABLE",
      "Live voice is unavailable. Try again shortly.",
    );
  }
  const result = liveSession.parse(await response.json());
  return LiveVoiceAnswerSchema.parse({
    sdp: result.transport.sdp,
    events: {
      started: "session.started",
      transcript: "session.input_transcript.delta",
      caption: "session.output_transcript.delta",
      delegate: "session.delegation.created",
      progress: "session.thinking.append",
      reply: "session.commentary.append",
      close: "session.close",
      closed: "session.closed",
      error: "error",
    },
  });
}
