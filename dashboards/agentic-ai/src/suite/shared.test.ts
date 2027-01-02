// Tests of the helpers shared by the suite: one number format, one label table, the default
// period, the CSV writer and the three kinds of failure. Registered from
// analytics/model.test.ts, which the `suite:test` script runs.
import test from "node:test"
import assert from "node:assert/strict"
import {
  NA, formatAmount, formatCount, formatDate, formatDays, formatPercent, formatPoints, formatRatio, formatSignedPercent, formatTnd, formatTndShort, formatUnits,
} from "./format.ts"
import {
  MARGIN_GLOSSARY, NAIVE_MODELS, NAIVE_REFERENCE_CAPTION, admissionLabel, agencyLabel, agencyOptions, agentLabel, amountBasisLabel, coverageLabel, modelLabel,
  modelStatusLabel, opportunityStateLabel, platformStatusLabel, policyValidationLabel, priorityLabel, reasonLabel, reportStatusLabel, roleLabel, workflowStatusLabel,
} from "./labels.ts"
import { DEFAULT_PERIOD, NAMED_PERIODS, defaultPeriod, isIsoDate, lastClosedMonths } from "./period.ts"
import { CSV_BOM, CSV_ROW_SEPARATOR, csvCell, toCsv } from "./csv.ts"
import { ApiError, FAILURE_PRESENTATION, contractFailure, describedFailure, errorCode, failureKind, failurePresentation, httpFailure, toApiError } from "../apiErrors.ts"
import { WorkspaceError, budgetLine, chatFallbackNotice, chatModelLabel, readChatFallback, readWorkspaceFailure, workspaceFailureMessage } from "../llmErrors.ts"
import { agentAllowed, canReview, isGlobalAdmin, pageAllowed } from "./access.ts"
import { nextTabIndex, trappedFocusIndex } from "./keyboard.ts"

// French number formatting separates thousands with a narrow no-break space and writes the
// unit after a no-break space; the assertions compare on ordinary spaces.
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ")

test("amounts are written in dinars with three decimals and French separators", () => {
  assert.equal(plain(formatTnd(1234567.89)), "1 234 567,890 TND")
  assert.equal(plain(formatTnd(-0.5)), "-0,500 TND")
  assert.equal(plain(formatAmount(1463137.088)), "1 463 137,088")
  assert.equal(plain(formatTndShort(52701599.202)), "52,70 M TND")
  assert.equal(plain(formatTndShort(786512)), "786,5 k TND")
  assert.equal(plain(formatTndShort(1234.4)), "1 234 TND")
  assert.equal(plain(formatCount(6613)), "6 613")
})

test("percentages use a decimal comma; variations carry their sign and gaps between rates are points", () => {
  assert.equal(plain(formatPercent(-80)), "-80,0 %")
  assert.equal(plain(formatPercent(19.0837)), "19,1 %")
  assert.equal(plain(formatSignedPercent(12.34)), "+12,3 %")
  assert.equal(plain(formatSignedPercent(-80)), "-80,0 %")
  assert.equal(plain(formatSignedPercent(0)), "0,0 %")
  assert.equal(plain(formatRatio(0.254)), "25,4 %")
  assert.equal(plain(formatPoints(2.5)), "2,5 pts")
  assert.equal(plain(formatDays(33.5, 1)), "33,5 j")
  assert.equal(plain(formatDays(12)), "12 j")
  assert.equal(plain(formatUnits(1500)), "1 500 u")
})

