/**
 * DS-01 / DS-02 — one rolling-origin evaluator shared by every monthly pilot
 * forecast (revenue, collections, SKU demand).
 *
 * A candidate is admitted only when it beats the best NAIVE REFERENCE by a
 * documented relative margin, on origins it was not selected on. Otherwise the
 * naive reference is the forecast, and it is labelled as such. Nothing here is
 * a certified model; every threshold comes from `DS_POLICY.forecast`.
 *
 * Runtime imports use the `.ts` extension: this file is also loaded by
 * `node --experimental-strip-types` (npm run ds:decision:test).
 */
import { DS_POLICY } from "./ds-policy.ts"

export type ForecastMethod = {
  name: string
  role: "naive_reference" | "candidate"
  seasonal: boolean
  /** Human label, in French, shown next to the figure. */
  label: string
  predict: (history: readonly number[], horizon: number) => number
}

const mean = (values: readonly number[]) => values.reduce((s, v) => s + v, 0) / values.length

export const lastValue = (name: string): ForecastMethod => ({
  name, role: "naive_reference", seasonal: false, label: "Référence naïve : dernière valeur observée",
  predict: (h) => h[h.length - 1],
})
export const historicalMean = (name = "historical_mean"): ForecastMethod => ({
  name, role: "naive_reference", seasonal: false, label: "Référence naïve : moyenne de l'historique",
  predict: (h) => mean(h),
})
export const seasonalNaive = (name: string): ForecastMethod => ({
  name, role: "naive_reference", seasonal: true, label: "Référence naïve saisonnière : même mois de l'année précédente",
  predict: (h, horizon) => h[h.length - 12 + ((horizon - 1) % 12)],
})
export const movingAverage = (window: number, name: string): ForecastMethod => ({
  name, role: "candidate", seasonal: false, label: `Moyenne mobile ${window} mois`,
  predict: (h) => mean(h.slice(-window)),
})
/**
 * Ordinary least-squares straight line through the whole history, extrapolated.
 * It is NOT a ridge regression: the only guard is a cap on the monthly slope.
 */
export const linearTrend = (name = "linear_trend", slopeCap = DS_POLICY.forecast.trendSlopeCapShareOfMean): ForecastMethod => ({
  name, role: "candidate", seasonal: false, label: "Tendance linéaire (moindres carrés ordinaires)",
  predict: (h, horizon) => {
    const n = h.length, level = mean(h), centre = (n - 1) / 2
    let numerator = 0, denominator = 0
    for (let i = 0; i < n; i++) { numerator += (i - centre) * (h[i] - level); denominator += (i - centre) ** 2 }
    const slope = denominator > 0 ? numerator / denominator : 0
    const bound = Math.abs(level) * slopeCap
    const capped = Math.max(-bound, Math.min(bound, slope))
    return level + capped * (centre + horizon)
  },
})

export type SeasonalityCheck = {
  /** True only when a seasonal method may be used on this series. */
  eligible: boolean
  months: number
  requiredMonths: number
  /** Pearson correlation between detrended y[t] and y[t-12]; null when not computable. */
  lag12Correlation: number | null
  reason: string
}

/**
 * Seasonal methods need two full years AND measurable year-over-year
 * repetition. The series is detrended first: a plain trend is not a season.
 * One-sided Fisher z test at `policy.seasonalityZ`.
 */
