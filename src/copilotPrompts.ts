// Questions suggested by the assistant screen. Each one is answered by the deterministic
// router with status "ok" and the tool named here; server/copilot-suggestions.test.ts fails
// when one of them stops being supported. Do not add a prompt the router declines.
export type SuggestedPrompt = { category: string; question: string; tool: string }

export const SUGGESTED_PROMPTS: SuggestedPrompt[] = [
  { category: "Marge", question: "Quelle est la marge brute ?", tool: "kpi_overview" },
  { category: "Créances", question: "Quels clients ont des paiements en retard ?", tool: "receivables" },
  { category: "Stock", question: "Quels produits sont sous le seuil de réapprovisionnement ?", tool: "low_stock" },
  { category: "Agences", question: "Compare les agences", tool: "agency_comparison" },
]

/** Follow-ups shown when the server sends none: same rule, supported questions only. */
export const DEFAULT_FOLLOW_UPS: SuggestedPrompt[] = [
  { category: "Ventes", question: "Quel est le chiffre d'affaires global ?", tool: "kpi_overview" },
  { category: "Créances", question: "Quelles sont les créances clients ?", tool: "receivables" },
  { category: "Stock", question: "Quels produits sont à réapprovisionner ?", tool: "low_stock" },
]

/** Question sent by the BI 360 header button: the supported question closest to each tab. */
export const BI_TAB_QUESTIONS: Record<string, SuggestedPrompt> = {
  cockpit: { category: "Ventes", question: "Quel est le chiffre d'affaires global ?", tool: "kpi_overview" },
  sales: { category: "Ventes", question: "Quel est le chiffre d'affaires global ?", tool: "kpi_overview" },
  profitability: { category: "Marge", question: "Quelle est la marge brute ?", tool: "kpi_overview" },
  inventory: { category: "Stock", question: "Quelle est la valeur du stock ?", tool: "inventory_value" },
  finance: { category: "Créances", question: "Quelles sont les créances clients ?", tool: "receivables" },
}
