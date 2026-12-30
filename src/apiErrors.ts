// Turns an API refusal into a sentence the user can act on. Pure module (no React, no
// network): the server's code decides the message, never a guess about what happened.

const BI_MODULE_LABELS: Record<string, string> = {
  all: "tous les modules",
  cockpit: "cockpit",
  sales: "ventes",
  profitability: "rentabilité",
  purchases: "achats",
  inventory: "stocks",
  finance: "finance",
}

export const SELF_APPROVAL_MESSAGE =
  "Validation par une seconde personne requise — le déposant ne peut pas approuver son propre document"

const SECOND_APPROVER_REASONS: Record<string, string> = {
  no_saved_rules:
    "Vérification impossible : aucune règle n'est encore enregistrée. Une première personne doit les enregistrer, puis une seconde les vérifier.",
  same_user:
    "Vérification refusée : vous êtes la dernière personne à avoir enregistré ces règles. Une seconde personne habilitée doit les vérifier.",
  content_changed:
    "Vérification refusée : les règles envoyées diffèrent de celles enregistrées. Enregistrez d'abord la modification, puis faites-la vérifier, sans changement, par une seconde personne.",
}

const fieldErrors = (details: unknown): Record<string, unknown> => {
  const fields = (details as { fieldErrors?: unknown } | undefined)?.fieldErrors
  return fields && typeof fields === "object" ? (fields as Record<string, unknown>) : {}
}

export function readableApiError(
  status: number,
  code: string | undefined,
  serverMessage: string | undefined,
  details?: Record<string, unknown>,
): string {
  // A 429 from a proxy may carry no JSON envelope: the status alone is enough.
  if (code === "RATE_LIMITED" || status === 429)
    return "Trop de requêtes envoyées en peu de temps : patientez une minute, puis réessayez."
  switch (code) {
    case "AGENCY_NOT_FOUND":
      return "Agence inconnue dans la source de données : choisissez une agence de la liste."
    case "AGENCY_FORBIDDEN":
      return serverMessage === "Document hors périmètre"
        ? "Accès refusé : ce document appartient à une agence hors de votre périmètre."
        : "Accès refusé : cette agence ne fait pas partie de votre périmètre."
    case "AGENCY_REQUIRED":
      return "Choisissez l'agence du document avant de l'importer."
    case "INVALID_PERIOD":
      return "Période invalide : la date de début doit précéder la date de fin."
    case "SELF_APPROVAL_FORBIDDEN":
      return `${SELF_APPROVAL_MESSAGE}.`
    case "SECOND_APPROVER_REQUIRED":
      return (
        SECOND_APPROVER_REASONS[String(details?.reason)] ??
        "Vérification refusée : les règles doivent être enregistrées par une personne, puis vérifiées sans modification par une seconde."
      )
    case "REVISION_CONFLICT":
      return "Les règles ont été modifiées par une autre personne entre-temps : rechargez-les avant de réessayer."
    case "FORBIDDEN": {
      const modules = Array.isArray(details?.modules) ? (details.modules as unknown[]).map(String) : []
      if (modules.length)
        return `Export refusé : votre rôle ne donne pas accès aux données ${modules.map((name) => BI_MODULE_LABELS[name] ?? name).join(", ")}.`
      return "Accès refusé : votre rôle ne permet pas cette action."
    }
    case "INVALID_REQUEST": {
      const fields = fieldErrors(details)
      if (serverMessage === "Période inversée" || "from" in fields || "to" in fields || "period" in fields)
        return "Période invalide : vérifiez les dates de début et de fin (format AAAA-MM-JJ, début avant la fin)."
      if ("agency" in fields) return "Agence invalide : choisissez une agence de la liste."
      if (Array.isArray(details?.modules)) return "Export non disponible : module ou format d'export inconnu."
      return serverMessage || "Requête invalide."
    }
  }
  if (status === 403) return serverMessage || "Accès refusé : votre rôle ne permet pas cette action."
  return serverMessage || `Erreur API ${status}`
}

// The session does not list permissions, so the BI 360 tabs mirror server/permissions.ts:
// the commercial role has no access to profitability, purchases and finance. The server stays
// the authority (403); this only avoids offering a tab that can only be refused.
const BI_TABS_REFUSED_BY_ROLE: Record<string, string[]> = {
  commercial: ["profitability", "purchases", "finance"],
}
export const biTabAllowed = (role: string | undefined, tab: string) => !(BI_TABS_REFUSED_BY_ROLE[role ?? ""] ?? []).includes(tab)

/** Modules the export route accepts; the other BI 360 tabs have no export. */
export const BI_EXPORT_MODULES = ["cockpit", "sales", "profitability", "purchases", "inventory", "finance"]