test("a missing or non-finite value is N/D, never zero", () => {
  for (const format of [formatTnd, formatAmount, formatTndShort, formatCount, formatPercent, formatSignedPercent, formatRatio, formatPoints, formatDays, formatUnits])
    for (const value of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(format(value), NA)
  assert.equal(NA, "N/D")
})

test("dates are shown day first, and an unknown shape is left as it is", () => {
  assert.equal(formatDate("2026-10-20"), "20/10/2026")
  assert.equal(formatDate("octobre"), "octobre")
})

test("the margin glossary gives one name to each formula", () => {
  assert.deepEqual(MARGIN_GLOSSARY.markRate, { label: "Taux de marque", formula: "Marge brute / CA HT × 100" })
  assert.deepEqual(MARGIN_GLOSSARY.markupRate, { label: "Taux de marge", formula: "Marge brute / coût × 100" })
})

test("contract tokens have a French label, and an unknown one stays visible", () => {
  assert.equal(platformStatusLabel("available"), "Disponible")
  assert.equal(platformStatusLabel("not_configured"), "Non configurée")
  assert.equal(coverageLabel("complete"), "complète")
  assert.equal(coverageLabel("partial"), "partielle")
  assert.equal(coverageLabel("none"), "aucune")
  assert.equal(modelStatusLabel("insufficient_history"), "Historique insuffisant")
  assert.equal(modelStatusLabel(undefined), "N/D")
  assert.equal(modelLabel("last_month"), "Dernier mois")
  assert.equal(modelLabel("some_new_model"), "some new model")
  assert.equal(priorityLabel("high"), "Haute")
  assert.equal(opportunityStateLabel("dormant"), "Inactif")
  assert.equal(agentLabel("supply_chain_intelligence"), "Supply Chain Intelligence")
  assert.equal(reportStatusLabel("no_data"), "Données absentes")
  assert.equal(roleLabel("manager"), "Manager")
  assert.equal(agencyLabel("all"), "Toutes les agences autorisées")
  assert.equal(agencyLabel("Sfax"), "Sfax")
  for (const naive of ["last_observation", "last_month", "global_prevalence", "historical_mean"]) assert.ok(NAIVE_MODELS.has(naive), naive)
  assert.equal(NAIVE_MODELS.has("seasonal_12"), false)
})

test("a profile is offered its own agencies only", () => {
  assert.deepEqual(agencyOptions(["Sfax"]), ["Sfax"])
  assert.deepEqual(agencyOptions(null), [])
  assert.ok(agencyOptions("*").includes("Tunis Centre"))
  assert.deepEqual(agencyOptions(["*"]), agencyOptions("*"))
})

test("the default period is anchored on the data cut-off and never runs past it", () => {
  assert.deepEqual(lastClosedMonths("2026-10-20"), { from: "2025-10-01", to: "2026-09-30" })
  // The month of the cut-off is not closed, even on its last day.
  assert.deepEqual(lastClosedMonths("2026-10-31"), { from: "2025-10-01", to: "2026-09-30" })
  assert.deepEqual(lastClosedMonths("2026-01-15"), { from: "2025-01-01", to: "2025-12-31" })
  assert.deepEqual(lastClosedMonths("2024-03-10", 1), { from: "2024-02-01", to: "2024-02-29" })
  assert.deepEqual(defaultPeriod("2026-10-20"), { from: "2025-10-01", to: "2026-10-20" })
  assert.deepEqual(defaultPeriod("2026-01-15"), { from: "2025-01-01", to: "2026-01-15" })
  for (const invalid of ["2026-02-30", "20/10/2026", ""]) {
    assert.equal(lastClosedMonths(invalid), null, invalid)
    assert.equal(defaultPeriod(invalid), null, invalid)
  }
  assert.equal(lastClosedMonths("2026-10-20", 0), null)
  assert.ok(isIsoDate("2026-10-20"))
  assert.equal(isIsoDate("2026-13-01"), false)
  assert.equal(isIsoDate(20261020), false)
  // The default is not one of the calendar periods, which may run past the cut-off.
  assert.equal(DEFAULT_PERIOD in NAMED_PERIODS, false)
  assert.deepEqual(NAMED_PERIODS["T4 2026"], { from: "2026-10-01", to: "2026-12-31" })
})

test("a CSV has a byte order mark, one CRLF-terminated line per record and quoted cells", () => {
  const csv = toCsv([["Client", "Montant"], ['Société "Alpha"; Sfax', 1234.5], [null, undefined]])
  assert.equal(CSV_BOM, "\uFEFF")
  assert.equal(CSV_BOM.length, 1)
  assert.equal(CSV_ROW_SEPARATOR, "\r\n")
  assert.ok(csv.startsWith("\uFEFF"))
  assert.equal(csv.includes("\\"), false, "no literal backslash sequence")
  const lines = csv.slice(1).split("\r\n")
  assert.deepEqual(lines, ['"Client";"Montant"', '"Société ""Alpha""; Sfax";"1234.5"', '"N/D";"N/D"'])
})

test("a cell that a spreadsheet would run as a formula is neutralised, a number is not", () => {
  for (const dangerous of ['=1+1"x', "+33123", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd", "  =HYPERLINK(1)"]) assert.ok(csvCell(dangerous).startsWith("\"'"), dangerous)
  assert.equal(csvCell('=1+1"x'), '"\'=1+1""x"')
  assert.equal(csvCell(-1200.5), '"-1200.5"')
  assert.equal(csvCell("Client -10 %"), '"Client -10 %"')
  assert.equal(csvCell("a\\b"), '"a\\b"')
  assert.equal(toCsv([["a", "b"]], ","), "\uFEFF\"a\",\"b\"")
})

test("an expired session, a refused access and an unavailable source are three different failures", () => {
  assert.equal(failureKind(401), "expired")
  assert.equal(failureKind(403), "forbidden")
  for (const status of [0, 408, 429, 500, 502, 503, 504]) assert.equal(failureKind(status), "unavailable", String(status))
  assert.equal(failureKind(400), "invalid")
  const expired = httpFailure("source analytique commune", 401)
  const forbidden = httpFailure("source analytique commune", 403)
  const unavailable = httpFailure("source analytique commune", 503)
  assert.ok(expired instanceof ApiError)
  assert.deepEqual([expired.kind, forbidden.kind, unavailable.kind], ["expired", "forbidden", "unavailable"])
  assert.match(expired.message, /^Session expirée : reconnectez-vous/)
  assert.match(forbidden.message, /^Accès refusé/)
  assert.match(unavailable.message, /^Source indisponible/)
  assert.equal(new Set([expired.message, forbidden.message, unavailable.message]).size, 3)
  // Each failure comes with its own remedy.
  assert.equal(FAILURE_PRESENTATION.expired.actionLabel, "Se reconnecter")
  assert.equal(FAILURE_PRESENTATION.forbidden.actionLabel, "Changer de profil")
  assert.equal(FAILURE_PRESENTATION.unavailable.actionLabel, "Réessayer")
  assert.deepEqual([FAILURE_PRESENTATION.expired.action, FAILURE_PRESENTATION.forbidden.action, FAILURE_PRESENTATION.unavailable.action], ["reconnect", "switch_profile", "retry"])
})

test("an unreachable server is an unavailable source, and a malformed response is never shown as data", () => {
  const network = toApiError(new TypeError("Failed to fetch"), "contexte de la plateforme")
  assert.equal(network.kind, "unavailable")
  assert.equal(network.status, 0)
  assert.match(network.message, /serveur injoignable/)
  assert.equal(httpFailure("x", 429).kind, "unavailable")
  assert.match(httpFailure("x", 429).message, /trop de requêtes/)
  const same = httpFailure("x", 403)
  assert.equal(toApiError(same, "y"), same)
  assert.equal(contractFailure("date d'arrêté").kind, "invalid")
  assert.match(contractFailure("date d'arrêté").message, /non conforme au contrat/)
  assert.equal(toApiError(new Error("Réponse de mission invalide"), "z").message, "Réponse de mission invalide")
})

test("server codes of the admission rule, of absences and of amounts at stake have one French wording", () => {
  assert.equal(admissionLabel("model_admitted"), "Modèle admis")
  assert.equal(admissionLabel("naive_reference_retained"), "Référence naïve retenue")
  assert.equal(admissionLabel("rejected"), "Rejeté")
  assert.equal(admissionLabel("insufficient_history"), "Historique insuffisant")
  assert.equal(NAIVE_REFERENCE_CAPTION, "Référence naïve — pas un modèle validé")
  assert.equal(policyValidationLabel("parametres_non_valides_par_le_metier"), "Paramètres non validés par le métier")
  assert.equal(reasonLabel("line_gross_amount_not_in_dataset"), "le montant brut avant remise des lignes n'est pas dans le jeu de données")
  assert.equal(reasonLabel("position_as_of_date_outside_period"), "position à la date d'arrêté, hors de la période affichée")
  assert.equal(reasonLabel("no_sales_in_reference_period"), "aucune vente sur la période de référence")
  // A code the table does not know stays visible instead of being replaced by a guess.
  assert.equal(reasonLabel("some_new_reason"), "some new reason")
  assert.equal(amountBasisLabel("overdue_receivable_balance"), "solde échu des créances citées")
  assert.equal(amountBasisLabel("gap_to_erp_threshold_at_unit_cost"), "écart au seuil ERP valorisé au coût unitaire")
  assert.equal(amountBasisLabel("not_measured"), "aucune mesure disponible")
  assert.deepEqual(["pending", "approved", "rejected"].map(workflowStatusLabel), ["En attente", "Approuvée", "Refusée"])
  // The modelled name the server now publishes for the revenue candidate.
  assert.equal(modelLabel("linear_trend"), "Tendance linéaire")
})

test("an unknown agency and an invalid period have their own message; any other refusal keeps the one of its status", () => {
  const unknown = describedFailure("source analytique commune", 404, { error: { code: "AGENCY_NOT_FOUND", message: "Agence inconnue dans la source de données" } })
  assert.deepEqual([unknown.kind, unknown.status, unknown.code], ["invalid", 404, "AGENCY_NOT_FOUND"])
  assert.match(unknown.message, /^Agence inconnue : cette agence n'existe pas dans la source de données/)
  assert.equal(failurePresentation(unknown).title, "Agence inconnue")
  // The body the server sends for from > to, as observed.
  const period = describedFailure("rapport", 400, { error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: { formErrors: ["Période invalide"], fieldErrors: {} } } })
  assert.deepEqual([period.kind, period.status, period.code], ["invalid", 400, "INVALID_PERIOD"])
  assert.match(period.message, /^Période invalide : la date de début doit précéder la date de fin/)
  assert.equal(failurePresentation(period).title, "Période invalide")
  assert.equal(describedFailure("rapport", 400, { error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: { formErrors: [], fieldErrors: { from: ["Date invalide"] } } } }).code, "INVALID_PERIOD")
  // A 400 about something else is not renamed.
  const other = describedFailure("rapport", 400, { error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: { formErrors: [], fieldErrors: { agency: ["Requis"] } } } })
  assert.deepEqual([other.code, other.message], ["INVALID_REQUEST", "Requête refusée par le serveur (rapport, HTTP 400)."])
  assert.equal(failurePresentation(other).title, "Réponse inexploitable")
  // A 404 without the agency code, and an agency code on another status, keep the generic wording.
  assert.equal(describedFailure("rapport", 404, null).message, "Requête refusée par le serveur (rapport, HTTP 404).")
  assert.equal(describedFailure("rapport", 500, { error: { code: "AGENCY_NOT_FOUND" } }).kind, "unavailable")
  const scope = describedFailure("rapport", 403, { error: { code: "AGENCY_FORBIDDEN" } })
  assert.deepEqual([scope.kind, scope.code], ["forbidden", "AGENCY_FORBIDDEN"])
  assert.match(scope.message, /hors de votre périmètre/)
  assert.equal(failurePresentation(scope).actionLabel, "Changer de profil")
  assert.equal(describedFailure("rapport", 401, { error: { code: "UNAUTHENTICATED" } }).kind, "expired")
  assert.equal(errorCode({ error: { code: "X" } }), "X")
  for (const body of [null, "texte", [], {}, { error: "x" }, { error: { code: 4 } }]) assert.equal(errorCode(body), null)
})

