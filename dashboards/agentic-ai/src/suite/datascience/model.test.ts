import test from "node:test"
import assert from "node:assert/strict"
import {
  FORECAST_BAND_LEGEND,
  admissionView,
  comparisonSentence,
  gainAgainstBaseline,
  historyTooShort,
  homePriorities,
  modelAdmitted,
  modelName,
  modelRegistry,
  monthLabel,
  probabilityLabel,
  registryBreakdown,
  registrySummary,
  registryTotals,
  revenueSeries,
  statusLabel,
  statusTone,
  stockStatusRows,
  stockStatusTone,
  windowSentence,
  type Ds,
} from "./model.ts"
import { NAIVE_REFERENCE_CAPTION, admissionLabel, policyValidationLabel } from "../labels.ts"
import { DS_GROUPS, DS_MENU_GROUPS, DS_VIEWS_WITHOUT_SOURCE, dsMenuGroupFor } from "../navigation.ts"

const month = (m: string, revenue: number, closed = true) => ({ month: m, revenue, documents: 1, customers: 1, closed })
function analysis(overrides: Record<string, unknown> = {}): Ds {
  return {
    version: "ds-scoped-v1",
    mode: "governed_read_only",
    source: "test",
    asOf: "2026-10-20",
    referenceDate: "2026-10-20",
    portfolio: { status: "observed", customers: 12, inactive90: 3, watch30to89: 4, recent0to29: 5, scoring: "observed_recency_not_churn_probability", top: [] },
    trend: { months: [month("2026-08", 100), month("2026-09", 120), month("2026-10", 40, false)], changePercent: 20, classification: "growing", method: "consecutive_closed_months_only" },
    forecast: {
      status: "backtested_pilot",
      modelVersion: "ridge-trend-v1.0.0",
      trainedThrough: "2026-09",
      trainingMonths: 21,
      backtest: { holdoutMonths: 4, wape: 0.05, bias: -0.01, thresholdWape: 0.35 },
      predictions: [{ month: "2026-10", revenueTnd: 125, lowerTnd: 110, upperTnd: 140 }],
      verifiedProduction: false,
      warnings: [],
    },
    skuDemand: {
      status: "pilot_not_certified",
      eligibleForAutonomousActions: false,
      quantityCoverage: { salesRows: 10, withQuantity: 10 },
      evaluated: 2,
      backtested: 1,
      results: [
        { status: "backtested_pilot", agency: "Sfax", productId: "P1", product: "Article 1", modelVersion: "sku-v1", model: "seasonal_12", trainedThrough: "2026-09", historyMonths: 21, backtest: { holdoutMonths: 4, wape: 0.3, baselineWape: 0.6, bias: 0 }, forecast: { month: "2026-10", quantity: 7 }, reason: "" },
      ],
      warnings: [],
    },
    inventory: { status: "observed_current_snapshot", periodApplicable: true, positions: 10, positionsWithThreshold: 10, belowReorder: 1234, topBelow: [] },
    cash: {
      status: "observed_receivables",
      asOf: "2026-10-20",
      basis: "outstanding_for_invoices_issued_in_selected_period",
      outstandingTnd: 1000,
      overdueTnd: 600,
      buckets: [
        { key: "not_due", label: "Non échues", amountTnd: 400, documents: 9 },
        { key: "late_1_30", label: "1–30 jours", amountTnd: 350, documents: 2 },
        { key: "late_91_plus", label: "Plus de 90 jours", amountTnd: 250, documents: 3 },
      ],
    },
    scenarios: { status: "hypotheses", basisRevenueTnd: 260, options: [], method: "arithmetic_sensitivity_not_forecast" },
    warnings: [],
    ...overrides,
  } as unknown as Ds
}

test("every Data Science view of the navigation is a distinct identifier", () => {
  const ids = DS_GROUPS.flatMap((g) => g.views.map((v) => v.id))
  assert.equal(ids.length, 16)
  assert.equal(new Set(ids).size, 16)
})

