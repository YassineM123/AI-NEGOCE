// View models for the native Data Science module. Pure functions over the governed
// analytics contract: no React, no network, no figure that the server did not compute.
import type { AnalyticsOverview } from "../../../../../shared/contracts/analytics-platform"
import type { DsView } from "../navigation"
import { NAIVE_MODELS, admissionLabel, modelLabel } from "../labels.ts"

const whole = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 })

/**
 * Legend of the band drawn around the forecast of an admitted model. The server builds it from
 * two empirical quantiles of the rolling-origin errors (levels set by its versioned policy and
 * not published in the contract): a description of past errors, not a calibrated interval.
 */
export const FORECAST_BAND_LEGEND = "quantiles empiriques des erreurs du test (descriptive, non calibrée)"

export type Ds = NonNullable<AnalyticsOverview["dataScience"]["analysis"]>
export type Insights = NonNullable<AnalyticsOverview["insights"]>
export type ModelStatus = "backtested_pilot" | "insufficient_history" | "rejected_backtest"
export type Tone = "good" | "warn" | "bad" | "neutral"

export const STATUS_LABEL: Record<string, string> = {
  backtested_pilot: "Pilote admissible",
  insufficient_history: "Historique insuffisant",
  rejected_backtest: "Backtest rejeté",
  pilot_not_certified: "Pilote non certifié",
  // Decisions of the admission rule (audit DS-01).
  model_admitted: "Modèle admis",
  naive_reference_retained: "Référence naïve retenue",
  rejected: "Rejeté",
  critical: "Critique",
  high: "Haute",
  medium: "Modérée",
  scheduled: "À échéance",
  review_required: "Revue requise",
  prioritaire_a_reactiver: "Prioritaire à réactiver",
  inactif: "Inactif",
  a_fideliser: "À fidéliser",
  a_surveiller: "À surveiller",
  fideles_a_valeur: "Fidèle à valeur",
  actif: "Actif",
  nouveau_ou_occasionnel: "Nouveau ou occasionnel",
  recent_0_29: "Récent (0–29 j)",
  watch_30_89: "À surveiller (30–89 j)",
  inactive_90: "Sans achat (≥ 90 j)",
  growing: "En hausse",
  declining: "En baisse",
  stable: "Stable",
  not_comparable: "Non comparable",
  // Availability and coverage tokens of the contract, so that none reaches the screen in English.
  available: "Disponible",
  unavailable: "Indisponible",
  not_available: "Non disponible",
  not_configured: "Non configuré",
  forbidden: "Accès refusé",
  observed: "Observé",
  observed_current_snapshot: "Observé à l'arrêté",
  observed_receivables: "Créances observées",
  no_data: "Aucune donnée",
  hypotheses: "Hypothèses",
  reconciled: "Réconcilié",
  unverified: "Non vérifié",
  no_positions: "Aucune position",
  not_certified: "Non certifié",
  complete: "Complète",
  partial: "Partielle",
  none: "Aucune",
  all: "Toutes les agences autorisées",
}
export const statusLabel = (value: string | null | undefined) =>
  value ? (STATUS_LABEL[value] ?? value.replaceAll("_", " ")) : "N/D"

const STATUS_TONE: Record<string, Tone> = {
  backtested_pilot: "good",
  rejected_backtest: "bad",
  insufficient_history: "neutral",
  pilot_not_certified: "neutral",
  model_admitted: "good",
  naive_reference_retained: "warn",
  rejected: "bad",
  critical: "bad",
  high: "warn",
  medium: "neutral",
  scheduled: "neutral",
  review_required: "warn",
  prioritaire_a_reactiver: "bad",
  inactif: "warn",
  a_surveiller: "warn",
  a_fideliser: "neutral",
  fideles_a_valeur: "good",
  actif: "good",
  inactive_90: "bad",
  watch_30_89: "warn",
  recent_0_29: "good",
}
export const statusTone = (value: string | null | undefined): Tone => (value && STATUS_TONE[value]) || "neutral"

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
/** "2026-10" → "oct. 26". Unknown shapes are returned unchanged rather than guessed. */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  if (!match) return month
  const index = Number(match[2]) - 1
  return index >= 0 && index < 12 ? `${MONTHS[index]} ${match[1].slice(2)}` : month
}

