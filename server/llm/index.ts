import { AnthropicProvider, DEFAULT_ANTHROPIC_MODEL, type AnthropicEffort } from "./anthropic-provider.js"
import { GeminiProvider } from "./gemini-provider.js"
import { MockLlmProvider } from "./mock-provider.js"
import type { LlmMessage, LlmOptions, LlmProvider, LlmResponse } from "./types.js"

export * from "./types.js"
export { AnthropicProvider, LlmRefusalError } from "./anthropic-provider.js"
export * from "./errors.js"
export { GeminiProvider } from "./gemini-provider.js"
export { MockLlmProvider } from "./mock-provider.js"

export class UnconfiguredLlmProvider implements LlmProvider {
  readonly name = "unconfigured"

  isConfigured(): boolean {
    return false
  }

  async chat(): Promise<LlmResponse> {
    throw new Error("LLM_PROVIDER_UNCONFIGURED: Aucun modèle de langage (LLM) n'est configuré sur ce serveur. Veuillez définir ANTHROPIC_API_KEY, GEMINI_API_KEY ou LLM_PROVIDER_API_KEY.")
  }
}

const ANTHROPIC_EFFORTS: readonly AnthropicEffort[] = ["low", "medium", "high", "xhigh", "max"]

export function createLlmProvider(env: NodeJS.ProcessEnv = process.env): LlmProvider {
  const providerType = (env.LLM_PROVIDER || env.AI_PROVIDER)?.toLowerCase()
  const wantsClaude = providerType === "anthropic" || providerType === "claude"
  const geminiKey = env.LLM_PROVIDER_API_KEY || env.GEMINI_API_KEY
  // The generic key belongs to whichever provider is selected explicitly.
  const anthropicKey = env.ANTHROPIC_API_KEY || (wantsClaude ? env.LLM_PROVIDER_API_KEY : undefined)

  // Claude when asked for, or when its key is the only one present.
  if (anthropicKey && (wantsClaude || (!providerType && !geminiKey))) {
    const effort = ANTHROPIC_EFFORTS.find((level) => level === env.ANTHROPIC_EFFORT?.toLowerCase())
    return new AnthropicProvider(
      anthropicKey,
      env.ANTHROPIC_MODEL || (wantsClaude ? env.LLM_MODEL : undefined) || DEFAULT_ANTHROPIC_MODEL,
      { effort },
    )
  }

  if (geminiKey && (!providerType || providerType === "gemini")) {
    return new GeminiProvider(geminiKey, env.LLM_MODEL || env.GEMINI_MODEL || "gemini-3.8-flash")
  }

  if (env.NODE_ENV === "test" || providerType === "mock" || !env.NODE_ENV || env.NODE_ENV === "development") {
    // In test and local development, default to MockLlmProvider so local developers and tests have instant natural dialogue
    return new MockLlmProvider()
  }

  return new UnconfiguredLlmProvider()
}