test("the menu leaves out the views that have no data source", () => {
  const offered = DS_MENU_GROUPS.flatMap((g) => g.views.map((v) => v.id))
  assert.deepEqual([...DS_VIEWS_WITHOUT_SOURCE], ["production", "impact"])
  assert.equal(offered.length, 14)
  for (const hidden of DS_VIEWS_WITHOUT_SOURCE) assert.equal(offered.includes(hidden), false, hidden)
  assert.deepEqual(DS_MENU_GROUPS.map((g) => g.id), DS_GROUPS.map((g) => g.id))
  for (const group of DS_MENU_GROUPS) assert.ok(group.views.length > 0, group.id + " keeps at least one entry")
  assert.equal(dsMenuGroupFor("optim").id, "operations")
})

test("the band around the forecast is described as empirical error quantiles, as the server computes it", () => {
  assert.equal(FORECAST_BAND_LEGEND, "quantiles empiriques des erreurs du test (descriptive, non calibrée)")
})

test("no English token of the contract reaches the screen", () => {
  const labels: Record<string, string> = {
    insufficient_history: "Historique insuffisant",
    available: "Disponible",
    unavailable: "Indisponible",
    not_available: "Non disponible",
    not_configured: "Non configuré",
    complete: "Complète",
    partial: "Partielle",
    none: "Aucune",
    all: "Toutes les agences autorisées",
    observed_receivables: "Créances observées",
    observed_current_snapshot: "Observé à l'arrêté",
  }
  for (const [token, label] of Object.entries(labels)) assert.equal(statusLabel(token), label, token)
})

test("month and status labels are readable and never guessed", () => {
  assert.equal(monthLabel("2026-10"), "oct. 26")
  assert.equal(monthLabel("2026-13"), "2026-13")
  assert.equal(monthLabel("octobre"), "octobre")
  assert.equal(statusLabel("backtested_pilot"), "Pilote admissible")
  assert.equal(statusLabel("unknown_state"), "unknown state")
  assert.equal(statusLabel(null), "N/D")
  assert.equal(statusTone("rejected_backtest"), "bad")
  assert.equal(statusTone("anything else"), "neutral")
})

test("the forecast keeps the open month but is dropped for a month already closed", () => {
  const open = revenueSeries(analysis())
  assert.deepEqual(open.observed.map((p) => [p.month, p.closed]), [["2026-08", true], ["2026-09", true], ["2026-10", false]])
  assert.deepEqual(open.forecast, [{ month: "2026-10", value: 125, lower: 110, upper: 140 }])
  const closed = revenueSeries(analysis({ trend: { months: [month("2026-09", 120), month("2026-10", 130)], changePercent: null, classification: "stable", method: "consecutive_closed_months_only" } }))
  assert.deepEqual(closed.forecast, [])
})

test("no forecast figure is exposed when the pilot is not admitted", () => {
  for (const status of ["rejected_backtest", "insufficient_history"]) {
    const base = analysis()
    const series = revenueSeries(analysis({ forecast: { ...base.forecast, status } }))
    assert.deepEqual(series.forecast, [], status)
  }
})

test("gain against the naive baseline is an error reduction, null when not measurable", () => {
  assert.equal(gainAgainstBaseline(0.3, 0.6), 50)
  assert.equal(gainAgainstBaseline(0.6, 0.6), 0)
  assert.equal(gainAgainstBaseline(0.9, 0.6), -50)
  assert.equal(gainAgainstBaseline(null, 0.6), null)
  assert.equal(gainAgainstBaseline(0.3, null), null)
  assert.equal(gainAgainstBaseline(0.3, 0), null)
})