export type SeriesPoint = { month: string; value: number; closed: boolean }
export type ForecastPoint = { month: string; value: number; lower: number; upper: number }
export type RevenueSeries = { observed: SeriesPoint[]; forecast: ForecastPoint[] }

export type Admission = NonNullable<Ds["forecast"]["admission"]>
export type AdmissionDecision = Admission["decision"]

/**
 * What the server decided for one forecast, read from its `admission` block. Nothing is derived
 * here: a payload without the block yields `documented: false` and every measure stays null, so a
 * screen cannot claim a comparison the server did not publish (audit DS-01).
 */
export type AdmissionView = {
  documented: boolean
  decision: AdmissionDecision | null
  /** Status chip: the decision when it is published, the legacy backtest status otherwise. */
  label: string
  tone: Tone
  referenceName: string | null
  referenceWape: number | null
  modelName: string | null
  modelWape: number | null
  /** Share of the reference error removed by the model on the test window, as a ratio. */
  relativeGain: number | null
  requiredRelativeGain: number | null
  origins: number | null
  selectionOrigins: number | null
  testOrigins: number | null
  reason: string | null
  policyVersion: string | null
}

export function admissionView(admission: Admission | null | undefined, legacyStatus: string): AdmissionView {
  if (!admission)
    return {
      documented: false, decision: null, label: statusLabel(legacyStatus), tone: statusTone(legacyStatus),
      referenceName: null, referenceWape: null, modelName: null, modelWape: null, relativeGain: null,
      requiredRelativeGain: null, origins: null, selectionOrigins: null, testOrigins: null, reason: null, policyVersion: null,
    }
  return {
    documented: true,
    decision: admission.decision,
    label: admissionLabel(admission.decision),
    tone: statusTone(admission.decision),
    referenceName: admission.referenceName,
    referenceWape: admission.referenceWape,
    modelName: admission.modelName,
    modelWape: admission.modelWape,
    relativeGain: admission.relativeGain,
    requiredRelativeGain: admission.requiredRelativeGain,
    origins: admission.origins,
    selectionOrigins: admission.selectionOrigins,
    testOrigins: admission.testOrigins,
    reason: admission.reason,
    policyVersion: admission.policyVersion,
  }
}

const share = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const sharePercent = (ratio: number) => share.format(ratio * 100) + " %"

/**
 * The sentence that says a forecast was compared with a naive reference. It is written from the
 * fields of the admission block and from nothing else: without the block, or without a reference,
 * the screen states that the comparison is not documented instead of asserting it.
 */
export function comparisonSentence(view: AdmissionView): string {
  if (!view.documented) return "Le serveur ne publie pas de comparaison à une référence naïve pour cette série."
  if (view.decision === "insufficient_history" || view.referenceName === null)
    return "Aucune comparaison à une référence naïve : " + (view.reason ?? "historique insuffisant")
  const windows =
    view.origins === null
      ? ""
      : ` sur ${view.origins} origine(s) glissante(s)` +
        (view.selectionOrigins !== null && view.testOrigins !== null ? ` (${view.selectionOrigins} de sélection, ${view.testOrigins} de test)` : "")
  const errors =
    view.referenceWape === null || view.modelWape === null
      ? ""
      : ` : erreur de la référence ${sharePercent(view.referenceWape)}, erreur du candidat ${sharePercent(view.modelWape)}`
  const gain =
    view.relativeGain === null || view.requiredRelativeGain === null
      ? ""
      : ` Gain mesuré en test : ${sharePercent(view.relativeGain)} pour ${sharePercent(view.requiredRelativeGain)} exigés.`
  return `Comparé à la référence naïve « ${modelLabel(view.referenceName)} »${windows}${errors}.${gain}`
}

/** True when a figure of the model may be shown: the server admitted a model, not merely a reference. */
export function modelAdmitted(admission: Admission | null | undefined, legacyStatus: string): boolean {
  return admission ? admission.decision === "model_admitted" : legacyStatus === "backtested_pilot"
}

/**
 * Observed monthly revenue followed by the pilot forecast. A forecast month that is
 * already observed is dropped: a prediction is never drawn over a closed fact. Nothing is
 * drawn unless a model is admitted: the naive reference is never plotted as a forecast.
 */
