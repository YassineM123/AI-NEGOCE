import type { LlmMessage, LlmOptions, LlmProvider, LlmResponse } from "./types.js"
import { LlmProviderError, causeFromHttpStatus } from "./errors.js"

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini"
  private readonly apiKey: string
  private readonly model: string
  private readonly baseUrl = "https://generativelanguage.googleapis.com/v1beta/models"

  constructor(apiKey?: string, model = "gemini-3.8-flash") {
    this.apiKey = apiKey || ""
    this.model = model
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0)
  }

  async chat(messages: LlmMessage[], options: LlmOptions = {}): Promise<LlmResponse> {
    if (!this.isConfigured()) {
      throw new Error("GEMINI_API_KEY_MISSING: Gemini provider is not configured.")
    }

    const timeout = options.timeoutMs ?? 15000
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    if (options.signal) {
      options.signal.addEventListener("abort", () => controller.abort())
    }

    try {
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }))

      const systemMessage =
        messages.find((m) => m.role === "system")?.content ||
        options.systemInstruction ||
        options.systemPrompt

      const body: Record<string, unknown> = {
        contents,
        generationConfig: {
          temperature: options.temperature ?? 0.3,
          maxOutputTokens: options.maxTokens ?? 1024,
          ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
          ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
        },
      }

      if (systemMessage) {
        body.systemInstruction = {
          parts: [{ text: systemMessage }],
        }
      }

      const url = `${this.baseUrl}/${encodeURIComponent(this.model)}:generateContent`

      let lastError: Error | null = null
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": this.apiKey,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          })

          if (!res.ok) {
            // The body is read for classification only (AG-04): it can echo the request,
            // so it is never placed in the error surfaced to callers or logs.
            const errText = await res.text().catch(() => "")
            throw new LlmProviderError(causeFromHttpStatus(res.status, errText), this.name,
              `GEMINI_API_ERROR: Gemini API error (HTTP ${res.status})`, res.status)
          }

          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> }
              finishReason?: string
            }>
            promptFeedback?: { blockReason?: string }
            usageMetadata?: {
              promptTokenCount?: number
              candidatesTokenCount?: number
              totalTokenCount?: number
            }
          }

          const candidate = data.candidates?.[0]
          const text = candidate?.content?.parts?.[0]?.text || ""
          // A blocked prompt or a safety stop without text is a refusal, not an empty answer.
          if (!text && (data.promptFeedback?.blockReason || /^(SAFETY|RECITATION|BLOCKLIST|PROHIBITED_CONTENT|SPII)$/.test(candidate?.finishReason ?? "")))
            throw new LlmProviderError("refusal", this.name, "LLM_REFUSAL: le modèle a décliné la demande")

          return {
            content: text,
            model: this.model,
            finishReason: candidate?.finishReason,
            usage: data.usageMetadata
              ? {
                  promptTokens: data.usageMetadata.promptTokenCount ?? 0,
                  completionTokens: data.usageMetadata.candidatesTokenCount ?? 0,
                  totalTokens: data.usageMetadata.totalTokenCount ?? 0,
                }
              : undefined,
          }
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err))
          if (controller.signal.aborted)
            throw new LlmProviderError("timeout", this.name, "GEMINI_TIMEOUT: délai de réponse dépassé")
          // A refusal, a credential or a credit problem will not change on a second attempt.
          if (lastError instanceof LlmProviderError && !["rate_limited", "provider_error", "timeout"].includes(lastError.failureCause))
            throw lastError
          if (!(lastError instanceof LlmProviderError))
            lastError = new LlmProviderError("unreachable", this.name, "GEMINI_UNREACHABLE: API injoignable")
          if (attempt === 0 && !controller.signal.aborted) {
            await new Promise((r) => setTimeout(r, 500))
            continue
          }
          throw lastError
        }
      }
      throw lastError || new Error("Gemini API call failed")
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async *chatStream(messages: LlmMessage[], options: LlmOptions = {}): AsyncIterable<string> {
    const res = await this.chat(messages, options)
    // Yield in small natural increments
    const words = res.content.split(" ")
    for (const w of words) {
      yield `${w} `
      await new Promise((r) => setTimeout(r, 15))
    }
  }
}