test("the registry lists each evaluated model once and never certifies one", () => {
  const ds = analysis({
    decisionForecasts: {
      version: "ds-decision-forecast-v1",
      verifiedProduction: false,
      evaluated: 3,
      admitted: 1,
      note: "",
      rows: [
        { kind: "sales", dimension: "total", label: "Toutes agences autorisées", agency: null, trainingMonths: 21, observedMonths: 21, holdoutMonths: 4, model: "mean_6", wape: 0.1, baselineWape: 0.2, bias: 0, status: "backtested_pilot", reason: "", predictions: [] },
        { kind: "collections", dimension: "agency", label: "Sfax", agency: "Sfax", trainingMonths: 21, observedMonths: 21, holdoutMonths: 4, model: "last_month", wape: 0.5, baselineWape: 0.5, bias: 0, status: "rejected_backtest", reason: "", predictions: [] },
        { kind: "sales", dimension: "family", label: "Bureaux", agency: "Sfax", trainingMonths: 3, observedMonths: 3, holdoutMonths: 0, model: null, wape: null, baselineWape: null, bias: null, status: "insufficient_history", reason: "", predictions: [] },
      ],
    },
  })
  const registry = modelRegistry(ds)
  assert.equal(registry.length, 5)
  assert.equal(new Set(registry.map((r) => r.id)).size, 5)
  assert.deepEqual(registry.map((r) => r.scope), ["Périmètre sélectionné", "Périmètre sélectionné", "Sfax", "Bureaux · Sfax", "Article 1 · Sfax"])
  assert.equal(registry.find((r) => r.id.startsWith("sku:"))?.gainPercent, 50)
  assert.equal(registry.find((r) => r.scope === "Bureaux · Sfax")?.gainPercent, null)
  assert.deepEqual(registrySummary(registry), { evaluated: 5, admitted: 3, referenceRetained: 0, rejected: 1, insufficient: 1, naive: 0, certified: 0 })
  // Without an admission block the name of the revenue candidate is unknown: none is assumed (audit DS-01).
  assert.equal(registry[0].model, null)
  assert.equal(registry[0].decision, null)
  assert.equal(registry[0].referenceName, null)
})

test("the headline counts are the totals of the server, not the number of lines it returned", () => {
  const forecasts = { version: "v1", verifiedProduction: false, evaluated: 72, admitted: 52, note: "", rows: [] }
  const advanced = {
    inactivity: { status: "rejected_backtest", model: null, selectedScore: null, baselineScore: 0.2, holdoutSamples: 10, version: "v1" },
    collections: { status: "backtested_pilot", model: "mean_3", selectedScore: 0.2, baselineScore: 0.3, holdoutSamples: 4, version: "v1" },
    suppliers: { eligibleGroups: 5, backtested: 4, results: [] },
  }
  const base = analysis()
  const ds = analysis({ skuDemand: { ...base.skuDemand, evaluated: 6533, backtested: 10 }, decisionForecasts: forecasts, advancedModels: advanced })
  // 1 revenue trend + 72 forecasts + 6 533 article × agency pairs + non-repurchase + payments + 5 supplier groups.
  // Admitted: trend 1 + 52 + 10 + non-repurchase 0 (rejected) + payments 1 + suppliers 4.
  assert.deepEqual(registryTotals(ds), { evaluated: 6613, admitted: 68, sku: { evaluated: 6533, admitted: 10 }, listed: 4 })
  // Without the optional blocks only the revenue trend and the article pairs are counted.
  assert.deepEqual(registryTotals(base), { evaluated: 3, admitted: 2, sku: { evaluated: 2, admitted: 1 }, listed: 2 })
  const rejected = analysis({ forecast: { ...base.forecast, status: "rejected_backtest" } })
  assert.equal(registryTotals(rejected).admitted, 1)
})

test("an admitted line that only retains the naive reference is named as such", () => {
  const ds = analysis({
    decisionForecasts: {
      version: "v1", verifiedProduction: false, evaluated: 2, admitted: 2, note: "",
      rows: [
        { kind: "sales", dimension: "agency", label: "Sfax", agency: "Sfax", trainingMonths: 21, observedMonths: 21, holdoutMonths: 4, model: "last_month", wape: 0.2, baselineWape: 0.2, bias: 0, status: "backtested_pilot", reason: "", predictions: [] },
        { kind: "sales", dimension: "agency", label: "Sousse", agency: "Sousse", trainingMonths: 21, observedMonths: 21, holdoutMonths: 4, model: "last_month", wape: 0.6, baselineWape: 0.6, bias: 0, status: "rejected_backtest", reason: "", predictions: [] },
      ],
    },
  })
  const registry = modelRegistry(ds)
  const sfax = registry.find((r) => r.scope === "Sfax")!
  assert.equal(sfax.naive, true)
  assert.equal(modelName(sfax.model, sfax.naive), "Dernier mois (référence naïve)")
  // A rejected line is not "admitted with the naive reference", and a real model is not naive.
  assert.equal(registry.find((r) => r.scope === "Sousse")!.naive, false)
  assert.equal(registry.find((r) => r.id.startsWith("sku:"))!.naive, false)
  assert.equal(registrySummary(registry).naive, 1)
  assert.equal(modelName("seasonal_12"), "Même mois de l'année précédente")
  assert.equal(modelName(null), null)
})