export function checkSeasonality(series: readonly number[], policy = DS_POLICY.forecast): SeasonalityCheck {
  const months = series.length, requiredMonths = policy.seasonalMinMonths
  const none = (reason: string, lag12Correlation: number | null = null): SeasonalityCheck =>
    ({ eligible: false, months, requiredMonths, lag12Correlation, reason })
  if (months < requiredMonths) return none(`Historique de ${months} mois : ${requiredMonths} mois requis pour toute méthode saisonnière.`)
  const level = mean(series), centre = (months - 1) / 2
  let numerator = 0, denominator = 0
  for (let i = 0; i < months; i++) { numerator += (i - centre) * (series[i] - level); denominator += (i - centre) ** 2 }
  const slope = denominator > 0 ? numerator / denominator : 0
  const residual = series.map((v, i) => v - level - slope * (i - centre))
  const pairs = months - 12
  const a = residual.slice(12), b = residual.slice(0, pairs)
  const ma = mean(a), mb = mean(b)
  let cov = 0, va = 0, vb = 0
  for (let i = 0; i < pairs; i++) { cov += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2 }
  if (pairs < 4 || va <= 0 || vb <= 0) return none("Variabilité insuffisante pour tester une saisonnalité.")
  const r = Math.max(-0.999999, Math.min(0.999999, cov / Math.sqrt(va * vb)))
  const z = Math.atanh(r) * Math.sqrt(pairs - 3)
  const rounded = Math.round(r * 1000) / 1000
  return z >= policy.seasonalityZ
    ? { eligible: true, months, requiredMonths, lag12Correlation: rounded, reason: "Répétition annuelle mesurée sur l'historique antérieur à la fenêtre de test." }
    : none("Aucune répétition annuelle significative après retrait de la tendance.", rounded)
}

export type MethodScore = {
  name: string
  role: ForecastMethod["role"]
  seasonal: boolean
  selectionWape: number | null
  testWape: number | null
  testBias: number | null
}
export type HorizonForecast = {
  horizon: number
  value: number
  /** null when fewer than `bandMinErrors` errors were observed at this horizon. */
  lower: number | null
  upper: number | null
  errorsObserved: number
  bandReason: string | null
}
export type AdmissionDecision = "model_admitted" | "naive_reference_retained" | "rejected" | "insufficient_history"
export type SeriesEvaluation = {
  decision: AdmissionDecision
  policyVersion: string
  historyMonths: number
  origins: number
  selectionOrigins: number
  testOrigins: number
  /** Best naive reference on the test window, with its error on that window. */
  reference: { name: string; label: string; wape: number; bias: number } | null
  /** Candidate selected on the selection window, with its error on the test window. */
  model: { name: string; label: string; wape: number; bias: number; selectionWape: number } | null
  /** 1 − model WAPE / reference WAPE on the test window; null when not computable. */
  relativeGain: number | null
  requiredRelativeGain: number
  seasonality: SeasonalityCheck
  methods: MethodScore[]
  /** What may be shown: the admitted model, else the naive reference, else nothing. */
  displayed: { name: string; role: ForecastMethod["role"]; label: string; horizons: HorizonForecast[] } | null
  reason: string
}

const quantile = (sorted: readonly number[], q: number) => {
  const position = (sorted.length - 1) * q, low = Math.floor(position), high = Math.ceil(position)
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low)
}

/**
 * Rolling-origin, one-step-ahead evaluation of a monthly non-negative series.
 * Origins: the last `min(maxOrigins, n − minTrainMonths)` months. With at least
 * `minOriginsForAdmission` origins they are split into an earlier SELECTION
 * window (candidate choice) and a later TEST window (admission); a candidate
 * never gets admitted on the points it was chosen on.
 */