export function revenueSeries(ds: Ds): RevenueSeries {
  const observed = ds.trend.months.map((m) => ({ month: m.month, value: m.revenue, closed: m.closed }))
  const closedMonths = new Set(observed.filter((p) => p.closed).map((p) => p.month))
  const forecast =
    modelAdmitted(ds.forecast.admission, ds.forecast.status)
      ? ds.forecast.predictions
          .filter((p) => !closedMonths.has(p.month))
          .map((p) => ({ month: p.month, value: p.revenueTnd, lower: p.lowerTnd, upper: p.upperTnd }))
      : []
  return { observed, forecast }
}

export type RegistryEntry = {
  id: string
  domain: string
  target: string
  scope: string
  status: ModelStatus
  model: string | null
  /** True when the admitted model is the naive reference itself: admitted, but without demonstrated skill. */
  naive: boolean
  metric: "WAPE" | "Brier" | "MAE (jours)"
  score: number | null
  baseline: number | null
  /** Relative error reduction against the naive reference; null when not measurable. */
  gainPercent: number | null
  holdout: number | null
  version: string
  /** Decision of the admission rule, null when the server publishes none for this line. */
  decision: AdmissionDecision | null
  /** Name of the naive reference the line was compared with, null when not published. */
  referenceName: string | null
  /** Gain the policy requires before a model is admitted, in percent; null when not published. */
  requiredGainPercent: number | null
  /** Rolling origins of the evaluation, null when not published. */
  origins: number | null
}

const percentOf = (ratio: number | null | undefined) => (ratio === null || ratio === undefined ? null : Math.round(ratio * 1000) / 10)
type AdmissionFields = Pick<RegistryEntry, "decision" | "referenceName" | "requiredGainPercent" | "origins">
const NO_ADMISSION: AdmissionFields = { decision: null, referenceName: null, requiredGainPercent: null, origins: null }
const admissionFields = (a: Admission | null | undefined): AdmissionFields =>
  a ? { decision: a.decision, referenceName: a.referenceName, requiredGainPercent: percentOf(a.requiredRelativeGain), origins: a.origins } : NO_ADMISSION
/** The gain the server measured when it publishes one; the browser quotient only for the lines without an admission block. */
const publishedGain = (a: Admission | null | undefined, score: number | null, baseline: number | null) =>
  a ? percentOf(a.relativeGain) : gainAgainstBaseline(score, baseline)

/** Error metrics: lower is better, so the gain is the share of baseline error removed. */
export function gainAgainstBaseline(score: number | null, baseline: number | null): number | null {
  if (score === null || baseline === null || !Number.isFinite(score) || !Number.isFinite(baseline) || baseline <= 0)
    return null
  return Math.round(((baseline - score) / baseline) * 1000) / 10
}

/** A line counts as admitted on the decision of the server when it publishes one, on the legacy status otherwise. */
const admittedStatus = (e: { status: ModelStatus; decision: AdmissionDecision | null }) =>
  e.decision ? e.decision === "model_admitted" : e.status === "backtested_pilot"

