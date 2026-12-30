import Anthropic from "@anthropic-ai/sdk"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AnthropicProvider, LlmRefusalError, type AnthropicMessagesClient } from "./anthropic-provider.js"
import { GeminiProvider } from "./gemini-provider.js"
import { LlmProviderError, causeFromHttpStatus, classifyLlmFailure } from "./errors.js"

const failing = (error: Error): AnthropicMessagesClient => ({
  beta: { messages: { async create() { throw error } } },
})
const anthropic = (error: Error) =>
  new AnthropicProvider("sk-test-key-not-real", "claude-opus-5-6", { client: failing(error) })
    .chat([{ role: "user", content: "x" }]).catch((e: unknown) => e)
const headers = new Headers()

describe("AG-04 — cause of a provider failure", () => {
  it("classifies by HTTP status and explicit credit vocabulary only", () => {
    expect(causeFromHttpStatus(429)).toBe("rate_limited")
    expect(causeFromHttpStatus(402)).toBe("insufficient_credit")
    expect(causeFromHttpStatus(400, "Your credit balance is too low to access the API")).toBe("insufficient_credit")
    expect(causeFromHttpStatus(429, "Quota exceeded for requests per minute; see plan and billing details")).toBe("rate_limited")
    expect(causeFromHttpStatus(401)).toBe("authentication")
    expect(causeFromHttpStatus(403)).toBe("authentication")
    expect(causeFromHttpStatus(504)).toBe("timeout")
    expect(causeFromHttpStatus(529)).toBe("provider_error")
    expect(causeFromHttpStatus(400)).toBe("other")
  })

  it("classifies thrown values without guessing", () => {
    expect(classifyLlmFailure(new LlmProviderError("rate_limited", "p", "X", 429)))
      .toEqual({ cause: "rate_limited", provider: "p", httpStatus: 429, retryable: true })
    expect(classifyLlmFailure(new DOMException("aborted", "AbortError"), "p").cause).toBe("timeout")
    expect(classifyLlmFailure(new TypeError("fetch failed"), "p").cause).toBe("unreachable")
    expect(classifyLlmFailure(new Error("LLM_PROVIDER_UNCONFIGURED: …"), "p").cause).toBe("authentication")
    expect(classifyLlmFailure(new Error("anything else"), "p"))
      .toEqual({ cause: "other", provider: "p", httpStatus: null, retryable: false })
    expect(classifyLlmFailure("not an error").cause).toBe("other")
    expect(classifyLlmFailure(new LlmRefusalError("cyber")))
      .toEqual({ cause: "refusal", provider: "anthropic", httpStatus: null, retryable: false })
  })

  it("Anthropic: timeout, rate limit, insufficient credit, authentication, overload and connection are told apart", async () => {
    const cases: Array<[Error, string, number | null, string]> = [
      [new Anthropic.APIConnectionTimeoutError(), "timeout", null, "ANTHROPIC_TIMEOUT"],
      [new Anthropic.APIUserAbortError(), "timeout", null, "ANTHROPIC_ABORTED"],
      [new Anthropic.APIConnectionError({ message: "socket hang up" }), "unreachable", null, "ANTHROPIC_UNREACHABLE"],
      [new Anthropic.RateLimitError(429, { type: "error" }, "slow down", headers), "rate_limited", 429, "ANTHROPIC_RATE_LIMITED"],
      [new Anthropic.BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
        "Your credit balance is too low to access the Anthropic API.", headers), "insufficient_credit", 400, "ANTHROPIC_INSUFFICIENT_CREDIT"],
      [new Anthropic.BadRequestError(400, { type: "error" }, "max_tokens: too large", headers), "other", 400, "ANTHROPIC_BAD_REQUEST"],
      [new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key sk-test-key-not-real", headers), "authentication", 401, "ANTHROPIC_AUTH_FAILED"],
      [new Anthropic.PermissionDeniedError(403, { type: "error" }, "no access", headers), "authentication", 403, "ANTHROPIC_PERMISSION_DENIED"],
      [new Anthropic.InternalServerError(529, { type: "error" }, "overloaded", headers), "provider_error", 529, "ANTHROPIC_API_ERROR"],
    ]
    for (const [thrown, cause, status, code] of cases) {
      const error = await anthropic(thrown)
      expect(error, code).toBeInstanceOf(LlmProviderError)
      const e = error as LlmProviderError
      expect([e.failureCause, e.httpStatus, e.provider], code).toEqual([cause, status, "anthropic"])
      expect(e.message, code).toContain(code)
      // The provider's own text (which may echo the request or the key) is never copied.
      expect(e.message, code).not.toMatch(/credit balance|slow down|sk-test|socket|overloaded|max_tokens/)
    }
  })
})

describe("AG-04 — Gemini failures carry a cause and no response body", () => {
  afterEach(() => vi.unstubAllGlobals())
  const call = () => new GeminiProvider("test-key-not-real", "gemini-test")
    .chat([{ role: "user", content: "x" }], { timeoutMs: 2000 }).catch((e: unknown) => e)
  const respond = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })))

  it("maps authentication, credit and safety refusals without retrying them", async () => {
    respond(403, { error: { message: "API key not valid: test-key-not-real" } })
    let e = await call() as LlmProviderError
    expect([e.failureCause, e.httpStatus, e.provider]).toEqual(["authentication", 403, "gemini"])
    expect(e.message).toBe("GEMINI_API_ERROR: Gemini API error (HTTP 403)")
    expect(fetch).toHaveBeenCalledTimes(1)

    respond(402, { error: { message: "payment required" } })
    e = await call() as LlmProviderError
    expect(e.failureCause).toBe("insufficient_credit")

    respond(200, { candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] })
    e = await call() as LlmProviderError
    expect(e.failureCause).toBe("refusal")
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("retries a rate limit once, then reports it; a network failure is 'unreachable'", async () => {
    respond(429, { error: { message: "Resource exhausted, check plan and billing details" } })
    let e = await call() as LlmProviderError
    expect([e.failureCause, e.httpStatus]).toEqual(["rate_limited", 429])
    expect(fetch).toHaveBeenCalledTimes(2)

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed") }))
    e = await call() as LlmProviderError
    expect(e.failureCause).toBe("unreachable")
    expect(e.message).toBe("GEMINI_UNREACHABLE: API injoignable")
  })

  it("reports a timeout when the deadline aborts the request", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
    })))
    const e = await new GeminiProvider("test-key-not-real", "gemini-test")
      .chat([{ role: "user", content: "x" }], { timeoutMs: 30 }).catch((x: unknown) => x) as LlmProviderError
    expect(e).toBeInstanceOf(LlmProviderError)
    expect(e.failureCause).toBe("timeout")
  })
})
