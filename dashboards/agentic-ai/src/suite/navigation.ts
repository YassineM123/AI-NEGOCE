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
export type SuiteModule = "bi" | "ds" | "agent"
export const isDsView = (value:unknown): value is DsView =>
  typeof value==="string" && DS_GROUPS.some(group=>group.views.some(view=>view.id===value))
export const biGroupFor = (id:BiView) => BI_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? BI_GROUPS[0]
export const dsGroupFor = (id:DsView) => DS_GROUPS.find(g=>g.views.some(v=>v.id===id)) ?? DS_GROUPS[0]
