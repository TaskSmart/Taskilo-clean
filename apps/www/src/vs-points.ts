export type VsPoints = {
  taskilo: readonly string[];
  other: readonly string[];
};

/**
 * Short card lines. Each one is a compression of the comparison already on that
 * page, not a new claim.
 */
export const VS_CARDS: Record<string, VsPoints> = {
  "muse-alternative": {
    taskilo: ["Taskilo Cloud beta", "You bring the model", "Self-hosting coming soon"],
    other: ["Meta hosts it", "Muse Spark", "Muse app and WhatsApp"],
  },
  "dots-alternative": {
    taskilo: ["Taskilo Cloud beta", "Any supported model", "Self-hosting coming soon"],
    other: ["OpenAI hosts it", "Eligible ChatGPT plans", "Not open source"],
  },
  "grok-bot-alternative": {
    taskilo: ["Taskilo Cloud beta", "You bring the model", "Self-hosting coming soon"],
    other: ["xAI hosts it", "Paid Cursor and SuperGrok", "No source to run"],
  },
  "openclaw-alternative": {
    taskilo: ["Chat in the Taskilo app", "Web, desktop and mobile", "Self-hosting coming soon"],
    other: ["Gateway for chat apps", "CLI, onboarding, config file", "MIT"],
  },
  "hermes-alternative": {
    taskilo: ["Chat in the Taskilo app", "Web, desktop and mobile", "Self-hosting coming soon"],
    other: ["Desktop app and a CLI", "Config under ~/.hermes", "MIT"],
  },
  "instinct-alternative": {
    taskilo: ["Taskilo Cloud beta", "You bring the model", "Self-hosting coming soon"],
    other: ["Hosted assistant", "Text or call", "Not self-hosted"],
  },
  "hark-alternative": {
    taskilo: ["Taskilo Cloud beta", "You bring the model", "Self-hosting coming soon"],
    other: ["Hark hosts it", "Free, with paid usage tiers", "Not self-hosted"],
  },
};

export function vsCard(slug: string): VsPoints | undefined {
  return VS_CARDS[slug];
}
