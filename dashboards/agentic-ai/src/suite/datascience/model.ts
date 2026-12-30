// View models for the native Data Science module. Pure functions over the governed
// analytics contract: no React, no network, no figure that the server did not compute.
import type { AnalyticsOverview } from "../../../../../shared/contracts/analytics-platform"
import type { DsView } from "../navigation"
import { NAIVE_MODELS, modelLabel } from "../labels.ts"

const whole = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 })

/**
 * Legend of the band drawn around the revenue forecast. The server takes the largest of the
 * four absolute errors of the chronological test as half-width (80th percentile of four
 * values), so the band is a maximum observed error, not a mean and not a confidence interval.
 */
export const FORECAST_BAND_LEGEND = "± erreur maximale observée sur le test"

export type Ds = NonNullable<AnalyticsOverview["dataScience"]["analysis"]>
export type Insights = NonNullable<AnalyticsOverview["insights"]>
export type ModelStatus = "backtested_pilot" | "insufficient_history" | "rejected_backtest"
export type Tone = "good" | "warn" | "bad" | "neutral"

export const STATUS_LABEL: Record<string, string> = {
  backtested_pilot: "Pilote admissible",
  insufficient_history: "Historique insuffisant",
  rejected_backtest: "Backtest rejeté",
  pilot_not_certified: "Pilote non certifié",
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

/**
 * Observed monthly revenue followed by the pilot forecast. A forecast month that is
 * already observed is dropped: a prediction is never drawn over a closed fact.
 */
export function revenueSeries(ds: Ds): RevenueSeries {
  const observed = ds.trend.months.map((m) => ({ month: m.month, value: m.revenue, closed: m.closed }))
  const closedMonths = new Set(observed.filter((p) => p.closed).map((p) => p.month))
  const forecast =
    ds.forecast.status === "backtested_pilot"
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
}

/** Error metrics: lower is better, so the gain is the share of baseline error removed. */
export function gainAgainstBaseline(score: number | null, baseline: number | null): number | null {
  if (score === null || baseline === null || !Number.isFinite(score) || !Number.isFinite(baseline) || baseline <= 0)
    return null
  return Math.round(((baseline - score) / baseline) * 1000) / 10
}

/** Every evaluated model in the current scope, one line each, with its naive reference. */
export function modelRegistry(ds: Ds): RegistryEntry[] {
  const entries: Omit<RegistryEntry, "naive">[] = [
    {
      id: "revenue-total",
      domain: "Ventes",
      target: "CA HT mensuel",
      scope: "Périmètre sélectionné",
      status: ds.forecast.status,
      model: ds.forecast.status === "insufficient_history" ? null : "ridge_trend",
      metric: "WAPE",
      score: ds.forecast.backtest.wape,
      baseline: null,
      gainPercent: null,
      holdout: ds.forecast.backtest.holdoutMonths || null,
      version: ds.forecast.modelVersion,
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
      gainPercent: gainAgainstBaseline(row.wape, row.baselineWape),
      holdout: row.holdoutMonths || null,
      version: ds.decisionForecasts?.version ?? "N/D",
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
      gainPercent: gainAgainstBaseline(row.backtest.wape, row.backtest.baselineWape),
      holdout: row.backtest.holdoutMonths || null,
      version: row.modelVersion,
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
      gainPercent: gainAgainstBaseline(advanced.collections.selectedScore, advanced.collections.baselineScore),
      holdout: advanced.collections.holdoutSamples || null,
      version: advanced.collections.version,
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
      })
  }
  return entries.map((e) => ({ ...e, naive: e.status === "backtested_pilot" && e.model !== null && NAIVE_MODELS.has(e.model) }))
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
  return {
    evaluated: entries.length,
    admitted: count("backtested_pilot"),
    rejected: count("rejected_backtest"),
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

/**
 * Headline counts taken from the totals the server publishes next to each truncated list
 * (audit DS-03): the denominator is every evaluated series, not the returned rows. The single
 * models (revenue trend, non-repurchase, payments) count for one each.
 */
export function registryTotals(ds: Ds): RegistryTotals {
  const admitted = (status: ModelStatus) => (status === "backtested_pilot" ? 1 : 0)
  const advanced = ds.advancedModels
  const sku = { evaluated: ds.skuDemand.evaluated, admitted: ds.skuDemand.backtested }
  return {
    evaluated: 1 + (ds.decisionForecasts?.evaluated ?? 0) + sku.evaluated + (advanced ? 2 + advanced.suppliers.eligibleGroups : 0),
    admitted:
      admitted(ds.forecast.status) +
      (ds.decisionForecasts?.admitted ?? 0) +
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
  if (ds.forecast.status !== "backtested_pilot")
    rows.push({
      domain: "Prévisions",
      finding:
        ds.forecast.status === "insufficient_history"
          ? "Historique trop court pour une prévision de CA sur cette période"
          : "Prévision de CA rejetée par le test chronologique",
      follow: "Élargir la période",
      tone: "neutral",
      view: "forecast",
    })
  return rows
}

/** True when the selected window is too short for the monthly models to be evaluated. */
export function historyTooShort(ds: Ds): boolean {
  return ds.forecast.status === "insufficient_history" && ds.trend.months.filter((m) => m.closed).length < 10
}
