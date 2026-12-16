// Regional endpoints and subscription plans share their provider's brand mark.
const providerAssets: Record<string, string> = {
  "amazon-bedrock": "bedrock-color",
  "ant-ling": "ling-color",
  anthropic: "anthropic",
  "azure-openai-responses": "azure-color",
  baseten: "baseten",
  cerebras: "cerebras-color",
  claude: "claude-color",
  "cloudflare-ai-gateway": "cloudflare-color",
  "cloudflare-workers-ai": "cloudflare-color",
  concentrate: "concentrate",
  deepinfra: "deepinfra-color",
  deepseek: "deepseek-color",
  fireworks: "fireworks-color",
  "github-copilot": "githubcopilot",
  google: "google-color",
  gemini: "gemini-color",
  "google-vertex": "vertexai-color",
  groq: "groq",
  huggingface: "huggingface-color",
  "kimi-coding": "kimi-color",
  meta: "meta-color",
  minimax: "minimax-color",
  "minimax-cn": "minimax-color",
  mistral: "mistral-color",
  moonshotai: "moonshot",
  "moonshotai-cn": "moonshot",
  nvidia: "nvidia-color",
  "ollama-cloud": "ollama-color",
  openai: "openai",
  "openai-codex": "openai",
  opencode: "opencode",
  "opencode-go": "opencode",
  openrouter: "openrouter",
  qwen: "qwen-color",
  moonshot: "moonshot",
  "qwen-token-plan": "qwen-color",
  "qwen-token-plan-cn": "qwen-color",
  "qwen-token-plan-individual": "qwen-color",
  together: "together-color",
  "vercel-ai-gateway": "vercel",
  xai: "xai",
  xiaomi: "xiaomimimo",
  "xiaomi-token-plan-ams": "xiaomimimo",
  "xiaomi-token-plan-cn": "xiaomimimo",
  "xiaomi-token-plan-sgp": "xiaomimimo",
  zai: "zai",
  "zai-coding-cn": "zai",
};

/** Bundled artwork for the maker or the model connection. */
function modelProviderLogo(provider?: string | null): string | undefined {
  return provider && Object.hasOwn(providerAssets, provider) ? providerAssets[provider] : undefined;
}

export function modelIdentityLogo(maker: string | undefined, provider?: string | null) {
  return modelProviderLogo(maker === "google" ? "gemini" : maker) ?? modelProviderLogo(provider);
}
