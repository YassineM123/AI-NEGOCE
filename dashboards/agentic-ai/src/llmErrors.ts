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

/** The error thrown by the calls of the Agentic workspace: the message is ready to display. */
export class WorkspaceError extends Error {
  failure: WorkspaceFailure
  constructor(failure: WorkspaceFailure) {
    super(workspaceFailureMessage(failure))
    this.name = "WorkspaceError"
    this.failure = failure
  }
}