/** Every evaluated model in the current scope, one line each, with its naive reference. */
export function modelRegistry(ds: Ds): RegistryEntry[] {
  const revenue = ds.forecast.admission
  const entries: Omit<RegistryEntry, "naive">[] = [
    {
      id: "revenue-total",
      domain: "Ventes",
      target: "CA HT mensuel",
      scope: "Périmètre sélectionné",
      status: ds.forecast.status,
      // The name of the candidate is the one the server publishes; none is assumed (audit DS-01).
      model: revenue?.modelName ?? ds.forecast.modelName ?? null,
      metric: "WAPE",
      score: ds.forecast.backtest.wape,
      baseline: revenue?.referenceWape ?? ds.forecast.backtest.referenceWape ?? null,
      gainPercent: percentOf(revenue?.relativeGain ?? ds.forecast.backtest.relativeGain),
      holdout: ds.forecast.backtest.holdoutMonths || null,
      version: ds.forecast.modelVersion,
      ...admissionFields(revenue),
    },
  ]
  for (const row of ds.decisionForecasts?.rows ?? [])
    entries.push({
      id: `forecast:${row.kind}:${row.dimension}:${row.agency}:${row.label}`,
      domain: row.kind === "collections" ? "Encaissements" : "Ventes",
      target: row.kind === "collections" ? "Paiements documentés mensuels" : "CA HT mensuel",
      scope:
        row.dimension === "total"
          ? "Périmètre sélectionné"
          : row.dimension === "agency"
            ? row.label
            : `${row.label} · ${row.agency ?? "toutes agences"}`,
      status: row.status,
      model: row.model,
      metric: "WAPE",
      score: row.wape,
      baseline: row.baselineWape,
      gainPercent: publishedGain(row.admission, row.wape, row.baselineWape),
      holdout: row.holdoutMonths || null,
      version: ds.decisionForecasts?.version ?? "N/D",
      ...admissionFields(row.admission),
    })
  for (const row of ds.skuDemand.results)
    entries.push({
      id: `sku:${row.agency}:${row.productId}`,
      domain: "Stocks",
      target: "Quantité vendue mensuelle",
      scope: `${row.product} · ${row.agency}`,
      status: row.status,
      model: row.model,
      metric: "WAPE",
      score: row.backtest.wape,
      baseline: row.backtest.baselineWape,
      gainPercent: publishedGain(row.admission, row.backtest.wape, row.backtest.baselineWape),
      holdout: row.backtest.holdoutMonths || null,
      version: row.modelVersion,
      ...admissionFields(row.admission),
    })
  const advanced = ds.advancedModels
  if (advanced) {
    entries.push({
      id: "inactivity",
      domain: "Clients",
      target: "Non-réachat à 90 jours",
      scope: "Périmètre sélectionné",
      status: advanced.inactivity.status,
      model: advanced.inactivity.model,
      metric: "Brier",
      score: advanced.inactivity.selectedScore,
      baseline: advanced.inactivity.baselineScore,
      gainPercent: gainAgainstBaseline(advanced.inactivity.selectedScore, advanced.inactivity.baselineScore),
      holdout: advanced.inactivity.holdoutSamples || null,
      version: advanced.inactivity.version,
      ...NO_ADMISSION,
    })
    entries.push({
      id: "collections-total",
      domain: "Encaissements",
      target: "Paiements documentés mensuels",
      scope: "Périmètre sélectionné",
      status: advanced.collections.status,
      model: advanced.collections.model,
      metric: "WAPE",
      score: advanced.collections.selectedScore,
      baseline: advanced.collections.baselineScore,
      // The server applies its admission rule to this series and states the measured gain in `reason`
      // only: a quotient of the two rounded scores would contradict that sentence, so none is shown.
      gainPercent: null,
      holdout: advanced.collections.holdoutSamples || null,
      version: advanced.collections.version,
      ...NO_ADMISSION,
    })
    for (const row of advanced.suppliers.results)
      entries.push({
        id: `supplier:${row.agency}:${row.supplierId}`,
        domain: "Fournisseurs",
        target: "Délai commande → facture",
        scope: `${row.supplier} · ${row.agency}`,
        status: row.status,
        model: row.model,
        metric: "MAE (jours)",
        score: row.maeDays,
        baseline: row.baselineMaeDays,
        gainPercent: gainAgainstBaseline(row.maeDays, row.baselineMaeDays),
        holdout: 4,
        version: advanced.inactivity.version,
        ...NO_ADMISSION,
      })
  }
  return entries.map((e) => ({ ...e, naive: admittedStatus(e) && e.model !== null && NAIVE_MODELS.has(e.model) }))
}

/** "Dernier mois (référence naïve)" for the registry; the technical name never reaches the screen. */
export const modelName = (model: string | null, naive = false) => (model === null ? null : modelLabel(model) + (naive ? " (référence naïve)" : ""))

/**
 * Counts over the lines the server returned. The lists are truncated (SKU demand, forecasts
 * by agency and family, supplier lags), so these are NOT the totals of the scope: use
 * registryTotals for the headline figures.
 */
