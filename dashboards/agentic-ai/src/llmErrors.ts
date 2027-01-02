// What went wrong with a conversation turn, in French and with the right remedy (audit AG-04).
// The server classifies the failure of the LLM provider (`error.cause`), says whether a retry
// can help (`error.retryable`) and whether the call was charged to the daily quota
// (`error.quotaCharged`). This module only words what the server states. Pure: no React, no network.

export type LlmCause = "timeout" | "rate_limited" | "insufficient_credit" | "refusal" | "authentication" | "unreachable" | "provider_error" | "empty_response" | "other"
export type LlmBudget = { callsToday: number; dailyLimit: number; failedCallsToday: number | null }
export type WorkspaceFailure = {
  status: number
  code: string | null
  cause: LlmCause | null
  /** True only when the server says a new attempt can succeed. */
  retryable: boolean
  /** null when the server does not say whether the call was charged. */
  quotaCharged: boolean | null
  budget: LlmBudget | null
  serverMessage: string | null
}

const CAUSES: Readonly<Record<LlmCause, string>> = {
  timeout: "Le fournisseur LLM n'a pas répondu dans le délai imparti",
  rate_limited: "Le fournisseur LLM limite temporairement le nombre d'appels",
  insufficient_credit: "Le fournisseur LLM n'a plus de crédit",
  refusal: "Le fournisseur LLM a refusé de répondre à cette demande",
  authentication: "Le fournisseur LLM refuse la clé configurée sur le serveur",
  unreachable: "Le fournisseur LLM est injoignable",
  provider_error: "Le fournisseur LLM a renvoyé une erreur",
  empty_response: "Le fournisseur LLM a renvoyé une réponse vide",
  other: "L'appel au fournisseur LLM a échoué",
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

/** Reads the error body of a workspace route; every absent field stays absent. */
export function readWorkspaceFailure(status: number, body: unknown): WorkspaceFailure {
  const error = object(object(body)?.error)
  const cause = typeof error?.cause === "string" && error.cause in CAUSES ? (error.cause as LlmCause) : null
  const budget = object(error?.budget)
  const callsToday = count(budget?.callsToday)
  const dailyLimit = count(budget?.dailyLimit)
  return {
    status,
    code: typeof error?.code === "string" ? error.code : null,
    cause,
    retryable: error?.retryable === true,
    quotaCharged: typeof error?.quotaCharged === "boolean" ? error.quotaCharged : null,
    budget: callsToday === null || dailyLimit === null ? null : { callsToday, dailyLimit, failedCallsToday: count(budget?.failedCallsToday) },
    serverMessage: typeof error?.message === "string" && error.message ? error.message : null,
  }
}

/** One sentence per cause, followed by what happened to the quota. */
export function workspaceFailureMessage(failure: WorkspaceFailure): string {
  if (failure.cause) {
    const quota = failure.quotaCharged === false ? " — l'appel n'a pas été décompté" : failure.quotaCharged === true ? " — l'appel a été décompté du quota" : ""
    return CAUSES[failure.cause] + quota + "."
  }
  if (failure.code === "AGENT_LLM_UNCONFIGURED") return "Aucun fournisseur LLM n'est configuré sur le serveur. Le résumé factuel gratuit reste disponible."
  if (failure.code === "MODEL_BUDGET_EXCEEDED")
    return "Quota quotidien d'appels LLM atteint" + (failure.budget ? " (" + failure.budget.callsToday + " / " + failure.budget.dailyLimit + ")" : "") + ". Le résumé factuel gratuit reste disponible."
  if (failure.code === "AGENCY_NOT_FOUND") return "Agence inconnue : cette agence n'existe pas dans la source de données."
  if (failure.code === "AGENCY_FORBIDDEN") return "Accès refusé : cette agence est hors de votre périmètre."
  if (failure.status === 401) return "Session expirée : reconnectez-vous pour continuer."
  if (failure.status === 403) return failure.serverMessage ?? "Accès refusé : votre profil n'est pas autorisé à effectuer cette opération."
  return failure.serverMessage ?? failure.code ?? "Service indisponible (HTTP " + failure.status + ")."
}

/** "3 / 40 appels LLM aujourd'hui · 2 échec(s) non décompté(s)"; the failed calls only when the server counts them. */
export function budgetLine(budget: LlmBudget): string {
  return budget.callsToday + " / " + budget.dailyLimit + " appels LLM aujourd'hui" + (budget.failedCallsToday === null ? "" : " · " + budget.failedCallsToday + " échec(s) non décompté(s)")
}

// When the model cannot answer, the server still answers the turn from its engines (HTTP 200,
// `mode: "deterministic_fallback"`) and states why in `llm`. The refusal of a request by the
// model is not in this list: it stays an error.
export type ChatFallbackCause = Exclude<LlmCause, "refusal"> | "unconfigured" | "quota_exceeded"
export type ChatFallback = {
  /** null when the server names a cause this client does not know. */
  cause: ChatFallbackCause | null
  /** True when the server says a new attempt on the model can succeed as is. */
  retryable: boolean
  /** False when asking the model again cannot help: no provider configured, or the daily ceiling is reached. */
  canAskModel: boolean
}

const FALLBACK_CAUSES: Readonly<Record<ChatFallbackCause, string>> = {
  unconfigured: "aucun fournisseur LLM n'est configuré sur le serveur. Un administrateur doit en configurer un pour obtenir des réponses rédigées",
  quota_exceeded: "le plafond quotidien d'appels au modèle est atteint. Il repart de zéro demain",
  insufficient_credit: "le fournisseur LLM n'a plus de crédit. Un administrateur doit réapprovisionner le compte",
  authentication: "le fournisseur LLM refuse la clé configurée sur le serveur. Un administrateur doit la vérifier",
  timeout: "le fournisseur LLM n'a pas répondu dans le délai imparti",
  rate_limited: "le fournisseur LLM limite temporairement le nombre d'appels",
  unreachable: "le fournisseur LLM est injoignable",
  provider_error: "le fournisseur LLM a renvoyé une erreur",
  empty_response: "le fournisseur LLM a renvoyé une réponse vide",
  other: "l'appel au fournisseur LLM a échoué",
}

/** Reads the answer of a chat turn; null unless the server says the turn was answered without the model. */
export function readChatFallback(body: unknown): ChatFallback | null {
  const response = object(body)
  if (response?.mode !== "deterministic_fallback") return null
  const llm = object(response.llm)
  const cause = typeof llm?.cause === "string" && llm.cause in FALLBACK_CAUSES ? (llm.cause as ChatFallbackCause) : null
  return { cause, retryable: llm?.retryable === true, canAskModel: cause !== "unconfigured" && cause !== "quota_exceeded" }
}

/** One sentence: what the answer is, why the model did not write it, and that nothing was charged. */
export function chatFallbackNotice(fallback: ChatFallback): string {
  return "Réponse factuelle calculée sans IA générative : " + (fallback.cause ? FALLBACK_CAUSES[fallback.cause] : "le modèle conversationnel n'a pas répondu") +
    ". Aucun appel n'a été décompté."
}

/**
 * Label of the engine that wrote a stored answer. The two internal engines are not models and
 * are named as such; any other identifier is the model reported by the provider.
 */
export function chatModelLabel(model: string | null | undefined): string | null {
  if (!model) return null
  if (model === "rules-engine-v1") return "Réponse calculée · sans IA générative"
  if (model === "facts-fallback-v1") return "Réponse factuelle · sans IA générative"
  return model
}

/** The error thrown by the calls of the Agentic workspace: the message is ready to display. */
export class WorkspaceError extends Error {
  failure: WorkspaceFailure
  constructor(failure: WorkspaceFailure) {
    super(workspaceFailureMessage(failure))
    this.name = "WorkspaceError"
    this.failure = failure
  }
}