test("priorities come only from counters present in the analysis", () => {
  const rows = homePriorities(analysis())
  assert.deepEqual(rows.map((r) => r.domain), ["Clients", "Finance", "Stocks"])
  assert.match(rows[1].finding, /^5 facture/)
  // The server restricts these receivables to the invoices issued in the period: the wording says so.
  assert.match(rows[1].finding, /émise\(s\) sur la période/)
  assert.match(rows[2].finding, /^1\s234 position/)
  assert.equal(rows[0].view, "churn")
  const quiet = homePriorities(
    analysis({
      portfolio: { status: "observed", customers: 1, inactive90: 0, watch30to89: 0, recent0to29: 1, scoring: "observed_recency_not_churn_probability", top: [] },
      inventory: { status: "not_available", periodApplicable: false, positions: 0, positionsWithThreshold: 0, belowReorder: 99, topBelow: [] },
      cash: { status: "not_available", asOf: "2026-10-20", basis: "outstanding_for_invoices_issued_in_selected_period", outstandingTnd: 0, overdueTnd: 0, buckets: [{ key: "late_1_30", label: "x", amountTnd: 1, documents: 4 }] },
    }),
  )
  assert.deepEqual(quiet, [], "unavailable stock and receivables must not raise a priority")
})

test("a short window is flagged so the models' abstention is explained", () => {
  const base = analysis()
  assert.equal(historyTooShort(base), false)
  assert.equal(historyTooShort(analysis({ forecast: { ...base.forecast, status: "insufficient_history" } })), true)
})

// ---- Admission rule published by the server (audits DS-01, DS-03) ----
const admission = (overrides: Record<string, unknown> = {}) => ({
  decision: "naive_reference_retained",
  policyVersion: "ds-policy-test.1",
  origins: 12,
  selectionOrigins: 6,
  testOrigins: 6,
  referenceName: "historical_mean",
  referenceWape: 0.016,
  modelName: "linear_trend",
  modelWape: 0.023,
  relativeGain: -0.484,
  requiredRelativeGain: 0.1,
  seasonalEligible: false,
  seasonalityReason: "",
  displayedMethod: "historical_mean",
  displayedRole: "naive_reference",
  reason: "Référence naïve retenue.",
  ...overrides,
})

test("the status chip and every measure of a forecast are those of the admission block", () => {
  const view = admissionView(admission() as never, "rejected_backtest")
  assert.deepEqual(
    [view.documented, view.decision, view.label, view.tone, view.referenceName, view.referenceWape, view.modelName, view.modelWape, view.relativeGain, view.requiredRelativeGain, view.origins, view.selectionOrigins, view.testOrigins, view.policyVersion],
    [true, "naive_reference_retained", "Référence naïve retenue", "warn", "historical_mean", 0.016, "linear_trend", 0.023, -0.484, 0.1, 12, 6, 6, "ds-policy-test.1"],
  )
  const labels: Record<string, [string, string]> = {
    model_admitted: ["Modèle admis", "good"],
    naive_reference_retained: ["Référence naïve retenue", "warn"],
    rejected: ["Rejeté", "bad"],
    insufficient_history: ["Historique insuffisant", "neutral"],
  }
  for (const [decision, [label, tone]] of Object.entries(labels)) {
    const v = admissionView(admission({ decision }) as never, "rejected_backtest")
    assert.deepEqual([v.label, v.tone], [label, tone], decision)
    assert.equal(admissionLabel(decision), label)
  }
  assert.equal(NAIVE_REFERENCE_CAPTION, "Référence naïve — pas un modèle validé")
  assert.equal(policyValidationLabel("parametres_non_valides_par_le_metier"), "Paramètres non validés par le métier")
})

