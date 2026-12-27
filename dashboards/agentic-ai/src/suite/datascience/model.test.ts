import test from "node:test"
import assert from "node:assert/strict"
import {
  gainAgainstBaseline,
  historyTooShort,
  homePriorities,
  modelRegistry,
  monthLabel,
  registrySummary,
  revenueSeries,
  statusLabel,
  statusTone,
  type Ds,
} from "./model.ts"
import { DS_GROUPS } from "../navigation.ts"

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
  assert.deepEqual(registrySummary(registry), { evaluated: 5, admitted: 3, rejected: 1, insufficient: 1, certified: 0 })
})

test("priorities come only from counters present in the analysis", () => {
  const rows = homePriorities(analysis())
  assert.deepEqual(rows.map((r) => r.domain), ["Clients", "Finance", "Stocks"])
  assert.match(rows[1].finding, /^5 facture/)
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
