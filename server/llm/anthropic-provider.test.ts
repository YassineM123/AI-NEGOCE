import Anthropic from "@anthropic-ai/sdk"
import { describe, expect, it } from "vitest"
import {
  AnthropicProvider,
  LlmRefusalError,
  closeObjectSchemas,
  type AnthropicMessagesClient,
} from "./anthropic-provider.js"
import { createLlmProvider } from "./index.js"

type Body = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming

function fakeClient(reply: Partial<Anthropic.Beta.Messages.BetaMessage> | Error) {
  const calls: { body: Body; options?: Anthropic.RequestOptions }[] = []
  const client: AnthropicMessagesClient = {
    beta: {
      messages: {
        async create(body, options) {
          calls.push({ body, options })
          if (reply instanceof Error) throw reply
          return {
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "claude-opus-5-6",
            content: [{ type: "text", text: "Réponse fondée sur les faits fournis.", citations: null }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 120, output_tokens: 45 },
            ...reply,
          } as Anthropic.Beta.Messages.BetaMessage
        },
      },
    },
  }
  return { client, calls }
}

const provider = (client: AnthropicMessagesClient) =>
  new AnthropicProvider("sk-test-key-not-real", "claude-opus-5-6", { client })

describe("AnthropicProvider", () => {
  it("is unconfigured without a key and never calls the API", async () => {
    const { client, calls } = fakeClient({})
    const p = new AnthropicProvider("", undefined, { client })
    expect(p.isConfigured()).toBe(false)
    await expect(p.chat([{ role: "user", content: "CA ?" }])).rejects.toThrow("ANTHROPIC_API_KEY_MISSING")
    expect(calls).toHaveLength(0)
  })

  it("sends system text separately, drops sampling parameters and keeps room for reasoning", async () => {
    const { client, calls } = fakeClient({})
    const res = await provider(client).chat(
      [
        { role: "system", content: "Réponds uniquement à partir des faits." },
        { role: "assistant", content: "tour orphelin en tête d'historique" },
        { role: "user", content: "Quel est le CA de Sfax ?" },
      ],
      { temperature: 0.2, maxTokens: 320, timeoutMs: 15000 },
    )
    const { body, options } = calls[0]
    expect(body.system).toBe("Réponds uniquement à partir des faits.")
    expect(body.messages).toEqual([{ role: "user", content: "Quel est le CA de Sfax ?" }])
    expect(body).not.toHaveProperty("temperature")
    expect(body).not.toHaveProperty("thinking")
    expect(body.max_tokens).toBeGreaterThan(320)
    expect(body.output_config).toEqual({ effort: "low" })
    expect(body.fallbacks).toBe("default")
    expect(body.betas).toContain("server-side-fallback-2026-07-01")
    expect(options).toMatchObject({ timeout: 15000, maxRetries: 1 })
    expect(res).toMatchObject({
      content: "Réponse fondée sur les faits fournis.",
      model: "claude-opus-5-6",
      usage: { promptTokens: 120, completionTokens: 45, totalTokens: 165 },
    })
  })

  it("ignores thinking blocks and reports the model that actually answered", async () => {
    const { client } = fakeClient({
      model: "claude-opus-4-8",
      content: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: "Partie 1. ", citations: null },
        { type: "text", text: "Partie 2.", citations: null },
      ] as Anthropic.Beta.Messages.BetaMessage["content"],
    })
    const res = await provider(client).chat([{ role: "user", content: "Synthèse ?" }])
    expect(res.content).toBe("Partie 1. Partie 2.")
    expect(res.model).toBe("claude-opus-4-8")
  })

  it("requests a closed JSON schema for machine-readable output", async () => {
    const { client, calls } = fakeClient({
      content: [{ type: "text", text: '{"intent":"kpi_overview","language":"fr"}', citations: null }],
    })
    await provider(client).chat([{ role: "user", content: "Question: CA ?" }], {
      responseMimeType: "application/json",
      responseSchema: {
        type: "object",
        properties: { intent: { type: "string" }, language: { type: "string" } },
        required: ["intent", "language"],
      },
    })
    expect(calls[0].body.output_config?.format).toEqual({
      type: "json_schema",
      schema: {
        type: "object",
        properties: { intent: { type: "string" }, language: { type: "string" } },
        required: ["intent", "language"],
        additionalProperties: false,
      },
    })
  })

  it("closes nested objects without touching an explicit choice", () => {
    expect(
      closeObjectSchemas({
        type: "object",
        properties: {
          a: { type: "array", items: { type: "object", properties: {} } },
          b: { type: "object", additionalProperties: true },
        },
      }),
    ).toEqual({
      type: "object",
      additionalProperties: false,
      properties: {
        a: { type: "array", items: { type: "object", properties: {}, additionalProperties: false } },
        b: { type: "object", additionalProperties: true },
      },
    })
  })

  it("turns a refusal or a schema failure into an error instead of an answer", async () => {
    const refused = fakeClient({
      stop_reason: "refusal",
      content: [],
      stop_details: { type: "refusal", category: "cyber", explanation: null },
    } as unknown as Partial<Anthropic.Beta.Messages.BetaMessage>)
    await expect(provider(refused.client).chat([{ role: "user", content: "x" }])).rejects.toBeInstanceOf(LlmRefusalError)
    const invalid = fakeClient({ stop_reason: "schema_enforcement_failed" } as Partial<Anthropic.Beta.Messages.BetaMessage>)
    await expect(provider(invalid.client).chat([{ role: "user", content: "x" }])).rejects.toThrow("LLM_SCHEMA_ENFORCEMENT_FAILED")
  })

  it("maps API failures to stable codes without leaking the provider message", async () => {
    const secret = "sk-test-key-not-real"
    const failure = new Anthropic.AuthenticationError(401, { type: "error" }, `invalid x-api-key ${secret}`, new Headers())
    const { client } = fakeClient(failure)
    const error = await provider(client).chat([{ role: "user", content: "x" }]).catch((e: Error) => e)
    expect((error as Error).message).toContain("ANTHROPIC_AUTH_FAILED")
    expect((error as Error).message).not.toContain(secret)
    const limited = fakeClient(new Anthropic.RateLimitError(429, { type: "error" }, "slow down", new Headers()))
    await expect(provider(limited.client).chat([{ role: "user", content: "x" }])).rejects.toThrow("ANTHROPIC_RATE_LIMITED")
  })
})

describe("createLlmProvider", () => {
  const key = "sk-test-key-not-real"
  it("selects Claude when requested or when its key is the only one", () => {
    expect(createLlmProvider({ NODE_ENV: "development", LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: key }).name).toBe("anthropic")
    expect(createLlmProvider({ NODE_ENV: "production", AI_PROVIDER: "claude", LLM_PROVIDER_API_KEY: key }).name).toBe("anthropic")
    expect(createLlmProvider({ NODE_ENV: "production", ANTHROPIC_API_KEY: key }).name).toBe("anthropic")
  })
  it("keeps the existing Gemini and fallback behaviour", () => {
    expect(createLlmProvider({ NODE_ENV: "production", GEMINI_API_KEY: key }).name).toBe("gemini")
    expect(createLlmProvider({ NODE_ENV: "production", GEMINI_API_KEY: key, ANTHROPIC_API_KEY: key }).name).toBe("gemini")
    expect(createLlmProvider({ NODE_ENV: "production", LLM_PROVIDER: "anthropic" }).name).toBe("unconfigured")
    expect(createLlmProvider({ NODE_ENV: "test", LLM_PROVIDER: "anthropic" }).name).toBe("mock")
  })
})
