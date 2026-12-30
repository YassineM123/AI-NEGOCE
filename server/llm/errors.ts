/**
 * AG-04 — machine-readable cause of a language-model provider failure.
 * The cause is safe to log and to return to a client: it never carries the
 * provider's own message, a request excerpt or a credential.
 */
export const LLM_FAILURE_CAUSES = [
  "timeout", "rate_limited", "insufficient_credit", "refusal",
  "authentication", "unreachable", "provider_error", "empty_response", "other",
] as const
export type LlmFailureCause = typeof LLM_FAILURE_CAUSES[number]

export type LlmFailure = {
  cause: LlmFailureCause
  provider: string | null
  httpStatus: number | null
  /** True when the same request may succeed later without any change on our side. */
  retryable: boolean
}

const RETRYABLE: Record<LlmFailureCause, boolean> = {
  timeout: true, rate_limited: true, unreachable: true, provider_error: true, empty_response: true,
  insufficient_credit: false, refusal: false, authentication: false, other: false,
}

/** Thrown by providers. `message` stays a stable code, never the provider's text. */
export class LlmProviderError extends Error {
  readonly failureCause: LlmFailureCause
  readonly provider: string
  readonly httpStatus: number | null
  constructor(failureCause: LlmFailureCause, provider: string, message: string, httpStatus: number | null = null) {
    super(message)
    this.name = "LlmProviderError"
    this.failureCause = failureCause
    this.provider = provider
    this.httpStatus = httpStatus
  }
}

/**
 * Cause from an HTTP status; `body` is only searched for explicit credit vocabulary.
 * A bare mention of "billing" is not enough: some providers append it to every
 * per-minute rate-limit message.
 */
export function causeFromHttpStatus(status: number, body = ""): LlmFailureCause {
  if (status === 402 || /credit balance|billing_error|insufficient[_ ](?:credits?|funds|quota)|payment required|credits? (?:are |is )?(?:depleted|exhausted)/i.test(body))
    return "insufficient_credit"
  if (status === 429) return "rate_limited"
  if (status === 401 || status === 403) return "authentication"
  if (status === 408 || status === 504) return "timeout"
  if (status >= 500) return "provider_error"
  return "other"
}

/**
 * Classify anything thrown around a provider call. Unknown errors are "other":
 * a cause is never guessed from free text beyond the few stable markers below.
 */
export function classifyLlmFailure(error: unknown, provider: string | null = null): LlmFailure {
  const make = (cause: LlmFailureCause, from: string | null = provider, httpStatus: number | null = null): LlmFailure =>
    ({ cause, provider: from, httpStatus, retryable: RETRYABLE[cause] })
  if (error instanceof LlmProviderError) return make(error.failureCause, error.provider, error.httpStatus)
  if (!(error instanceof Error)) return make("other")
  if (error.name === "AbortError" || error.name === "TimeoutError") return make("timeout")
  const text = error.message
  const http = /\bHTTP (\d{3})\b/.exec(text)
  if (http) return make(causeFromHttpStatus(Number(http[1]), text), provider, Number(http[1]))
  if (/ETIMEDOUT|timed? ?out|d[ée]lai d[ée]pass[ée]/i.test(text)) return make("timeout")
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|UNREACHABLE/i.test(text)) return make("unreachable")
  if (/API_KEY_MISSING|PROVIDER_UNCONFIGURED/.test(text)) return make("authentication")
  return make("other")
}

/** French message for the user; states the cause without any provider detail. */
export const LLM_FAILURE_MESSAGES: Record<LlmFailureCause, string> = {
  timeout: "Le modèle conversationnel n'a pas répondu dans le délai imparti. Réessayez ; cet appel n'est pas décompté de votre quota.",
  rate_limited: "Le fournisseur du modèle limite temporairement le débit. Réessayez dans quelques minutes ; cet appel n'est pas décompté.",
  insufficient_credit: "Le crédit du compte fournisseur du modèle est insuffisant. Un administrateur doit le réapprovisionner ; cet appel n'est pas décompté.",
  refusal: "Le modèle a décliné cette demande. Reformulez la question ; cet appel n'est pas décompté.",
  authentication: "La clé ou les droits d'accès au modèle sont refusés par le fournisseur. Un administrateur doit vérifier la configuration ; cet appel n'est pas décompté.",
  unreachable: "Le fournisseur du modèle est injoignable depuis le serveur. Réessayez plus tard ; cet appel n'est pas décompté.",
  provider_error: "Le fournisseur du modèle a renvoyé une erreur interne. Réessayez plus tard ; cet appel n'est pas décompté.",
  empty_response: "Le modèle a renvoyé une réponse vide. Réessayez ; cet appel n'est pas décompté.",
  other: "Modèle conversationnel temporairement indisponible ; cet appel n'est pas décompté.",
}

/** HTTP status returned by our API for each cause. */
export const LLM_FAILURE_HTTP_STATUS: Record<LlmFailureCause, number> = {
  timeout: 504, rate_limited: 503, insufficient_credit: 503, authentication: 503,
  refusal: 422, unreachable: 502, provider_error: 502, empty_response: 502, other: 502,
}
