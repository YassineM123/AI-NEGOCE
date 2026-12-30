// What went wrong with a server call, in terms the user can act on (audit UX-02): an expired
// session, a refused access and an unavailable source are three situations with three
// different remedies. Pure module: no React, no network.

export type ApiFailureKind = "expired" | "forbidden" | "unavailable" | "invalid"

export class ApiError extends Error {
  kind: ApiFailureKind
  /** HTTP status, or 0 when the server could not be reached. */
  status: number
  constructor(kind: ApiFailureKind, status: number, message: string) {
    super(message)
    this.name = "ApiError"
    this.kind = kind
    this.status = status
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