test("without an admission block nothing is claimed: legacy status, no measure, no comparison", () => {
  const view = admissionView(undefined, "backtested_pilot")
  assert.deepEqual([view.documented, view.decision, view.label, view.referenceName, view.relativeGain, view.origins], [false, null, "Pilote admissible", null, null, null])
  assert.equal(comparisonSentence(view), "Le serveur ne publie pas de comparaison à une référence naïve pour cette série.")
})

test("the comparison sentence is written from the admission fields", () => {
  const sentence = comparisonSentence(admissionView(admission() as never, "rejected_backtest"))
  assert.equal(
    sentence,
    "Comparé à la référence naïve « Moyenne historique » sur 12 origine(s) glissante(s) (6 de sélection, 6 de test) : erreur de la référence 1,6 %, erreur du candidat 2,3 %. Gain mesuré en test : -48,4 % pour 10,0 % exigés.",
  )
  const other = comparisonSentence(admissionView(admission({ referenceName: "last_observation", origins: 8, selectionOrigins: 5, testOrigins: 3, referenceWape: 0.4, modelWape: 0.2, relativeGain: 0.5, requiredRelativeGain: 0.25 }) as never, "backtested_pilot"))
  assert.match(other, /« Dernière observation » sur 8 origine\(s\) glissante\(s\) \(5 de sélection, 3 de test\)/)
  assert.match(other, /référence 40,0 %, erreur du candidat 20,0 %\. Gain mesuré en test : 50,0 % pour 25,0 % exigés\./)
  const short = comparisonSentence(admissionView(admission({ decision: "insufficient_history", referenceName: null, reason: "moins de 12 mois clos" }) as never, "insufficient_history"))
  assert.equal(short, "Aucune comparaison à une référence naïve : moins de 12 mois clos")
  // No word that would present a pilot as approved.
  for (const text of [sentence, other, short]) assert.doesNotMatch(text, /fiable|production|validé/)
})

test("a model figure is exposed only when the server admitted a model", () => {
  assert.equal(modelAdmitted(admission({ decision: "model_admitted" }) as never, "backtested_pilot"), true)
  for (const decision of ["naive_reference_retained", "rejected", "insufficient_history"]) assert.equal(modelAdmitted(admission({ decision }) as never, "backtested_pilot"), false, decision)
  assert.equal(modelAdmitted(undefined, "backtested_pilot"), true)
  assert.equal(modelAdmitted(undefined, "rejected_backtest"), false)
  // The naive reference is never plotted as a forecast, even if predictions were present in the payload.
  const base = analysis()
  const retained = revenueSeries(analysis({ forecast: { ...base.forecast, admission: admission() } }))
  assert.deepEqual(retained.forecast, [])
  const admitted = revenueSeries(analysis({ forecast: { ...base.forecast, admission: admission({ decision: "model_admitted" }) } }))
  assert.deepEqual(admitted.forecast, [{ month: "2026-10", value: 125, lower: 110, upper: 140 }])
})