test("each cause of a failed LLM call has its own sentence, and a retry is offered only when the server says so", () => {
  const body = (cause: string, retryable: boolean) => ({ error: { code: "AGENT_LLM_UNAVAILABLE", cause, message: "x", retryable, quotaCharged: false, budget: { callsToday: 3, dailyLimit: 40, failedCallsToday: 2 } } })
  const expected: Record<string, string> = {
    timeout: "Le fournisseur LLM n'a pas répondu dans le délai imparti — l'appel n'a pas été décompté.",
    rate_limited: "Le fournisseur LLM limite temporairement le nombre d'appels — l'appel n'a pas été décompté.",
    insufficient_credit: "Le fournisseur LLM n'a plus de crédit — l'appel n'a pas été décompté.",
    refusal: "Le fournisseur LLM a refusé de répondre à cette demande — l'appel n'a pas été décompté.",
    authentication: "Le fournisseur LLM refuse la clé configurée sur le serveur — l'appel n'a pas été décompté.",
    unreachable: "Le fournisseur LLM est injoignable — l'appel n'a pas été décompté.",
    provider_error: "Le fournisseur LLM a renvoyé une erreur — l'appel n'a pas été décompté.",
    empty_response: "Le fournisseur LLM a renvoyé une réponse vide — l'appel n'a pas été décompté.",
    other: "L'appel au fournisseur LLM a échoué — l'appel n'a pas été décompté.",
  }
  for (const [cause, sentence] of Object.entries(expected)) assert.equal(workspaceFailureMessage(readWorkspaceFailure(502, body(cause, false))), sentence, cause)
  assert.equal(new Set(Object.values(expected)).size, 9)
  // `retryable` is read, never deduced from the cause or from the status.
  assert.equal(readWorkspaceFailure(504, body("timeout", true)).retryable, true)
  assert.equal(readWorkspaceFailure(504, body("timeout", false)).retryable, false)
  assert.equal(readWorkspaceFailure(503, { error: { code: "AGENT_LLM_UNAVAILABLE", cause: "unreachable", retryable: "yes" } }).retryable, false)
  const credit = readWorkspaceFailure(503, body("insufficient_credit", false))
  assert.deepEqual(credit, { status: 503, code: "AGENT_LLM_UNAVAILABLE", cause: "insufficient_credit", retryable: false, quotaCharged: false, budget: { callsToday: 3, dailyLimit: 40, failedCallsToday: 2 }, serverMessage: "x" })
  assert.equal(budgetLine(credit.budget!), "3 / 40 appels LLM aujourd'hui · 2 échec(s) non décompté(s)")
  assert.equal(budgetLine({ callsToday: 0, dailyLimit: 40, failedCallsToday: null }), "0 / 40 appels LLM aujourd'hui")
  // Nothing is said about the quota when the server says nothing, and a charged call is stated as charged.
  assert.equal(workspaceFailureMessage(readWorkspaceFailure(502, { error: { cause: "provider_error" } })), "Le fournisseur LLM a renvoyé une erreur.")
  assert.equal(workspaceFailureMessage(readWorkspaceFailure(422, { error: { cause: "refusal", quotaCharged: true } })), "Le fournisseur LLM a refusé de répondre à cette demande — l'appel a été décompté du quota.")
  // An unknown cause is not reworded: the server message is shown.
  const unknown = readWorkspaceFailure(502, { error: { code: "AGENT_LLM_UNAVAILABLE", cause: "solar_flare", message: "Fournisseur indisponible" } })
  assert.equal(unknown.cause, null)
  assert.equal(workspaceFailureMessage(unknown), "Fournisseur indisponible")
  assert.equal(readWorkspaceFailure(502, { error: { budget: { callsToday: 1 } } }).budget, null)
})

