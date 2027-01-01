export const BI_GROUPS = [
  { id:"activity", label:"Activité & finances", icon:"chart", views:[
    {id:"summary",label:"Synthèse générale"},{id:"margin",label:"Rentabilité"},{id:"receivables",label:"Créances"},{id:"cash",label:"Encaissements"},{id:"quality",label:"Qualité & couverture"},
  ]},
  { id:"sales", label:"Ventes & clients", icon:"users", views:[
    {id:"sales",label:"Ventes & CA"},{id:"clients",label:"Clients"},{id:"articles",label:"Articles & familles"},{id:"orders",label:"Commandes & devis"},
  ]},
  { id:"stock", label:"Achats & stocks", icon:"database", views:[
    {id:"stock",label:"Stocks & dépôts"},{id:"purchases",label:"Achats"},{id:"suppliers",label:"Fournisseurs"},{id:"receipts",label:"Réceptions & mouvements"},
  ]},
] as const
export type BiView = typeof BI_GROUPS[number]["views"][number]["id"]
export const DS_GROUPS = [
  {id:"direction",label:"Vue du jour & clients",icon:"home",views:[
    {id:"home",label:"Vue du jour"},{id:"clients",label:"Clients 360° & RFM"},{id:"tasks",label:"Tâches & équipes"},
  ]},
  {id:"predictions",label:"Prévisions & risques",icon:"chart",views:[
    {id:"forecast",label:"Prévisions & tendances"},{id:"churn",label:"Risques clients"},{id:"affinity",label:"Ventes croisées"},{id:"cash",label:"Encaissements & relances"},
  ]},
  {id:"operations",label:"Opérations & simulations",icon:"layers",views:[
    {id:"inventory",label:"Stock intelligent"},{id:"suppliers",label:"Fournisseurs"},{id:"production",label:"Production"},{id:"optim",label:"Rentabilité & scénarios"},
  ]},
  {id:"control",label:"Contrôle & modèles",icon:"shield",views:[
    {id:"quality",label:"Qualité & anomalies"},{id:"impact",label:"Impact des actions"},{id:"models",label:"Modèles & validation"},{id:"assistant",label:"Assistant de direction"},{id:"data",label:"Sources de données"},
  ]},
] as const
export type DsView = typeof DS_GROUPS[number]["views"][number]["id"]
/**
 * Views whose data source does not exist in the analysed dataset (no production orders, no
 * recorded outcome of a decision). They stay defined but are left out of the menus until a
 * source is available: an entry must not lead to a permanently empty page.
 */
export const DS_VIEWS_WITHOUT_SOURCE: readonly DsView[] = ["production", "impact"]
/** The Data Science groups as shown in the menus. */
export const DS_MENU_GROUPS: readonly { id: string; label: string; icon: typeof DS_GROUPS[number]["icon"]; views: readonly { id: DsView; label: string }[] }[] =
  DS_GROUPS.map(group => ({
    id: group.id, label: group.label, icon: group.icon,
    views: (group.views as readonly { id: DsView; label: string }[]).filter(view => !DS_VIEWS_WITHOUT_SOURCE.includes(view.id)),
  }))
export const dsMenuGroupFor = (id: DsView) => DS_MENU_GROUPS.find(g => g.views.some(v => v.id === id)) ?? DS_MENU_GROUPS[0]
/**
 * The Agentic module keeps the structure of the V1 mock-up: four menu entries, each with its tabs.
 * A view names the page to display and, for a specialist, the agent to select.
 */
export const AGENT_GROUPS = [
  {id:"pilotage",label:"Centre de pilotage",icon:"home",description:"État des agents, missions, décisions et sources",views:[
    {id:"overview",page:"overview",label:"Vue d’ensemble"},{id:"agents",page:"agents",label:"Mes agents"},{id:"connections",page:"connections",label:"Plateformes & connexions"},
  ]},
  {id:"assistant",label:"Assistant métier",icon:"message",description:"Interroger les données et les spécialistes dans un seul espace",views:[
    {id:"director",page:"director",label:"AI Director"},{id:"revenue",page:"agent",agent:"revenue",label:"Revenue Growth"},{id:"finance",page:"agent",agent:"finance",label:"Financial Strategy"},
    {id:"supply",page:"agent",agent:"supply",label:"Supply Chain"},{id:"strategy",page:"agent",agent:"strategy",label:"Business Strategy"},{id:"lab",page:"lab",label:"Laboratoire de décision"},
  ]},
  {id:"actions",label:"Actions & validations",icon:"shield",description:"Gérer les missions, les recommandations et les décisions",views:[
    {id:"missions",page:"missions",label:"Centre de missions"},{id:"decisions",page:"decisions",label:"Approbations"},{id:"notifications",page:"notifications",label:"Notifications"},{id:"signals",page:"actions",label:"Centre d’actions"},
  ]},
  {id:"history",label:"Historique & audit",icon:"history",description:"Traçabilité de l’activité, des décisions et des opérations",views:[
    {id:"audit",page:"audit",label:"Journal des actions"},
  ]},
] as const
export type AgentGroup = typeof AGENT_GROUPS[number]
export type AgentView = { id: string; page: AgentGroup["views"][number]["page"]; label: string; agent?: "revenue" | "finance" | "supply" | "strategy" }
/** The group and the tab that display a page, or null when the page is not part of the Agentic module. */
export function agentPlace(page: string, agent: string): { group: AgentGroup; view: AgentView } | null {
  for (const group of AGENT_GROUPS) {
    const view = (group.views as readonly AgentView[]).find(item => item.page === page && (!item.agent || item.agent === agent))
    if (view) return { group, view }
  }
  return null
}
export type SuiteModule = "bi" | "ds" | "agent"
export const isDsView = (value:unknown): value is DsView =>
  typeof value==="string" && DS_GROUPS.some(group=>group.views.some(view=>view.id===value))
export const biGroupFor = (id:BiView) => BI_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? BI_GROUPS[0]
export const dsGroupFor = (id:DsView) => DS_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? DS_GROUPS[0]
