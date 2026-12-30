import type { AgencyScope } from "../auth.js"
import { ErpDatabase, shiftMonth } from "../erp-db.js"
import { round1, round3, safePct, salesLineSum } from "./semantic.js"
import type { BiUniversalFilters, ForecastingResponse } from "./types.js"

/** Months of history read. */
export const FORECAST_HISTORY_MONTHS = 24
/** Complete months averaged by the naive projection. */
export const NAIVE_WINDOW_MONTHS = 3
/** Complete months withheld to measure the out-of-sample error. */
export const HOLDOUT_MONTHS = 3
/** Months projected; equal to the hold-out length so the measured error covers the same horizon. */
export const FORECAST_HORIZON_MONTHS = 3

const PRICE_STEPS_PCT = [-10, -5, 5, 10]
const COST_STEPS_PCT = [-5, 5, 10, 15]

const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length

function isLastDayOfMonth(date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.getUTCDate() === 1
}

/**
 * Naive projection of a monthly series: the mean of its last `window` values, repeated.
 * `null` when the series is shorter than the window. No trend, no seasonality, no interval:
 * the history available here cannot support any of them.
 */
export function naiveProjection(completeMonths: number[], window = NAIVE_WINDOW_MONTHS): number | null {
  if (completeMonths.length < window) return null
  return mean(completeMonths.slice(-window))
}

/**
 * Out-of-sample error of the naive projection. The last `holdout` complete months are removed,
 * the projection is rebuilt from what precedes them, and compared to what really happened.
 * `null` when the history cannot spare a hold-out on top of the averaging window.
 */
export function holdoutError(
  completeMonths: number[],
  window = NAIVE_WINDOW_MONTHS,
  holdout = HOLDOUT_MONTHS,
): { mape: number | null; rmse: number } | null {
  if (completeMonths.length < window + holdout) return null
  const training = completeMonths.slice(0, -holdout)
  const actuals = completeMonths.slice(-holdout)
  const projected = naiveProjection(training, window)!
  const relativeErrors = actuals.filter((a) => a > 0).map((a) => Math.abs(a - projected) / a)
  return {
    // A month without sales has no percentage error; with none measurable the MAPE does not exist.
    mape: relativeErrors.length > 0 ? mean(relativeErrors) * 100 : null,
    rmse: Math.sqrt(mean(actuals.map((a) => (a - projected) ** 2))),
  }
}