export function registrySummary(entries: RegistryEntry[]) {
  const count = (status: ModelStatus) => entries.filter((e) => e.status === status).length
  const admitted = entries.filter(admittedStatus).length
  return {
    evaluated: entries.length,
    admitted,
    /** Listed lines for which the naive reference is published in place of a model. */
    referenceRetained: entries.filter((e) => e.decision === "naive_reference_retained").length,
    rejected: count("rejected_backtest") - entries.filter((e) => e.decision === "naive_reference_retained").length,
    insufficient: count("insufficient_history"),
    /** Admitted lines whose retained model is the naive reference. */
    naive: entries.filter((e) => e.naive).length,
    // The contract pins verifiedProduction to false; the suite never certifies a model itself.
    certified: 0,
  }
}

export type RegistryTotals = {
  /** Series evaluated on the whole scope, as counted by the server. */
  evaluated: number
  /** Series admitted as pilots on the whole scope, as counted by the server. */
  admitted: number
  sku: { evaluated: number; admitted: number }
  /** Lines actually returned, i.e. the rows of the registry table. */
  listed: number
}

export type FamilyBreakdown = {
  id: "forecasts" | "sku"
  label: string
  evaluated: number
  admitted: number
  naiveReferenceRetained: number
  rejected: number
  insufficientHistory: number
  returned: number
}

/**
 * The full breakdown the server publishes for each truncated family (audit DS-03): evaluated,
 * admitted, naive reference retained, rejected, insufficient history, and the rows returned.
 * A family whose totals are absent from the payload is left out rather than reconstructed.
 */
export function registryBreakdown(ds: Ds): FamilyBreakdown[] {
  const rows: FamilyBreakdown[] = []
  const forecasts = ds.decisionForecasts?.totals
  if (forecasts) rows.push({ id: "forecasts", label: "Ventes et encaissements par agence et par famille", ...forecasts })
  const sku = ds.skuDemand.totals
  if (sku) rows.push({ id: "sku", label: "Demande par article et par agence", ...sku })
  return rows
}

/**
 * Headline counts taken from the totals the server publishes next to each truncated list
 * (audit DS-03): the denominator is every evaluated series, not the returned rows. The single
 * models (revenue trend, non-repurchase, payments) count for one each.
 */
export function registryTotals(ds: Ds): RegistryTotals {
  const admitted = (status: ModelStatus) => (status === "backtested_pilot" ? 1 : 0)
  const advanced = ds.advancedModels
  const sku = { evaluated: ds.skuDemand.totals?.evaluated ?? ds.skuDemand.evaluated, admitted: ds.skuDemand.totals?.admitted ?? ds.skuDemand.backtested }
  const forecasts = ds.decisionForecasts
  return {
    evaluated: 1 + (forecasts?.totals?.evaluated ?? forecasts?.evaluated ?? 0) + sku.evaluated + (advanced ? 2 + advanced.suppliers.eligibleGroups : 0),
    admitted:
      (modelAdmitted(ds.forecast.admission, ds.forecast.status) ? 1 : 0) +
      (forecasts?.totals?.admitted ?? forecasts?.admitted ?? 0) +
      sku.admitted +
      (advanced ? admitted(advanced.inactivity.status) + admitted(advanced.collections.status) + advanced.suppliers.backtested : 0),
    sku,
    listed: modelRegistry(ds).length,
  }
}

export type Priority = { domain: string; finding: string; follow: string; tone: Tone; view: DsView }

