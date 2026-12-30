/**
 * DS-11 — seeded statistical bench for the pilot forecast admission rule.
 * Every series is generated from a fixed seed: the counts below are exact and
 * reproducible. The CI fails when the rule starts admitting noise, stops
 * admitting a real trend, or "finds" a season without two years of history.
 */
import { describe, expect, it } from "vitest"
import {
  checkSeasonality, evaluateSeries, historicalMean, lastValue, linearTrend, movingAverage, seasonalNaive,
} from "./forecast-evaluation.js"
import { DS_POLICY } from "./ds-policy.js"
import { evaluateAgenticForecast } from "./agents/predictive.js"
import { buildDecisionForecasts } from "./decision-forecasts.js"
import { forecastSkuDemand } from "./sku-demand-model.js"
import { defaultDataset, type Dataset } from "./services.js"

const SEEDS = 200
const MAX_NOISE_ADMISSION = 0.10
const SEASONAL_SHOWN_ON_NOISE = 1 // exact, seeded: 1 series out of 200

/** mulberry32 + Box–Muller: small, seeded, platform-independent. */
function generator(seed: number) {
  let a = seed >>> 0
  const uniform = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(uniform(), 1e-12))) * Math.cos(2 * Math.PI * uniform())
  return { uniform, normal }
}
type Maker = (months: number, g: ReturnType<typeof generator>) => number[]
const whiteNoise: Maker = (n, g) => Array.from({ length: n }, () => Math.max(0, 1000 + 100 * g.normal()))
const trend: Maker = (n, g) => Array.from({ length: n }, (_, t) => Math.max(0, 1000 + 60 * t + 30 * g.normal()))
const seasonal: Maker = (n, g) =>
  Array.from({ length: n }, (_, t) => Math.max(0, 1000 + 300 * Math.sin((2 * Math.PI * t) / 12) + 60 * g.normal()))
const intermittent: Maker = (n, g) => Array.from({ length: n }, () => (g.uniform() < 0.3 ? Math.round(1 + 9 * g.uniform()) : 0))

const references = [lastValue("last_value"), historicalMean(), seasonalNaive("seasonal_naive")]
const candidates = [linearTrend(), movingAverage(3, "moving_average_3"), movingAverage(6, "moving_average_6")]
const evaluate = (series: number[], maxWape: number = DS_POLICY.forecast.maxWapeRevenue) =>
  evaluateSeries(series, { references, candidates, horizons: 1, maxWape })

function run(make: Maker, months: number, maxWape?: number) {
  const tally = { admitted: 0, retained: 0, rejected: 0, insufficient: 0, seasonalEligible: 0, seasonalShown: 0, trendAdmitted: 0, covered: 0, banded: 0 }
  for (let seed = 1; seed <= SEEDS; seed++) {
    // One extra month is generated and held back to measure the coverage of the band.
    const series = make(months + 1, generator(seed * 7919 + months))
    const e = evaluate(series.slice(0, months), maxWape)
    if (e.decision === "model_admitted") tally.admitted++
    else if (e.decision === "naive_reference_retained") tally.retained++
    else if (e.decision === "rejected") tally.rejected++
    else tally.insufficient++
    if (e.decision === "model_admitted" && e.model?.name === "linear_trend") tally.trendAdmitted++
    if (e.seasonality.eligible) tally.seasonalEligible++
    if (e.displayed && /seasonal/.test(e.displayed.name)) tally.seasonalShown++
    const band = e.displayed?.horizons[0]
    if (band && band.lower !== null && band.upper !== null) {
      tally.banded++
      if (series[months] >= band.lower && series[months] <= band.upper) tally.covered++
    }
  }
  return tally
}