test("the registry reads the candidate, the reference and the gain from the server", () => {
  const base = analysis()
  const row = (overrides: Record<string, unknown>) => ({ kind: "sales", dimension: "agency", label: "Sfax", agency: "Sfax", trainingMonths: 21, observedMonths: 21, holdoutMonths: 6, model: "mean_6", wape: 0.213, baselineWape: 0.238, bias: 0, status: "rejected_backtest", reason: "", predictions: [], ...overrides })
  const ds = analysis({
    forecast: { ...base.forecast, status: "rejected_backtest", modelName: "linear_trend", predictions: [], backtest: { ...base.forecast.backtest, wape: 0.023 }, admission: admission() },
    decisionForecasts: {
      version: "v1", verifiedProduction: false, evaluated: 3, admitted: 1, note: "",
      totals: { evaluated: 72, admitted: 1, naiveReferenceRetained: 46, rejected: 22, insufficientHistory: 3, returned: 3 },
      rows: [
        // The quotient of the two errors would give 10,5 %: the published gain (10,8 %) is the one shown.
        row({ admission: admission({ modelName: "mean_6", modelWape: 0.213, referenceWape: 0.238, relativeGain: 0.108 }) }),
        row({ label: "Sousse", agency: "Sousse", status: "backtested_pilot", admission: admission({ decision: "model_admitted", modelName: "mean_6", relativeGain: 0.31, requiredRelativeGain: 0.2, origins: 9 }) }),
        row({ label: "Nabeul", agency: "Nabeul", admission: admission({ decision: "rejected", relativeGain: -0.143 }) }),
      ],
    },
    skuDemand: { ...base.skuDemand, evaluated: 6533, backtested: 0, results: [], totals: { evaluated: 6533, admitted: 0, naiveReferenceRetained: 6, rejected: 120, insufficientHistory: 6407, returned: 10 } },
  })
  const registry = modelRegistry(ds)
  const revenue = registry[0]
  assert.deepEqual([revenue.model, revenue.decision, revenue.referenceName, revenue.baseline, revenue.gainPercent, revenue.requiredGainPercent, revenue.origins], ["linear_trend", "naive_reference_retained", "historical_mean", 0.016, -48.4, 10, 12])
  const sfax = registry.find((r) => r.scope === "Sfax")!
  assert.equal(sfax.gainPercent, 10.8)
  const sousse = registry.find((r) => r.scope === "Sousse")!
  assert.deepEqual([sousse.decision, sousse.gainPercent, sousse.requiredGainPercent, sousse.origins], ["model_admitted", 31, 20, 9])
  assert.deepEqual(registrySummary(registry), { evaluated: 4, admitted: 1, referenceRetained: 2, rejected: 1, insufficient: 0, naive: 0, certified: 0 })
  // Headline totals: 1 revenue series (not admitted) + 72 + 6 533; admitted 0 + 1 + 0.
  assert.deepEqual(registryTotals(ds), { evaluated: 6606, admitted: 1, sku: { evaluated: 6533, admitted: 0 }, listed: 4 })
  assert.deepEqual(registryBreakdown(ds), [
    { id: "forecasts", label: "Ventes et encaissements par agence et par famille", evaluated: 72, admitted: 1, naiveReferenceRetained: 46, rejected: 22, insufficientHistory: 3, returned: 3 },
    { id: "sku", label: "Demande par article et par agence", evaluated: 6533, admitted: 0, naiveReferenceRetained: 6, rejected: 120, insufficientHistory: 6407, returned: 10 },
  ])
  // A payload without totals yields no breakdown rather than a reconstructed one.
  assert.deepEqual(registryBreakdown(base), [])
})

test("the fixed window is described from the server fields, or not at all", () => {
  assert.equal(
    windowSentence({ from: "2025-10-21", to: "2026-10-20", days: 365, anchoredOn: "dataset_as_of", independentOfDisplayPeriod: true }),
    "Fenêtre fixe de 365 jours arrêtée au 20/10/2026, indépendante de la période affichée",
  )
  assert.equal(windowSentence({ from: "2026-07-01", to: "2026-09-30", days: 92, anchoredOn: "dataset_as_of", independentOfDisplayPeriod: false }), "Fenêtre fixe de 92 jours arrêtée au 30/09/2026")
  assert.equal(windowSentence(undefined), null)
})

test("stock statuses keep the server counters, in a fixed order, and significance values are not rounded to zero", () => {
  assert.deepEqual(stockStatusRows({ monitor: 74, surplus: 436, never_sold: 1300, dormant: 4671, below_threshold: 1469 }), [
    { key: "below_threshold", label: "Écart au seuil ERP", value: 1469 },
    { key: "dormant", label: "Dormant", value: 4671 },
    { key: "never_sold", label: "Jamais vendu", value: 1300 },
    { key: "surplus", label: "Surplus", value: 436 },
    { key: "monitor", label: "À surveiller", value: 74 },
  ])
  assert.deepEqual(stockStatusRows(undefined), [])
  assert.equal(stockStatusTone("dormant"), "warn")
  assert.equal(stockStatusTone("unknown"), "neutral")
  assert.equal(probabilityLabel(0.0312), "0,0312")
  assert.equal(probabilityLabel(0.00000042), "< 0,0001")
  assert.equal(probabilityLabel(0), "0,0000")
  assert.equal(probabilityLabel(null), "N/D")
})
