import Anthropic from "@anthropic-ai/sdk"
import type { LlmMessage, LlmOptions, LlmProvider, LlmResponse } from "./types.js"
import { LlmProviderError } from "./errors.js"

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-6"

/** Beta flag for the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_BETA = "server-side-fallback-2026-07-01"

/**
 * Thinking is always on for the current Claude models and is billed inside
 * `max_tokens`. Callers of this interface pass the size of the *visible*
 * answer they want (320 tokens for a specialist), so room for reasoning is
 * added on top; otherwise a short cap would be spent before any text.
 */
const THINKING_HEADROOM_TOKENS = 2048

export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max"

/** The slice of the SDK the provider needs; lets tests inject a fake client. */
export type AnthropicMessagesClient = {
  beta: {
    messages: {
      create(
        body: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
        options?: Anthropic.RequestOptions,
      ): PromiseLike<Anthropic.Beta.Messages.BetaMessage>
    }
  }
}

export class LlmRefusalError extends LlmProviderError {
  readonly category: string | null
  constructor(category: string | null, provider = "anthropic") {
    super("refusal", provider, "LLM_REFUSAL: le modèle a décliné la demande")
    this.name = "LlmRefusalError"
    this.category = category
  }
}

/**
 * Low account credit is reported either as HTTP 402 / `billing_error`, or as an
 * invalid request whose stable code or text names the credit balance. The text
 * match is a last resort and is used for classification only, never surfaced.
 */
function isInsufficientCredit(error: InstanceType<typeof Anthropic.APIError>): boolean {
  return error.status === 402 || error.type === "billing_error" ||
    /credit|billing/i.test(error.errorCode ?? "") ||
    /credit balance/i.test(error.apiMessage ?? error.message ?? "")
}

/** Structured outputs require closed objects; Gemini-style schemas omit the flag. */
export function closeObjectSchemas(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(closeObjectSchemas)
  if (!schema || typeof schema !== "object") return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema as Record<string, unknown>))
    out[key] = closeObjectSchemas(value)
  if (out.type === "object" && out.additionalProperties === undefined)
    out.additionalProperties = false
  return out
}

