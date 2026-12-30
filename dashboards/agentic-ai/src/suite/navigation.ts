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
export type SuiteModule = "bi" | "ds" | "agent"
export const isDsView = (value:unknown): value is DsView =>
  typeof value==="string" && DS_GROUPS.some(group=>group.views.some(view=>view.id===value))
export const biGroupFor = (id:BiView) => BI_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? BI_GROUPS[0]
export const dsGroupFor = (id:DsView) => DS_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? DS_GROUPS[0]