describe("DS-11 statistical bench — admission against naive references", () => {
  it("white noise is admitted as a model in at most 10 % of 200 seeds, at every history length", () => {
    for (const months of [14, 17, 24, 36, 60]) {
      const t = run(whiteNoise, months)
      expect(t.admitted / SEEDS, `white noise, ${months} months: ${t.admitted} admitted`).toBeLessThanOrEqual(MAX_NOISE_ADMISSION)
      // Not admitted does not mean hidden: the labelled naive reference is what is shown.
      expect(t.admitted + t.retained).toBe(SEEDS)
    }
    // Exact, seeded counts for the two reference lengths.
    expect(run(whiteNoise, 36).admitted).toBe(1)
    expect(run(whiteNoise, 17).admitted).toBe(2)
  })
  it("a model is never admitted with fewer than 8 rolling origins", () => {
    for (const make of [whiteNoise, trend, seasonal]) {
      const t = run(make, 12)
      expect(t.admitted).toBe(0)
    }
  })
  it("a noisy linear trend is admitted, and the admitted model is the linear trend", () => {
    for (const months of [17, 24, 36]) {
      const t = run(trend, months)
      expect(t.admitted / SEEDS, `trend, ${months} months: ${t.admitted} admitted`).toBeGreaterThanOrEqual(0.95)
      expect(t.trendAdmitted).toBe(t.admitted)
    }
    expect(run(trend, 36).admitted).toBe(199)
  })
  it("planted seasonality is found only with at least 24 months of history before the test window", () => {
    for (const months of [12, 14, 17, 20, 23]) {
      const t = run(seasonal, months)
      expect(t.seasonalEligible, `${months} months`).toBe(0)
      expect(t.seasonalShown, `${months} months`).toBe(0)
    }
    for (const months of [30, 36, 48]) {
      const t = run(seasonal, months)
      expect(t.seasonalEligible).toBe(SEEDS)
      expect(t.seasonalShown / SEEDS, `${months} months: ${t.seasonalShown} seasonal`).toBeGreaterThanOrEqual(0.9)
    }
    // 23 months can never satisfy the rule, whatever the signal.
    expect(checkSeasonality(seasonal(23, generator(1))).eligible).toBe(false)
    expect(checkSeasonality(seasonal(36, generator(1))).eligible).toBe(true)
  })
  it("no seasonal method is used on series without seasonality", () => {
    for (const make of [whiteNoise, trend]) {
      const t = run(make, 48)
      expect(t.seasonalEligible / SEEDS).toBeLessThanOrEqual(0.05)
      expect(t.seasonalShown).toBe(0)
    }
  })
  it("intermittent demand is never admitted and no figure is shown for it", () => {
    for (const months of [17, 36]) {
      const t = run(intermittent, months, DS_POLICY.forecast.maxWapeSkuDemand)
      expect(t.admitted).toBe(0)
      expect((t.rejected + t.insufficient) / SEEDS).toBeGreaterThanOrEqual(0.95)
    }
  })
  it("measures the coverage of the empirical band on the held-back month", () => {
    for (const make of [whiteNoise, trend]) {
      const t = run(make, 36)
      const coverage = t.covered / t.banded
      // The band is the 5–95 % range of ~12 observed errors: it is descriptive. The bench
      // pins the measured coverage so that the legend cannot promise more than this.
      expect(t.banded).toBe(SEEDS)
      expect(coverage).toBeGreaterThanOrEqual(0.7)
      expect(coverage).toBeLessThanOrEqual(0.95)
    }
  })
})

/** The same guarantees must hold through the public functions, not only the evaluator. */
function monthlyDataset(values: number[], field: "revenue" | "quantity" = "revenue"): Dataset {
  const base = defaultDataset()
  const firstMonth = Date.UTC(2023, 0, 15)
  const sales: Dataset["sales"] = values.map((value, i) => {
    const date = new Date(firstMonth)
    date.setUTCMonth(date.getUTCMonth() + i)
    return {
      id: "bench-" + i, invoiceId: "bench-" + i, date: date.toISOString().slice(0, 10), agency: "Sfax",
      customer: "Client banc", customerId: "bench-c", product: "Article banc", productId: "bench-p",
      family: "Banc", representative: "QA", status: "posted" as const, kind: "invoice" as const,
      revenue: field === "revenue" ? Math.round(value * 1000) / 1000 : 100,
      quantity: field === "quantity" ? Math.round(value) : 1, cost: 60,
    }
  })
  const asOf = new Date(firstMonth)
  asOf.setUTCMonth(asOf.getUTCMonth() + values.length)
  return {
    ...base, sales, receivables: [], inventory: [], collections: [],
    metadata: { ...base.metadata, asOf: asOf.toISOString().slice(0, 10), source: "banc statistique synthétique" },
  }
}

