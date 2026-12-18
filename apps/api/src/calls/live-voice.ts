import { aiRecipient, liveVoiceProvider } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { admitSpeech } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { resolveThreadTarget } from "../threads/thread-target.js";

export function liveVoiceCapability(deps: Pick<RouterDeps, "env">) {
  const config = deps.env.deploymentLiveVoice;
  return config && deps.env.phoneCallsEnabled
    ? liveVoiceProvider(config.provider)?.capability
    : undefined;
}

export function liveVoiceRecipient(deps: Pick<RouterDeps, "env">) {
  const config = deps.env.deploymentLiveVoice;
  return config && liveVoiceCapability(deps)
    ? aiRecipient({ provider: config.provider, use: "voice" })
    : null;
}

export async function startLiveVoice(
  deps: Pick<RouterDeps, "env" | "prisma">,
  actor: Actor,
  input: { botId: string; callId: string; sdp: string },
  signal?: AbortSignal,
) {
  const config = deps.env.deploymentLiveVoice;
  const provider = config && liveVoiceProvider(config.provider);
  if (!config || !provider || !liveVoiceCapability(deps))
    throw new ClientError("NOT_FOUND", "Live voice is unavailable.");
  if (!/^v=0\r?\n/.test(input.sdp) || !/^m=audio /m.test(input.sdp) || /^m=video /m.test(input.sdp))
    throw new ClientError("BAD_REQUEST", "An audio-only call offer is required.");
  await resolveThreadTarget(deps.prisma, actor, input);
  const recipient = liveVoiceRecipient(deps);
  if (
    recipient &&
    !(await deps.prisma.aiDataConsent.findFirst({
      where: {
        userId: actor.userId,
        spaceId: actor.spaceId,
        version: AI_DISCLOSURE_VERSION,
        recipientKey: recipient.key,
      },
      select: { recipientKey: true },
    }))
  )
    throw new ClientError(
      "FORBIDDEN",
      "Review voice data sharing before continuing.",
      "AI_CONSENT_REQUIRED",
    );

  signal?.throwIfAborted();
  await admitSpeech(
    deps.prisma,
    { ...actor, callId: input.callId },
    config.provider,
    "live",
    {
      ...config.pricing,
      model: config.connection.model,
      unit: "seconds",
    },
    config.dailySessions,
  );
  return provider.start(config.connection, input.sdp, signal);
}