export function computeForecasting(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): ForecastingResponse {
  const asOf = db.asOf()
  const inScope = db.scopeFilter(scope)
  const asOfMonth = asOf.slice(0, 7)

  // 1. Monthly net sales over the look-back window.
  const startMonth = shiftMonth(asOf, -(FORECAST_HISTORY_MONTHS - 1)).slice(0, 7) + "-01"
  const historyRows = db.all<{
    month: string
    revenue: number
    costedRevenue: number
    cost: number
    missingCostLines: number
  }>(
    `SELECT substr(s.invoice_date, 1, 7) month,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost,
            ${salesLineSum("missingCostLines")} missingCostLines
       FROM sales_invoices s
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
      WHERE s.status = 'posted' AND s.invoice_date BETWEEN ? AND ? AND ${inScope("s.agency_id")}
      GROUP BY month ORDER BY month ASC`,
    startMonth,
    asOf,
  )

  // Continuous series from the first month with sales to the cut-off month: a month without
  // invoice inside that span is a real zero, and must weigh on the mean.
  const byMonth = new Map(historyRows.map((r) => [r.month, r]))
  const series: { month: string; revenue: number; costedRevenue: number; cost: number; missingCostLines: number }[] = []
  if (historyRows.length > 0) {
    for (let month = historyRows[0].month; month <= asOfMonth; month = shiftMonth(`${month}-01`, 1).slice(0, 7)) {
      series.push(byMonth.get(month) ?? { month, revenue: 0, costedRevenue: 0, cost: 0, missingCostLines: 0 })
    }
  }

  // The cut-off month is partial unless the cut-off is its last day: it is shown, never averaged.
  const cutoffMonthComplete = isLastDayOfMonth(asOf)
  const completeSeries = cutoffMonthComplete ? series : series.filter((p) => p.month < asOfMonth)
  const partialMonth = !cutoffMonthComplete && series.some((p) => p.month === asOfMonth) ? asOfMonth : null
  const completeRevenues = completeSeries.map((p) => p.revenue)

  // 2. Naive projection and its out-of-sample error.
  const projected = naiveProjection(completeRevenues)
  const monthlyValue = projected === null ? null : round3(projected)
  const error = holdoutError(completeRevenues)
  const holdoutPoints = error ? completeSeries.slice(-HOLDOUT_MONTHS) : []

  const salesForecast: ForecastingResponse["salesForecast"] = series.map((p) => ({
    month: p.month,
    historicalActual: round3(p.revenue),
    isPartialMonth: p.month === partialMonth,
    forecastValue: null,
  }))
  if (monthlyValue !== null) {
    for (let step = 1; step <= FORECAST_HORIZON_MONTHS; step++) {
      salesForecast.push({
        month: shiftMonth(`${asOfMonth}-01`, step).slice(0, 7),
        historicalActual: null,
        isPartialMonth: false,
        forecastValue: monthlyValue,
      })
    }
  }

  // 3. Arithmetic what-if on the last 12 months of the series. Without sales there is no
  // baseline, and no stand-in amount is used.
  const baselineSeries = series.slice(-12)
  let baseline: ForecastingResponse["simulations"]["baseline"] = null
  let priceSensitivity: ForecastingResponse["simulations"]["priceSensitivity"] = []
  let costInflationSensitivity: ForecastingResponse["simulations"]["costInflationSensitivity"] = []
  if (baselineSeries.length > 0) {
    const revenue = baselineSeries.reduce((s, r) => s + r.revenue, 0)
    const costedRevenue = baselineSeries.reduce((s, r) => s + r.costedRevenue, 0)
    const cost = baselineSeries.reduce((s, r) => s + r.cost, 0)
    // Margin on the lines whose cost is known only (DAT-05).
    const baseMargin = costedRevenue - cost
    baseline = {
      from: baselineSeries[0].month,
      to: baselineSeries[baselineSeries.length - 1].month,
      revenue: round3(revenue),
      costedRevenue: round3(costedRevenue),
      cost: round3(cost),
      grossMargin: round3(baseMargin),
      missingCostLines: baselineSeries.reduce((s, r) => s + r.missingCostLines, 0),
    }
    // Price change at unchanged volumes and unchanged cost of goods.
    priceSensitivity = PRICE_STEPS_PCT.map((pct) => {
      const simGrossMargin = costedRevenue * (1 + pct / 100) - cost
      return {
        priceAdjustmentPct: pct,
        simulatedRevenue: round3(revenue * (1 + pct / 100)),
        simulatedGrossMargin: round3(simGrossMargin),
        deltaMarginDt: round3(simGrossMargin - baseMargin),
      }
    })
    // Purchase cost change at unchanged volumes and unchanged selling prices.
    costInflationSensitivity = COST_STEPS_PCT.map((pct) => {
      const simGrossMargin = costedRevenue - cost * (1 + pct / 100)
      return {
        costAdjustmentPct: pct,
        simulatedGrossMargin: round3(simGrossMargin),
        deltaMarginDt: round3(simGrossMargin - baseMargin),
        markupRatePct: safePct(simGrossMargin, costedRevenue),
      }
    })
  }

  return {
    asOf,
    historicalMonthsRange: series.length > 0 ? { from: series[0].month, to: series[series.length - 1].month } : null,
    forecastHorizonMonths: FORECAST_HORIZON_MONTHS,
    projection: {
      method: "naive_mean_last_complete_months",
      methodLabel: `Projection naïve — moyenne des ${NAIVE_WINDOW_MONTHS} derniers mois complets (non validée)`,
      windowMonths: NAIVE_WINDOW_MONTHS,
      completeMonthsCount: completeSeries.length,
      partialMonthExcluded: partialMonth,
      monthlyValue,
      reason: monthlyValue === null ? "insufficient_history" : null,
    },
    accuracyMetrics: {
      method: `Erreur hors échantillon : les ${HOLDOUT_MONTHS} derniers mois complets sont retirés, la projection est recalculée sans eux puis comparée au réalisé`,
      sample: "out_of_sample_holdout",
      holdoutMonths: HOLDOUT_MONTHS,
      mape: error ? round1(error.mape) : null,
      rmse: error ? round3(error.rmse) : null,
      backtestWindow: error ? `${holdoutPoints[0].month} au ${holdoutPoints[holdoutPoints.length - 1].month}` : null,
      reason: error ? null : monthlyValue === null ? "insufficient_history" : "insufficient_history_for_holdout",
    },
    salesForecast,
    simulations: {
      baseline,
      reason: baseline === null ? "no_sales_history" : null,
      priceSensitivity,
      costInflationSensitivity,
    },
  }
}