/** What deserves attention today, each line traceable to a counter the server returned. */
export function homePriorities(ds: Ds): Priority[] {
  const rows: Priority[] = []
  const decision = ds.decisionIntelligence
  const reactivate = decision?.customers.segments.find((s) => s.segment === "prioritaire_a_reactiver")
  if (reactivate && reactivate.clients > 0)
    rows.push({
      domain: "Clients",
      finding: `${whole.format(reactivate.clients)} client(s) à forte valeur sans achat récent`,
      follow: "Réactivation à préparer",
      tone: "bad",
      view: "clients",
    })
  else if (ds.portfolio.inactive90 > 0)
    rows.push({
      domain: "Clients",
      finding: `${whole.format(ds.portfolio.inactive90)} client(s) sans achat depuis 90 jours ou plus`,
      follow: "Relance à préparer",
      tone: "warn",
      view: "churn",
    })
  const overdueDocuments = ds.cash.buckets.filter((b) => b.key !== "not_due").reduce((n, b) => n + b.documents, 0)
  if (ds.cash.status === "observed_receivables" && overdueDocuments > 0)
    rows.push({
      domain: "Finance",
      finding: `${whole.format(overdueDocuments)} facture(s) émise(s) sur la période et échue(s) à l'arrêté`,
      follow: "Recouvrement",
      tone: "bad",
      view: "cash",
    })
  if (ds.inventory.status === "observed_current_snapshot" && ds.inventory.belowReorder > 0)
    rows.push({
      domain: "Stocks",
      finding: `${whole.format(ds.inventory.belowReorder)} position(s) sous le seuil de réapprovisionnement`,
      follow: "Réassort",
      tone: "warn",
      view: "inventory",
    })
  if (decision && decision.profitability.negativeMarginGroups > 0)
    rows.push({
      domain: "Rentabilité",
      finding: `${whole.format(decision.profitability.negativeMarginGroups)} groupe(s) client ou article à marge brute négative`,
      follow: "Conditions à examiner",
      tone: "warn",
      view: "optim",
    })
  if (decision && decision.affinity.rules > 0)
    rows.push({
      domain: "Ventes croisées",
      finding: `${whole.format(decision.affinity.rules)} association(s) d'articles au-dessus des seuils`,
      follow: "Proposition commerciale",
      tone: "neutral",
      view: "affinity",
    })
  if (!modelAdmitted(ds.forecast.admission, ds.forecast.status)) {
    const retained = ds.forecast.admission?.decision === "naive_reference_retained"
    rows.push({
      domain: "Prévisions",
      finding:
        ds.forecast.status === "insufficient_history"
          ? "Historique trop court pour une prévision de CA sur cette période"
          : retained
            ? "Prévision de CA : aucun modèle admis, la référence naïve est retenue"
            : "Prévision de CA rejetée par le test chronologique",
      follow: ds.forecast.status === "insufficient_history" ? "Élargir la période" : "Voir le test",
      tone: "neutral",
      view: "forecast",
    })
  }
  return rows
}

/** True when the selected window is too short for the monthly models to be evaluated. */
export function historyTooShort(ds: Ds): boolean {
  return ds.forecast.status === "insufficient_history" && ds.trend.months.filter((m) => m.closed).length < 10
}

export type AnchoredWindow = { from: string; to: string; days: number; anchoredOn: string; independentOfDisplayPeriod: boolean }
const frenchDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso)

/**
 * "Fenêtre fixe de 365 jours arrêtée au 20/10/2026, indépendante de la période affichée" (audits
 * DS-04 and DS-06). Null when the server publishes no window: the screen then says nothing
 * rather than describing a window it does not know.
 */
export function windowSentence(window: AnchoredWindow | null | undefined): string | null {
  if (!window) return null
  return (
    `Fenêtre fixe de ${whole.format(window.days)} jours arrêtée au ${frenchDate(window.to)}` +
    (window.independentOfDisplayPeriod ? ", indépendante de la période affichée" : "")
  )
}

/** Labels of the five exclusive stock statuses; the rows carry the server label, the counters only the key. */
export const STOCK_STATUS_LABEL: Readonly<Record<string, string>> = {
  never_sold: "Jamais vendu",
  dormant: "Dormant",
  below_threshold: "Écart au seuil ERP",
  surplus: "Surplus",
  monitor: "À surveiller",
}
const STOCK_STATUS_TONE: Readonly<Record<string, Tone>> = { never_sold: "neutral", dormant: "warn", below_threshold: "warn", surplus: "neutral", monitor: "neutral" }
export const stockStatusTone = (status: string | null | undefined): Tone => (status && STOCK_STATUS_TONE[status]) || "neutral"

/** The published counters of the stock statuses, in a fixed reading order; empty when the server sends none. */
export function stockStatusRows(counts: Readonly<Record<string, number>> | null | undefined): { key: string; label: string; value: number }[] {
  if (!counts) return []
  return ["below_threshold", "dormant", "never_sold", "surplus", "monitor"]
    .filter((key) => typeof counts[key] === "number")
    .map((key) => ({ key, label: STOCK_STATUS_LABEL[key], value: counts[key] }))
}

/** A p-value or q-value: four decimals, and "< 0,0001" below that instead of a misleading zero. */
export function probabilityLabel(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/D"
  if (value > 0 && value < 0.0001) return "< 0,0001"
  return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(value)
}
