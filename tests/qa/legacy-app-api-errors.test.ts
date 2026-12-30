// The 8443 application turns each API refusal into a French sentence the user can act on
// (src/apiErrors.ts). The codes and details are the ones server/app.ts really sends.
import { describe, expect, it } from "vitest"
import { BI_EXPORT_MODULES, biTabAllowed, readableApiError, SELF_APPROVAL_MESSAGE } from "../../src/apiErrors.js"
import { BI_MODULE_PERMISSION, hasPermission } from "../../server/permissions.js"

describe("legacy app: readable API errors", () => {
  it("explains a rate limit, with or without the JSON envelope", () => {
    expect(readableApiError(429, "RATE_LIMITED", "Trop de requêtes : réessayez dans une minute")).toMatch(/Trop de requêtes.*patientez une minute/)
    expect(readableApiError(429, undefined, undefined)).toMatch(/Trop de requêtes/)
  })

  it("explains an unknown or out-of-scope agency and an invalid period", () => {
    expect(readableApiError(404, "AGENCY_NOT_FOUND", "Agence inconnue dans la source de données")).toMatch(/Agence inconnue.*choisissez une agence de la liste/)
    expect(readableApiError(403, "AGENCY_FORBIDDEN", "Agence hors périmètre")).toMatch(/ne fait pas partie de votre périmètre/)
    expect(readableApiError(403, "AGENCY_FORBIDDEN", undefined)).toMatch(/périmètre/)
    expect(readableApiError(400, "INVALID_REQUEST", "Filtres invalides", { fieldErrors: { from: ["Date invalide"] }, formErrors: [] })).toMatch(/^Période invalide/)
    expect(readableApiError(400, "INVALID_REQUEST", "Période inversée")).toMatch(/^Période invalide/)
    expect(readableApiError(400, "INVALID_PERIOD", undefined)).toMatch(/^Période invalide/)
    expect(readableApiError(400, "INVALID_REQUEST", "Filtres invalides", { fieldErrors: { agency: ["Requis"] } })).toMatch(/^Agence invalide/)
  })

  it("explains a refused export and names the modules the role cannot read", () => {
    expect(readableApiError(403, "FORBIDDEN", "Export non autorisé pour ce module", { modules: ["profitability", "finance"] })).toBe(
      "Export refusé : votre rôle ne donne pas accès aux données rentabilité, finance.",
    )
    expect(readableApiError(403, "FORBIDDEN", "Action non autorisée")).toMatch(/^Accès refusé/)
    expect(readableApiError(400, "INVALID_REQUEST", "Module ou format d’export inconnu", { modules: ["all"], formats: ["csv", "json"] })).toMatch(/^Export non disponible/)
  })

  it("explains the four-eyes refusals", () => {
    expect(readableApiError(403, "SELF_APPROVAL_FORBIDDEN", "…")).toBe(`${SELF_APPROVAL_MESSAGE}.`)
    expect(SELF_APPROVAL_MESSAGE).toBe("Validation par une seconde personne requise — le déposant ne peut pas approuver son propre document")
    const reasons = ["no_saved_rules", "same_user", "content_changed"].map((reason) => readableApiError(403, "SECOND_APPROVER_REQUIRED", "…", { reason }))
    expect(new Set(reasons).size).toBe(3)
    expect(reasons[0]).toMatch(/aucune règle n'est encore enregistrée/)
    expect(reasons[1]).toMatch(/dernière personne à avoir enregistré/)
    expect(reasons[2]).toMatch(/diffèrent de celles enregistrées/)
    expect(readableApiError(403, "SECOND_APPROVER_REQUIRED", "…", { reason: "autre" })).toMatch(/seconde/)
    expect(readableApiError(409, "REVISION_CONFLICT", "Les règles ont été modifiées entre-temps")).toMatch(/modifiées par une autre personne.*rechargez/)
  })

  it("keeps the server message for a code it does not know", () => {
    expect(readableApiError(409, "INVALID_STATE", "Document déjà traité")).toBe("Document déjà traité")
    expect(readableApiError(500, undefined, undefined)).toBe("Erreur API 500")
  })
})

describe("legacy app: BI 360 tabs follow the server permissions", () => {
  it("hides exactly the tabs each role cannot read", () => {
    for (const role of ["admin", "manager", "accountant", "commercial"] as const)
      for (const [tab, permission] of Object.entries(BI_MODULE_PERMISSION))
        expect(biTabAllowed(role, tab), `${role} / ${tab}`).toBe(hasPermission(role, permission))
  })

  it("offers the export for the modules of the export route only", () => {
    expect([...BI_EXPORT_MODULES].sort()).toEqual(Object.keys(BI_MODULE_PERMISSION).sort())
    for (const tab of ["diagnostics", "alerts", "forecasting"]) expect(BI_EXPORT_MODULES).not.toContain(tab)
  })
})
