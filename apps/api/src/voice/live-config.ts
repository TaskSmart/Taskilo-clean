import { liveVoiceProvider } from "@rakazo/adapters";
import { z } from "zod";

const config = z
  .object({
    provider: z.string().min(1),
    connection: z.object({
      apiKey: z.string().trim().min(1),
      model: z.string().min(1),
      voiceId: z.string().min(1),
    }),
    dailySessions: z.number().int().positive(),
    pricing: z.object({
      microsPerUnit: z.number().nonnegative().finite(),
      maxRequestMicros: z.number().int().positive().safe(),
      source: z.url({ protocol: /^https$/ }),
      version: z.string().min(1),
    }),
  })
  .strict();

export type DeploymentLiveVoice = z.infer<typeof config>;

export function deploymentLiveVoiceFromEnv(
  value: string | undefined,
): DeploymentLiveVoice | undefined {
  if (!value?.trim()) return undefined;
  try {
    const parsed = config.parse(JSON.parse(value));
    if (liveVoiceProvider(parsed.provider)) return parsed;
  } catch {
    // The input can contain a project key.
  }
  throw new Error("Invalid deployment live voice configuration");
}
