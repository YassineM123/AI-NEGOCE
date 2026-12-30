// Tests of the helpers shared by the suite: one number format, one label table, the default
// period, the CSV writer and the three kinds of failure. Registered from
// analytics/model.test.ts, which the `suite:test` script runs.
import test from "node:test"
import assert from "node:assert/strict"
import {
  NA, formatAmount, formatCount, formatDate, formatDays, formatPercent, formatPoints, formatRatio, formatSignedPercent, formatTnd, formatTndShort, formatUnits,
} from "./format.ts"
import {
  MARGIN_GLOSSARY, NAIVE_MODELS, agencyLabel, agencyOptions, agentLabel, coverageLabel, modelLabel, modelStatusLabel, opportunityStateLabel,
  platformStatusLabel, priorityLabel, reportStatusLabel, roleLabel,
} from "./labels.ts"
import { DEFAULT_PERIOD, NAMED_PERIODS, defaultPeriod, isIsoDate, lastClosedMonths } from "./period.ts"
import { CSV_BOM, CSV_ROW_SEPARATOR, csvCell, toCsv } from "./csv.ts"
import { ApiError, FAILURE_PRESENTATION, contractFailure, failureKind, httpFailure, toApiError } from "../apiErrors.ts"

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
