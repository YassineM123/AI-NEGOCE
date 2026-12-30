// What went wrong with a server call, in terms the user can act on (audit UX-02): an expired
// session, a refused access and an unavailable source are three situations with three
// different remedies. Pure module: no React, no network.

export type ApiFailureKind = "expired" | "forbidden" | "unavailable" | "invalid"

export class ApiError extends Error {
  kind: ApiFailureKind
  /** HTTP status, or 0 when the server could not be reached. */
  status: number
  /** Business code of the refusal when the server names one (AGENCY_NOT_FOUND, INVALID_PERIOD…). */
  code: string | null
  constructor(kind: ApiFailureKind, status: number, message: string, code: string | null = null) {
    super(message)
    this.name = "ApiError"
    this.kind = kind
    this.status = status
    this.code = code
  }
}

export const failureKind = (status: number): ApiFailureKind =>
  status === 401 ? "expired" : status === 403 ? "forbidden" : status === 0 || status === 408 || status === 429 || status >= 500 ? "unavailable" : "invalid"

/** `subject` names what was requested, e.g. "La source analytique". */
export function httpFailure(subject: string, status: number): ApiError {
  const kind = failureKind(status)
  const message =
    kind === "expired" ? "Session expirée : reconnectez-vous pour continuer."
    : kind === "forbidden" ? "Accès refusé : votre profil n'est pas autorisé à consulter cet élément (" + subject + ")."
    : status === 0 ? "Source indisponible : serveur injoignable (" + subject + "). Vérifiez que l'API est démarrée, puis réessayez."
    : status === 429 ? "Source indisponible : trop de requêtes envoyées au serveur (" + subject + "). Patientez une minute, puis réessayez."
    : kind === "unavailable" ? "Source indisponible (" + subject + ", HTTP " + status + "). Réessayez dans un instant."
    : "Requête refusée par le serveur (" + subject + ", HTTP " + status + ")."
  return new ApiError(kind, status, message)
}

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null)
const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
/** `error.code` of a JSON error body, null when the body carries none. */
export const errorCode = (body: unknown): string | null => text(object(object(body)?.error)?.code)

/** True when a 400 is about the period: its own code, or a validation error on `from` / `to` / "Période …". */
function periodRefused(body: unknown): boolean {
  const error = object(object(body)?.error)
  if (!error) return false
  if (error.code === "INVALID_PERIOD") return true
  if (error.code !== "INVALID_REQUEST") return false
  const details = object(error.details)
  const form = Array.isArray(details?.formErrors) ? details.formErrors : []
  const fields = object(details?.fieldErrors) ?? {}
  return /p[ée]riode/i.test(String(error.message ?? "")) || form.some((m) => /p[ée]riode/i.test(String(m))) || "from" in fields || "to" in fields
}

/**
 * A refusal the server explains in its body (audits BI-27 and AG-02): an unknown agency and an
 * invalid period get their own sentence instead of "HTTP 404" or "HTTP 400". Any other body
 * falls back to the message of its HTTP status. The server remains the only judge of both.
 */
export function describedFailure(subject: string, status: number, body: unknown): ApiError {
  const code = errorCode(body)
  if (status === 404 && code === "AGENCY_NOT_FOUND")
    return new ApiError("invalid", status, "Agence inconnue : cette agence n'existe pas dans la source de données (" + subject + "). Choisissez une agence proposée dans la liste.", code)
  if (status === 403 && code === "AGENCY_FORBIDDEN")
    return new ApiError("forbidden", status, "Accès refusé : cette agence est hors de votre périmètre (" + subject + ").", code)
  if (status === 400 && periodRefused(body))
    return new ApiError("invalid", status, "Période invalide : la date de début doit précéder la date de fin et les deux dates doivent exister (" + subject + ").", "INVALID_PERIOD")
  const failure = httpFailure(subject, status)
  failure.code = code
  return failure
}

/** Title and remedy of a failure; a named business refusal has its own title and asks to correct the filter. */
export function failurePresentation(failure: ApiError): { title: string; action: FailureAction; actionLabel: string } {
  if (failure.code === "AGENCY_NOT_FOUND") return { title: "Agence inconnue", action: "retry", actionLabel: "Réessayer" }
  if (failure.code === "INVALID_PERIOD") return { title: "Période invalide", action: "retry", actionLabel: "Réessayer" }
  return FAILURE_PRESENTATION[failure.kind]
}

/** A response that does not match the contract is never displayed as data. */
export const contractFailure = (subject: string) =>
  new ApiError("invalid", 200, "Réponse du serveur non conforme au contrat (" + subject + "). Aucune valeur n'est affichée.")

/** Anything thrown by a call, as an ApiError. An interrupted or refused connection is "unavailable". */
export function toApiError(error: unknown, subject: string): ApiError {
  if (error instanceof ApiError) return error
  if (error instanceof TypeError) return httpFailure(subject, 0)
  return new ApiError("invalid", 0, error instanceof Error ? error.message : "Erreur inattendue (" + subject + ").")
}

export type FailureAction = "reconnect" | "switch_profile" | "retry"
/** The remedy offered next to the message. */
export const FAILURE_PRESENTATION: Readonly<Record<ApiFailureKind, { title: string; action: FailureAction; actionLabel: string }>> = {
  expired: { title: "Session expirée", action: "reconnect", actionLabel: "Se reconnecter" },
  forbidden: { title: "Accès refusé", action: "switch_profile", actionLabel: "Changer de profil" },
  unavailable: { title: "Source indisponible", action: "retry", actionLabel: "Réessayer" },
  invalid: { title: "Réponse inexploitable", action: "retry", actionLabel: "Réessayer" },
}