export function evaluateSeries(series: readonly number[], options: {
  references: ForecastMethod[]
  candidates: ForecastMethod[]
  horizons: number
  maxWape: number
  policy?: typeof DS_POLICY.forecast
}): SeriesEvaluation {
  const policy = options.policy ?? DS_POLICY.forecast
  const n = series.length
  const origins = Math.max(0, Math.min(policy.maxOrigins, n - policy.minTrainMonths))
  const canAdmit = origins >= policy.minOriginsForAdmission
  const testOrigins = canAdmit ? Math.floor(origins / 2) : origins
  const selectionOrigins = origins - testOrigins
  const firstOrigin = n - origins, firstTest = n - testOrigins
  // Seasonality is tested on what precedes the test window only.
  const seasonality = checkSeasonality(series.slice(0, firstTest), policy)
  const base = {
    policyVersion: DS_POLICY.version, historyMonths: n, origins, selectionOrigins, testOrigins,
    requiredRelativeGain: policy.minRelativeGain, seasonality,
  }
  const empty = (decision: AdmissionDecision, reason: string): SeriesEvaluation => ({
    ...base, decision, reference: null, model: null, relativeGain: null, methods: [], displayed: null, reason,
  })
  if (origins < policy.minOriginsForReference || series.some((v) => !Number.isFinite(v)))
    return empty("insufficient_history",
      `Historique insuffisant : ${policy.minTrainMonths + policy.minOriginsForReference} mois clos consécutifs requis (${n} disponibles).`)

  const usable = (m: ForecastMethod) => !m.seasonal || seasonality.eligible
  const references = options.references.filter(usable)
  const candidates = canAdmit ? options.candidates.filter(usable) : []
  const window = (m: ForecastMethod, from: number, to: number) => {
    let absolute = 0, signed = 0, actual = 0
    for (let t = from; t < to; t++) {
      const error = m.predict(series.slice(0, t), 1) - series[t]
      absolute += Math.abs(error); signed += error; actual += Math.abs(series[t])
    }
    return actual > 0 && Number.isFinite(absolute) ? { wape: absolute / actual, bias: signed / actual } : null
  }
  const score = (m: ForecastMethod) => ({
    method: m,
    selection: selectionOrigins > 0 ? window(m, firstOrigin, firstTest) : null,
    test: window(m, firstTest, n),
  })
  const scoredReferences = references.map(score), scoredCandidates = candidates.map(score)
  const methods: MethodScore[] = [...scoredReferences, ...scoredCandidates].map((s) => ({
    name: s.method.name, role: s.method.role, seasonal: s.method.seasonal,
    selectionWape: s.selection?.wape ?? null, testWape: s.test?.wape ?? null, testBias: s.test?.bias ?? null,
  }))
  const bestReference = scoredReferences.filter((s) => s.test)
    .reduce<typeof scoredReferences[number] | null>((best, s) => !best || s.test!.wape < best.test!.wape ? s : best, null)
  if (!bestReference)
    return { ...empty("insufficient_history", "Activité nulle sur la fenêtre de test : erreur relative non calculable."), methods }
  const reference = { name: bestReference.method.name, label: bestReference.method.label, wape: bestReference.test!.wape, bias: bestReference.test!.bias }

  // Candidate choice uses the selection window only.
  const selected = scoredCandidates.filter((s) => s.selection && s.test)
    .reduce<typeof scoredCandidates[number] | null>((best, s) => !best || s.selection!.wape < best.selection!.wape ? s : best, null)
  const model = selected ? {
    name: selected.method.name, label: selected.method.label,
    wape: selected.test!.wape, bias: selected.test!.bias, selectionWape: selected.selection!.wape,
  } : null
  const relativeGain = !model ? null : reference.wape > 0 ? 1 - model.wape / reference.wape : model.wape === 0 ? 0 : null
  const bestSelectionReference = Math.min(...scoredReferences.map((s) => s.selection?.wape ?? Infinity))
  const selectionGain = !model ? null : bestSelectionReference > 0 && Number.isFinite(bestSelectionReference)
    ? 1 - model.selectionWape / bestSelectionReference : null

  const within = (x: { wape: number; bias: number }) => x.wape <= options.maxWape && Math.abs(x.bias) <= policy.maxAbsBias
  const percent = (v: number) => (Math.round(v * 1000) / 10).toFixed(1).replace(".", ",") + " %"
  let decision: AdmissionDecision, chosen: ForecastMethod | null, reason: string
  const modelBeatsReference = model !== null && relativeGain !== null && relativeGain >= policy.minRelativeGain &&
    (!policy.requireSelectionWindowGain || (selectionGain !== null && selectionGain >= policy.minRelativeGain))
  if (model && selected && modelBeatsReference && within(model)) {
    decision = "model_admitted"; chosen = selected.method
    reason = `Modèle pilote admis : gain relatif de ${percent(relativeGain!)} sur la meilleure référence naïve (${reference.name}), ` +
      `mesuré sur ${testOrigins} origines de test distinctes des ${selectionOrigins} origines de sélection.`
  } else if (within(reference)) {
    decision = "naive_reference_retained"; chosen = bestReference.method
    reason = !canAdmit
      ? `Référence naïve retenue : ${origins} origines glissantes, ${policy.minOriginsForAdmission} requises pour admettre un modèle.`
      : !model ? "Référence naïve retenue : aucun candidat évaluable."
      : `Référence naïve retenue : aucun candidat ne dépasse à la fois la référence (${reference.name}) de ${percent(policy.minRelativeGain)} ` +
        `sur les fenêtres de sélection et de test (gain en sélection : ${selectionGain === null ? "non calculable" : percent(selectionGain)} ; en test : ${relativeGain === null ? "non calculable" : percent(relativeGain)}).`
  } else {
    decision = "rejected"; chosen = null
    reason = `Aucune prévision affichée : l'erreur de la meilleure méthode dépasse les plafonds (WAPE ≤ ${percent(options.maxWape)}, biais absolu ≤ ${percent(policy.maxAbsBias)}).`
  }

  let displayed: SeriesEvaluation["displayed"] = null
  if (chosen) {
    const method = chosen
    const horizons: HorizonForecast[] = []
    for (let horizon = 1; horizon <= options.horizons; horizon++) {
      // Empirical residuals (actual − forecast) of the displayed method at this horizon.
      const residuals: number[] = []
      for (let t = firstOrigin; t + horizon - 1 < n; t++) {
        const predicted = Math.max(0, method.predict(series.slice(0, t), horizon))
        residuals.push(series[t + horizon - 1] - predicted)
      }
      residuals.sort((a, b) => a - b)
      const value = Math.max(0, method.predict(series, horizon))
      const enough = residuals.length >= policy.bandMinErrors
      horizons.push({
        horizon, value,
        lower: enough ? Math.max(0, value + quantile(residuals, policy.bandLowerQuantile)) : null,
        upper: enough ? Math.max(value, value + quantile(residuals, policy.bandUpperQuantile)) : null,
        errorsObserved: residuals.length,
        bandReason: enough ? null : `Bande non publiée : ${residuals.length} erreur(s) observée(s) à cet horizon, ${policy.bandMinErrors} requises.`,
      })
    }
    displayed = { name: method.name, role: method.role, label: method.label, horizons }
  }
  return { ...base, decision, reference, model, relativeGain, methods, displayed, reason }
}