test("a turn answered without the model says so, says why, and offers the model again only when that can help", () => {
  const turn = (cause: unknown, retryable: unknown = false) => ({ message: { id: "m1" }, mode: "deterministic_fallback", modelCalls: 0, llm: { answered: false, cause, retryable, quotaCharged: false } })
  // Only the mode stated by the server makes a turn a factual answer.
  for (const body of [null, "texte", [], {}, { mode: "llm_grounded" }, { mode: "deterministic" }, { llm: { cause: "timeout" } }]) assert.equal(readChatFallback(body), null)
  const causes = ["unconfigured", "quota_exceeded", "insufficient_credit", "authentication", "timeout", "rate_limited", "unreachable", "provider_error", "empty_response", "other"]
  const notices = causes.map((cause) => chatFallbackNotice(readChatFallback(turn(cause))!))
  assert.equal(new Set(notices).size, causes.length)
  for (const notice of notices) assert.match(notice, /^Réponse factuelle calculée sans IA générative : .+\. Aucun appel n'a été décompté\.$/)
  assert.equal(chatFallbackNotice(readChatFallback(turn("insufficient_credit"))!),
    "Réponse factuelle calculée sans IA générative : le fournisseur LLM n'a plus de crédit. Un administrateur doit réapprovisionner le compte. Aucun appel n'a été décompté.")
  // Asking the model again is pointless without a provider or past the daily ceiling; elsewhere it is offered.
  assert.deepEqual(causes.filter((cause) => !readChatFallback(turn(cause))!.canAskModel), ["unconfigured", "quota_exceeded"])
  // `retryable` is read, never deduced; a refusal is an error, never a factual answer cause.
  assert.equal(readChatFallback(turn("timeout", true))!.retryable, true)
  assert.equal(readChatFallback(turn("timeout", "yes"))!.retryable, false)
  for (const cause of ["refusal", "solar_flare", 7, undefined]) {
    const unknown = readChatFallback(turn(cause))!
    assert.equal(unknown.cause, null)
    assert.equal(chatFallbackNotice(unknown), "Réponse factuelle calculée sans IA générative : le modèle conversationnel n'a pas répondu. Aucun appel n'a été décompté.")
  }
  assert.equal(readChatFallback({ mode: "deterministic_fallback" })!.cause, null)
})

test("an answer computed by an engine is never labelled with a model name", () => {
  assert.equal(chatModelLabel("rules-engine-v1"), "Réponse calculée · sans IA générative")
  assert.equal(chatModelLabel("facts-fallback-v1"), "Réponse factuelle · sans IA générative")
  assert.equal(chatModelLabel("claude-opus-5-6"), "claude-opus-5-6")
  for (const absent of [null, undefined, ""]) assert.equal(chatModelLabel(absent), null)
})

test("the other refusals of the workspace are worded from their code or status", () => {
  assert.match(workspaceFailureMessage(readWorkspaceFailure(503, { error: { code: "AGENT_LLM_UNCONFIGURED" } })), /^Aucun fournisseur LLM n'est configuré/)
  assert.equal(
    workspaceFailureMessage(readWorkspaceFailure(429, { error: { code: "MODEL_BUDGET_EXCEEDED", budget: { callsToday: 40, dailyLimit: 40 } } })),
    "Quota quotidien d'appels LLM atteint (40 / 40). Le résumé factuel gratuit reste disponible.",
  )
  assert.match(workspaceFailureMessage(readWorkspaceFailure(404, { error: { code: "AGENCY_NOT_FOUND" } })), /^Agence inconnue/)
  assert.match(workspaceFailureMessage(readWorkspaceFailure(403, { error: { code: "AGENCY_FORBIDDEN" } })), /hors de votre périmètre/)
  assert.match(workspaceFailureMessage(readWorkspaceFailure(401, null)), /^Session expirée/)
  assert.match(workspaceFailureMessage(readWorkspaceFailure(403, null)), /^Accès refusé/)
  assert.equal(workspaceFailureMessage(readWorkspaceFailure(409, { error: { code: "VERSION_CONFLICT", message: "Version obsolète" } })), "Version obsolète")
  assert.equal(workspaceFailureMessage(readWorkspaceFailure(409, { error: { code: "VERSION_CONFLICT" } })), "VERSION_CONFLICT")
  assert.equal(workspaceFailureMessage(readWorkspaceFailure(500, "<html>")), "Service indisponible (HTTP 500).")
  const thrown = new WorkspaceError(readWorkspaceFailure(504, { error: { cause: "timeout", retryable: true, quotaCharged: false } }))
  assert.ok(thrown instanceof Error)
  assert.equal(thrown.message, "Le fournisseur LLM n'a pas répondu dans le délai imparti — l'appel n'a pas été décompté.")
  assert.equal(thrown.failure.retryable, true)
})

test("a profile is offered only the pages and the specialists its role can use", () => {
  const admin = { role: "admin", agencies: "*" as const, permissions: ["analytics.bi.read", "analytics.ds.read", "agentic.read"] }
  const localAdmin = { ...admin, agencies: ["Sfax"] }
  const manager = { role: "manager", agencies: ["Sfax"], permissions: ["analytics.bi.read", "analytics.ds.read", "agentic.read"] }
  const accountant = { role: "accountant", agencies: ["Sfax"], permissions: ["analytics.bi.read", "analytics.ds.read"] }
  const commercial = { role: "commercial", agencies: ["Sfax"], permissions: ["analytics.bi.read", "agentic.read"] }
  const allowed = (ctx: Parameters<typeof pageAllowed>[1]) => ["overview", "missions", "actions", "director", "decisions", "reports", "audit", "administration"].filter((page) => pageAllowed(page, ctx))
  assert.deepEqual(allowed(admin), ["overview", "missions", "actions", "director", "decisions", "reports", "audit", "administration"])
  assert.deepEqual(allowed(localAdmin), ["overview", "missions", "actions", "director", "decisions", "reports"])
  assert.deepEqual(allowed(manager), ["overview", "missions", "actions", "director", "decisions", "reports"])
  assert.deepEqual(allowed(accountant), ["overview", "missions", "reports"])
  assert.deepEqual(allowed(commercial), ["overview", "missions", "reports"])
  assert.deepEqual(allowed({ role: "commercial", agencies: ["Sfax"], permissions: ["agentic.read"] }), ["overview", "missions"])
  // Without a context (disconnected demo, rights still loading) nothing is hidden.
  assert.equal(allowed(null).length, 8)
  // An unknown role only gets what is open to every signed-in profile.
  assert.deepEqual(allowed({ role: "intern", agencies: "*", permissions: [] }), ["overview", "missions"])
  const agents = (ctx: Parameters<typeof agentAllowed>[1]) => (["revenue", "finance", "supply", "strategy", "director"] as const).filter((agent) => agentAllowed(agent, ctx))
  assert.deepEqual(agents(admin), ["revenue", "finance", "supply", "strategy", "director"])
  assert.deepEqual(agents(manager), ["revenue", "finance", "supply", "strategy", "director"])
  assert.deepEqual(agents(commercial), ["revenue"])
  assert.deepEqual(agents(accountant), ["finance"])
  assert.deepEqual(agents({ role: "commercial", agencies: ["Sfax"], permissions: [] }), [])
  assert.equal(agents(null).length, 5)
  assert.deepEqual([admin, localAdmin, manager, accountant, commercial, null].map(canReview), [true, true, true, false, false, false])
  assert.deepEqual([admin, localAdmin, manager, null].map(isGlobalAdmin), [true, false, false, false])
  assert.equal(isGlobalAdmin({ role: "admin", agencies: ["*"], permissions: [] }), true)
})

test("arrow keys move between tabs and wrap around; Tab stays inside an open dialog", () => {
  assert.equal(nextTabIndex("ArrowRight", 0, 3), 1)
  assert.equal(nextTabIndex("ArrowRight", 2, 3), 0)
  assert.equal(nextTabIndex("ArrowLeft", 0, 3), 2)
  assert.equal(nextTabIndex("ArrowLeft", 2, 3), 1)
  assert.equal(nextTabIndex("ArrowDown", 1, 3), 2)
  assert.equal(nextTabIndex("ArrowUp", 1, 3), 0)
  assert.equal(nextTabIndex("Home", 2, 3), 0)
  assert.equal(nextTabIndex("End", 0, 3), 2)
  for (const key of ["Enter", " ", "Tab", "a", "Escape"]) assert.equal(nextTabIndex(key, 1, 3), null, key)
  assert.equal(nextTabIndex("ArrowRight", 0, 0), null)
  assert.equal(nextTabIndex("ArrowRight", 3, 3), null)
  assert.equal(nextTabIndex("ArrowRight", -1, 3), null)
  // Forward from the last element, or from the dialog itself, goes to the first.
  assert.equal(trappedFocusIndex(2, 3, false), 0)
  assert.equal(trappedFocusIndex(-1, 3, false), 0)
  assert.equal(trappedFocusIndex(1, 3, false), null)
  // Backwards from the first element, or from the dialog itself, goes to the last.
  assert.equal(trappedFocusIndex(0, 3, true), 2)
  assert.equal(trappedFocusIndex(-1, 3, true), 2)
  assert.equal(trappedFocusIndex(1, 3, true), null)
  assert.equal(trappedFocusIndex(0, 0, false), null)
  assert.equal(trappedFocusIndex(0, 1, false), 0)
  assert.equal(trappedFocusIndex(0, 1, true), 0)
})