describe("DS-11 statistical bench — through the published forecast functions", () => {
  it("revenue pilot: white noise ≤ 10 % admitted; the reference shown is labelled as naive", () => {
    let admitted = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const f = evaluateAgenticForecast(monthlyDataset(whiteNoise(36, generator(seed * 104729))), { agencies: "*" })
      expect(f.trainingMonths).toBe(36)
      if (f.status === "backtested_pilot") admitted++
      else {
        expect(f.predictions).toEqual([])
        expect(f.referenceForecast?.method).toBe("naive_reference")
      }
    }
    expect(admitted / SEEDS).toBeLessThanOrEqual(MAX_NOISE_ADMISSION)
  })
  it("revenue pilot: a noisy trend is admitted with its gain over the naive reference", () => {
    let admitted = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const f = evaluateAgenticForecast(monthlyDataset(trend(36, generator(seed * 104729))), { agencies: "*" })
      if (f.status !== "backtested_pilot") continue
      admitted++
      expect(f.backtest.relativeGain!).toBeGreaterThanOrEqual(f.backtest.requiredRelativeGain)
      expect(f.backtest.origins).toBe(12)
      expect(f.predictions).toHaveLength(1)
    }
    expect(admitted / SEEDS).toBeGreaterThanOrEqual(0.95)
  })
  it("decision forecasts: white noise ≤ 10 % admitted, a seasonal reference stays an exception", () => {
    let admitted = 0, series = 0, seasonalShown = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const out = buildDecisionForecasts(monthlyDataset(whiteNoise(36, generator(seed * 15485863))), { agencies: "*" })
      const total = out.rows.find((r) => r.kind === "sales" && r.dimension === "total")!
      series++
      if (total.status === "backtested_pilot") admitted++
      // seasonal_12 is a naive reference, never a candidate: it cannot be an admitted model.
      expect(total.model).not.toBe("seasonal_12")
      if (total.admission.displayedMethod === "seasonal_12") seasonalShown++
      expect(out.totals.evaluated).toBe(out.totals.admitted + out.totals.naiveReferenceRetained + out.totals.rejected + out.totals.insufficientHistory)
    }
    expect(series).toBe(SEEDS)
    expect(admitted / SEEDS).toBeLessThanOrEqual(MAX_NOISE_ADMISSION)
    // The seasonality test is one-sided at 1 %: a seasonal reference on pure noise stays an exception.
    expect(seasonalShown / SEEDS).toBeLessThanOrEqual(0.02)
    expect(seasonalShown).toBe(SEASONAL_SHOWN_ON_NOISE)
  })
  it("SKU demand: white-noise quantities ≤ 10 % admitted; intermittent demand never", () => {
    let noise = 0, sparse = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const steady = forecastSkuDemand(monthlyDataset(whiteNoise(36, generator(seed * 32452843)).map((v) => v / 10), "quantity"), { agencies: "*" })
      expect(steady.totals.evaluated).toBe(1)
      noise += steady.totals.admitted
      const rare = forecastSkuDemand(monthlyDataset(intermittent(36, generator(seed * 49979687)).map((v) => v + 0), "quantity"), { agencies: "*" })
      sparse += rare.totals.admitted
    }
    expect(noise / SEEDS).toBeLessThanOrEqual(MAX_NOISE_ADMISSION)
    expect(sparse).toBe(0)
  })
})
