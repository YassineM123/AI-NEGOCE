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
  linear_trend: "Tendance linéaire",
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

/** Outcome of the admission rule published with each forecast (audit DS-01). */
export const admissionLabel = lookup({
  model_admitted: "Modèle admis",
  naive_reference_retained: "Référence naïve retenue",
  rejected: "Rejeté",
  insufficient_history: "Historique insuffisant",
})

/** Caption of a figure that comes from the naive reference: it is never presented as a model forecast. */
export const NAIVE_REFERENCE_CAPTION = "Référence naïve — pas un modèle validé"

/** Notice shown wherever a threshold of the versioned policy drives a result (audit DS-08). */
export const policyValidationLabel = lookup({
  parametres_non_valides_par_le_metier: "Paramètres non validés par le métier",
})

/**
 * Why the server serves no value for a governed indicator, a comparison or a breakdown
 * (audit BI-26). An unknown code stays visible, with spaces instead of underscores.
 */
export const reasonLabel = lookup({
  line_gross_amount_not_in_dataset: "le montant brut avant remise des lignes n'est pas dans le jeu de données",
  no_sales_in_reference_period: "aucune vente sur la période de référence",
  reference_period_before_history: "la période de référence commence avant l’historique disponible",
  no_sales_in_current_period: "aucune vente sur la période affichée",
  reference_revenue_zero: "chiffre d'affaires de référence nul",
  period_longer_than_one_year: "la période affichée dépasse un an",
  period_bounds_required: "les deux bornes de la période sont nécessaires",
  period_after_as_of: "la période commence après la date d'arrêté",
  position_as_of_date_outside_period: "position à la date d'arrêté, hors de la période affichée",
  source_not_linked: "source non reliée",
  source_not_available: "source absente",
  invoiced_ttc_not_provided: "montants facturés TTC non fournis",
  invoiced_ttc_incomplete: "montants facturés TTC incomplets",
  collections_not_provided: "encaissements non fournis",
  stock_movements_not_provided: "mouvements de stock non fournis",
  representative_not_provided: "représentant non renseigné dans les ventes",
  receivables_exceed_invoiced_history: "l'encours dépasse l'historique facturé disponible",
  no_sales_row: "aucune ligne de vente",
  no_open_receivable: "aucune créance ouverte",
  no_open_receivable_for_period_invoices: "aucune créance ouverte pour les factures de la période",
  no_known_cost: "aucun coût connu",
  known_cost_not_positive: "coût connu nul ou négatif",
  no_settled_invoice_payment_in_period: "aucune facture soldée par un règlement sur la période",
  no_collection_in_period: "aucun encaissement sur la période",
  no_invoice_up_to_as_of: "aucune facture jusqu'à la date d'arrêté",
  no_invoice_in_period: "aucune facture sur la période",
  no_invoiced_revenue: "aucun chiffre d'affaires facturé",
  no_active_customer: "aucun client actif",
  no_product_sold: "aucun article vendu",
  no_stock_position: "aucune position de stock",
  no_stock_value: "aucune valeur de stock",
  not_measured: "non mesuré",
  kpi_not_published: "indicateur non publié par cette version du serveur",
})

/** What an amount at stake measures (audit AG-09); the server names the basis next to each amount. */
export const amountBasisLabel = lookup({
  overdue_receivable_balance: "solde échu des créances citées",
  gap_to_erp_threshold_at_unit_cost: "écart au seuil ERP valorisé au coût unitaire",
  customer_revenue_largest_comparison_window: "CA du client sur la plus forte des deux fenêtres comparées",
  no_revenue_in_comparison_windows: "aucun CA sur les fenêtres comparées",
  not_measured: "aucune mesure disponible",
})

/** State of a mission or of an approval dossier. */
export const workflowStatusLabel = lookup({
  pending: "En attente",
  approved: "Approuvée",
  rejected: "Refusée",
  expired: "Expirée",
  draft: "Brouillon",
  in_progress: "En cours",
  awaiting_approval: "À approuver",
  reviewed: "Analysée / revue",
  cancelled: "Annulée",
})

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