function toConversation(messages: LlmMessage[]): Anthropic.Beta.Messages.BetaMessageParam[] {
  const turns = messages
    .filter((m) => m.role !== "system" && m.content.trim().length > 0)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }))
  // The API requires the first turn to be the user's; a trimmed history can start mid-exchange.
  while (turns.length && turns[0].role !== "user") turns.shift()
  return turns
}

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic"
  private readonly apiKey: string
  private readonly model: string
  private readonly effort: AnthropicEffort
  private client: AnthropicMessagesClient | null

  constructor(
    apiKey?: string,
    model = DEFAULT_ANTHROPIC_MODEL,
    options: { effort?: AnthropicEffort; client?: AnthropicMessagesClient } = {},
  ) {
    this.apiKey = (apiKey ?? "").trim()
    this.model = model
    this.effort = options.effort ?? "low"
    this.client = options.client ?? null
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0
  }

  private sdk(): AnthropicMessagesClient {
    this.client ??= new Anthropic({ apiKey: this.apiKey })
    return this.client
  }

  async chat(messages: LlmMessage[], options: LlmOptions = {}): Promise<LlmResponse> {
    if (!this.isConfigured())
      throw new Error("ANTHROPIC_API_KEY_MISSING: Claude provider is not configured.")

    const system =
      messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n") ||
      options.systemInstruction ||
      options.systemPrompt
    const conversation = toConversation(messages)
    if (!conversation.length) throw new Error("LLM_EMPTY_PROMPT: aucun message utilisateur")

    const wantsJson = options.responseMimeType === "application/json" && options.responseSchema
    // Sampling parameters (temperature/top_p) are rejected by current Claude
    // models, so `options.temperature` is intentionally not forwarded.
    const body: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming = {
      model: this.model,
      max_tokens: (options.maxTokens ?? 1024) + THINKING_HEADROOM_TOKENS,
      messages: conversation,
      ...(system ? { system } : {}),
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: {
        effort: this.effort,
        ...(wantsJson
          ? {
              format: {
                type: "json_schema" as const,
                schema: closeObjectSchemas(options.responseSchema) as Record<string, unknown>,
              },
            }
          : {}),
      },
    }

    let response: Anthropic.Beta.Messages.BetaMessage
    try {
      response = await this.sdk().beta.messages.create(body, {
        timeout: options.timeoutMs ?? 15000,
        maxRetries: 1,
        ...(options.signal ? { signal: options.signal } : {}),
      })
    } catch (error) {
      // Most specific first; never put the provider's message (it can echo the
      // request) or the key into the error surfaced to callers. Each failure carries
      // a machine-readable cause (AG-04) so that callers can tell them apart.
      const fail = (cause: ConstructorParameters<typeof LlmProviderError>[0], message: string, status: number | null = null) =>
        new LlmProviderError(cause, this.name, message, status)
      if (error instanceof Anthropic.APIConnectionTimeoutError)
        throw fail("timeout", "ANTHROPIC_TIMEOUT: délai de réponse dépassé")
      if (error instanceof Anthropic.APIUserAbortError)
        throw fail("timeout", "ANTHROPIC_ABORTED: appel interrompu avant la réponse")
      if (error instanceof Anthropic.APIError && typeof error.status === "number" && isInsufficientCredit(error))
        throw fail("insufficient_credit", `ANTHROPIC_INSUFFICIENT_CREDIT: crédit du compte insuffisant (HTTP ${error.status})`, error.status)
      if (error instanceof Anthropic.AuthenticationError)
        throw fail("authentication", "ANTHROPIC_AUTH_FAILED: clé API refusée (HTTP 401)", 401)
      if (error instanceof Anthropic.PermissionDeniedError)
        throw fail("authentication", "ANTHROPIC_PERMISSION_DENIED: accès au modèle refusé (HTTP 403)", 403)
      if (error instanceof Anthropic.NotFoundError)
        throw fail("other", `ANTHROPIC_MODEL_NOT_FOUND: modèle ${this.model} indisponible (HTTP 404)`, 404)
      if (error instanceof Anthropic.RateLimitError)
        throw fail("rate_limited", "ANTHROPIC_RATE_LIMITED: limite de débit atteinte (HTTP 429)", 429)
      if (error instanceof Anthropic.BadRequestError)
        throw fail("other", "ANTHROPIC_BAD_REQUEST: requête refusée par l'API (HTTP 400)", 400)
      if (error instanceof Anthropic.APIConnectionError)
        throw fail("unreachable", "ANTHROPIC_UNREACHABLE: API injoignable")
      if (error instanceof Anthropic.APIError) {
        const status = typeof error.status === "number" ? error.status : null
        throw fail(status !== null && status >= 500 ? "provider_error" : "other", `ANTHROPIC_API_ERROR: HTTP ${status ?? "inconnu"}`, status)
      }
      throw error
    }

    if (response.stop_reason === "refusal") {
      const details = response.stop_details
      throw new LlmRefusalError(details?.type === "refusal" ? (details.category ?? null) : null)
    }
    if (response.stop_reason === "schema_enforcement_failed")
      throw new LlmProviderError("other", this.name, "LLM_SCHEMA_ENFORCEMENT_FAILED: sortie non conforme au schéma")

    const content = response.content
      .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("")

    const promptTokens =
      response.usage.input_tokens +
      (response.usage.cache_read_input_tokens ?? 0) +
      (response.usage.cache_creation_input_tokens ?? 0)
    const completionTokens = response.usage.output_tokens

    return {
      content,
      // The fallback model answers when the requested one declines; report who actually served.
      model: response.model,
      finishReason: response.stop_reason ?? undefined,
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
    }
  }
}