/** Legacy three-value status kept for existing consumers; `decision` carries the detail. */
export const legacyStatus = (decision: AdmissionDecision) =>
  decision === "model_admitted" ? "backtested_pilot" as const
    : decision === "insufficient_history" ? "insufficient_history" as const
    : "rejected_backtest" as const

const r3 = (v: number) => Math.round(v * 1000) / 1000
/** Rounded, JSON-safe view of the admission evidence, identical for every pilot forecast. */
export function admissionSummary(e: SeriesEvaluation) {
  return {
    decision: e.decision,
    policyVersion: e.policyVersion,
    origins: e.origins, selectionOrigins: e.selectionOrigins, testOrigins: e.testOrigins,
    referenceName: e.reference?.name ?? null,
    referenceWape: e.reference ? r3(e.reference.wape) : null,
    modelName: e.model?.name ?? null,
    modelWape: e.model ? r3(e.model.wape) : null,
    relativeGain: e.relativeGain === null ? null : r3(e.relativeGain),
    requiredRelativeGain: e.requiredRelativeGain,
    seasonalEligible: e.seasonality.eligible,
    seasonalityReason: e.seasonality.reason,
    displayedMethod: e.displayed?.name ?? null,
    displayedRole: e.displayed?.role ?? null,
    reason: e.reason,
  }
}
export type AdmissionSummary = ReturnType<typeof admissionSummary>
