// French labels for the enumerations of the server contracts (audit UX-04) and the margin
// glossary of the suite (audit BI-18). A token without a label is shown with spaces instead
// of underscores rather than hidden, so a new server value stays visible.

/**
 * One label per formula, on every screen and in every export:
 *   taux de marque = marge brute / chiffre d'affaires HT
 *   taux de marge  = marge brute / coût
 */
export const MARGIN_GLOSSARY = {
  markRate: { label: "Taux de marque", formula: "Marge brute / CA HT × 100" },
  markupRate: { label: "Taux de marge", formula: "Marge brute / coût × 100" },
} as const

const lookup = (table: Readonly<Record<string, string>>) => (value: string | null | undefined) =>
  value ? (table[value] ?? value.replaceAll("_", " ")) : "N/D"

/** Availability of a platform or of a data source in the platform context. */
export const platformStatusLabel = lookup({
  available: "Disponible",
  unavailable: "Indisponible",
  not_configured: "Non configurée",
  forbidden: "Accès refusé",
})

/** Share of the sales lines whose cost is known. */
export const coverageLabel = lookup({ complete: "complète", partial: "partielle", none: "aucune" })

/** Outcome of the chronological test of a model. */
export const modelStatusLabel = lookup({
  backtested_pilot: "Pilote admissible",
  insufficient_history: "Historique insuffisant",
  rejected_backtest: "Backtest rejeté",
  pilot_not_certified: "Pilote non certifié",
})

/** Candidate models named by the server. The naive references are listed in NAIVE_MODELS. */
export const modelLabel = lookup({
  ridge_trend: "Tendance linéaire",
  last_observation: "Dernière observation",
  last_month: "Dernier mois",
  mean_3: "Moyenne des 3 derniers mois",
  mean_6: "Moyenne des 6 derniers mois",
  moving_average_3: "Moyenne mobile 3 mois",
  moving_average_6: "Moyenne mobile 6 mois",
  seasonal_12: "Même mois de l'année précédente",
  global_prevalence: "Taux historique global",
  recency_buckets: "Tranches de récence",
  frequency_buckets: "Tranches de fréquence",
  recency_frequency: "Récence × fréquence",
  historical_mean: "Moyenne historique",
  rolling_mean_6: "Moyenne des 6 derniers délais",
  rolling_median_6: "Médiane des 6 derniers délais",
})

/** The reference each family of models is compared with; retaining it shows no skill. */
export const NAIVE_MODELS: ReadonlySet<string> = new Set(["last_observation", "last_month", "global_prevalence", "historical_mean"])

export const priorityLabel = lookup({ critical: "Critique", high: "Haute", medium: "Moyenne", low: "Basse" })

export const opportunityStateLabel = lookup({ growing: "En hausse", declining: "En baisse", dormant: "Inactif", new: "Nouveau" })

export const agentLabel = lookup({
  revenue_growth: "Revenue Growth",
  financial_strategy: "Financial Strategy",
  supply_chain_intelligence: "Supply Chain Intelligence",
  business_strategy: "Business Strategy",
  ai_director: "AI Director",
  director: "AI Director",
})

export const reportStatusLabel = lookup({ ok: "Analysé", no_data: "Données absentes" })

export const roleLabel = lookup({ admin: "Administrateur", manager: "Manager", accountant: "Comptable", commercial: "Commercial" })

/** The filter value "all" means every agency the profile may read, not every agency. */
export const agencyLabel = (agency: string) => (agency === "all" ? "Toutes les agences autorisées" : agency)

/**
 * Agencies offered to a profile whose scope is "*". The platform context names no agency in
 * that case, so this list stands in until the server publishes the agencies of the dataset.
 */
export const KNOWN_AGENCIES: readonly string[] = ["Tunis Centre", "Sfax", "Sousse", "Bizerte", "Nabeul", "Non ventilée (extraction)"]
/** The agencies a profile may pick: its own list, or the known ones when its scope is "*". */
export const agencyOptions = (scope: "*" | readonly string[] | null | undefined): string[] =>
  !scope ? [] : scope === "*" || scope.includes("*") ? [...KNOWN_AGENCIES] : [...scope]
