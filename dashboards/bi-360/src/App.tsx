import React, { useCallback, useEffect, useRef, useState } from "react"
import { comparisonText, previousRange, compatibleSnapshots, metricDefinitions, metricValue, } from "./comparison"
import { analyticsOverviewSchema, type AnalyticsOverview } from "../../../shared/contracts/analytics-platform"
import { KpiInsightCard, type KpiInsightDetail, type KpiInsightSeriesPoint } from "../../../src/features/bi-360/KpiInsightCard"
import { CSV_MIME, toCsv } from "../../agentic-ai/src/suite/csv"

type SharedFilters = { agency: string; from: string; to: string }
type PortalState = { connected: boolean; filters: SharedFilters; revision: number }
type Tab = "cockpit" | "sales" | "clients" | "articles" | "margin" | "orders" | "purchases" | "suppliers" | "stock" | "finance" | "cash" | "forecast" | "quality" | "coverage" | "catalog"
type PendingRequest = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }
type ModuleData = Record<string, unknown> & { status?: string; reason?: string }
const DEFAULT_FILTERS: SharedFilters = { agency: "all", from: "2026-10-01", to: "2026-12-31" }
const TABS: Array<{ id: Tab; label: string; group: string }> = [
  { id: "cockpit", label: "Cockpit Direction", group: "Pilotage" },
  { id: "sales", label: "Ventes & Clients", group: "Analyse commerciale" },
  { id: "clients", label: "Clients", group: "Analyse commerciale" },
  { id: "articles", label: "Articles & familles", group: "Analyse commerciale" },
  { id: "margin", label: "Rentabilité", group: "Analyse commerciale" },
  { id: "orders", label: "Commandes & devis", group: "Analyse commerciale" },
  { id: "finance", label: "Finances & Créances", group: "Finance" },
  { id: "cash", label: "Encaissements", group: "Finance" },
  { id: "purchases", label: "Achats & Fournisseurs", group: "Approvisionnement" },
  { id: "suppliers", label: "Fournisseurs", group: "Approvisionnement" },
  { id: "stock", label: "Stocks & Appro", group: "Approvisionnement" },
  { id: "forecast", label: "Prévisions", group: "Analyse complémentaire" },
  { id: "quality", label: "Qualité & Sources", group: "Validation" },
  { id: "coverage", label: "Couverture", group: "Validation" },
  { id: "catalog", label: "Catalogue des KPI", group: "Validation" },
]
const AGENTS = [
  { id: "revenue", label: "Revenue Growth", description: "Clients, ventes et opportunités" },
  { id: "finance", label: "Financial Strategy", description: "Créances et risques financiers" },
  { id: "supply", label: "Supply Chain Intelligence", description: "Stock, achats et approvisionnement" },
  { id: "strategy", label: "Business Strategy", description: "Scénarios et arbitrages" },
] as const
const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "N/D" :
  value.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + " TND"
const integer = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "N/D" : Math.round(value).toLocaleString("fr-FR")
const percent = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "N/D" :
  value.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %"
const dateRange = (filters: SharedFilters) => filters.from + " → " + filters.to
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const asModule = (value: unknown): ModuleData | null => isRecord(value) ? value as ModuleData : null
const moduleNumber = (value: ModuleData | null, key: string): number | null => {
  const candidate = value?.[key]
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : null
}
const moduleText = (value: ModuleData | null, key: string): string | null => {
  const candidate = value?.[key]
  return typeof candidate === "string" ? candidate : null
}
const moduleArray = <T,>(value: ModuleData | null, key: string): T[] => {
  const candidate = value?.[key]
  return Array.isArray(candidate) ? candidate as T[] : []
}
interface MetricCardProps {
  title: string; value: string; subtitle?: string; formula: string; analysis: string
  comparison?: string | null; period: string; source: string
  details?: KpiInsightDetail[]; series?: KpiInsightSeriesPoint[]
}
const MetricCard: React.FC<MetricCardProps> = (props) => (
  <KpiInsightCard title={props.title} value={props.value} formula={props.formula} analysis={props.analysis}
    comparison={props.comparison} period={props.period} source={props.source} details={props.details} series={props.series}>
    <div className="bi-kpi-card-header">
      <div className="bi-kpi-title">{props.title}</div>
      <div className="bi-shared-metric-value">{props.value}</div>
      {props.subtitle ? <div className="bi-shared-metric-subtitle">{props.subtitle}</div> : null}
    </div>
  </KpiInsightCard>
)
function DownloadButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button className="bi-shared-button bi-shared-button-secondary" type="button" onClick={onClick}>{label}</button>
}

export default function App() {
  const embedded = window.parent !== window
  const redirecting = useRef(false)
  useEffect(() => {
    if (embedded || redirecting.current) return
    redirecting.current = true
    // On its internal dev port (8461) the portal is another origin: redirect there, not to ourselves.
    const destination = new URL("/", import.meta.env.VITE_PORTAL_ORIGIN || window.location.origin)
    destination.searchParams.set("openPlatform", "bi")
    window.location.replace(destination.toString())
  }, [embedded])
  const [portal, setPortal] = useState<PortalState>({ connected: false, filters: DEFAULT_FILTERS, revision: 0 })
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [activeTab, setActiveTab] = useState<Tab>("cockpit")
  const [query, setQuery] = useState("")
  const [tableQuery, setTableQuery] = useState("")
  const [comparisonDates, setComparisonDates] = useState(() => previousRange(DEFAULT_FILTERS.from, DEFAULT_FILTERS.to))
  const [comparison, setComparison] = useState<{ aId: string; b: AnalyticsOverview; from: string; to: string } | null>(null)
  const [compareBusy, setCompareBusy] = useState(false)
  const [compareError, setCompareError] = useState("")
  const comparisonSequence = useRef(0)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const pending = useRef(new Map<string, PendingRequest>())
  const requestCounter = useRef(0)
  const requestRevision = useRef(0)

  const requestParent = useCallback((operation: "overview", filters?: SharedFilters): Promise<unknown> => {
    if (!embedded || !portal.connected) return Promise.reject(new Error("Connectez la session centrale du Command Center."))
    const id = "req-" + (++requestCounter.current)
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.current.delete(id)
        reject(new Error("La source analytique commune ne répond pas."))
      }, 15000)
      pending.current.set(id, { resolve, reject, timer })
      window.parent.postMessage({ type: "AI_NEGOCE_BRIDGE_REQUEST", id, operation, ...(filters ? { filters } : {}) }, window.location.origin)
    })
  }, [embedded, portal.connected])

  useEffect(() => {
    if (!embedded) return
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || !isRecord(event.data)) return
      const message = event.data
      if (message.type === "AI_NEGOCE_BRIDGE_STATE") {
        if (!Number.isSafeInteger(message.revision) || (message.revision as number) < portal.revision) return
        const incoming = message.filters
        if (!isRecord(incoming) || typeof incoming.agency !== "string" ||
            typeof incoming.from !== "string" || typeof incoming.to !== "string") return
        setPortal({ connected: message.connected === true, revision: message.revision as number,
          filters: { agency: incoming.agency, from: incoming.from, to: incoming.to } })
      } else if (message.type === "AI_NEGOCE_BRIDGE_RESPONSE" && typeof message.id === "string") {
        const item = pending.current.get(message.id)
        if (!item) return
        pending.current.delete(message.id)
        window.clearTimeout(item.timer)
        if (message.error) item.reject(new Error(String(message.error)))
        else item.resolve(message.data)
      }
    }
    window.addEventListener("message", onMessage)
    window.parent.postMessage({ type: "AI_NEGOCE_BRIDGE_READY" }, window.location.origin)
    return () => {
      window.removeEventListener("message", onMessage)
      for (const item of pending.current.values()) {
        window.clearTimeout(item.timer)
        item.reject(new Error("La plateforme BI 360 a été fermée."))
      }
      pending.current.clear()
    }
  }, [embedded, portal.revision])

  useEffect(() => {
    if (!embedded || !portal.connected) {
      setOverview(null); setLoading(false); setError("")
      return
    }
    const currentRequest = ++requestRevision.current
    setLoading(true); setError("")
    requestParent("overview")
      .then((raw) => {
        if (currentRequest !== requestRevision.current) return
        const parsed = analyticsOverviewSchema.safeParse(raw)
        if (!parsed.success) throw new Error("Le contrat du snapshot BI partagé est invalide.")
        setOverview(parsed.data)
      })
      .catch((reason: unknown) => {
        if (currentRequest !== requestRevision.current) return
        setOverview(null)
        setError(reason instanceof Error ? reason.message : "Impossible de charger le snapshot partagé.")
      })
      .finally(() => { if (currentRequest === requestRevision.current) setLoading(false) })
  }, [embedded, portal.connected, portal.revision, portal.filters, refresh, requestParent])

  useEffect(() => {
    comparisonSequence.current++
    setComparison(null); setCompareBusy(false); setCompareError("")
    setComparisonDates(previousRange(portal.filters.from, portal.filters.to))
  }, [portal.revision, portal.filters.agency, portal.filters.from, portal.filters.to, portal.connected, refresh])
  const compareOverview = overview && comparison?.aId === overview.snapshotId && compatibleSnapshots(overview, comparison.b) ? comparison.b : null
  const applyComparison = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!overview || loading || !portal.connected) return
    const { from, to } = comparisonDates
    if (!from || !to || from > to || to > overview.snapshot.asOf) {
      setCompareError("Choisissez une période B valide, au plus tard à la date d’arrêté de la source.")
      return
    }
    const sequence = ++comparisonSequence.current
    setCompareBusy(true); setCompareError(""); setComparison(null)
    try {
      const raw = await requestParent("overview", { agency: portal.filters.agency, from, to })
      if (sequence !== comparisonSequence.current) return
      const parsed = analyticsOverviewSchema.safeParse(raw)
      if (!parsed.success || !compatibleSnapshots(overview, parsed.data)) {
        throw new Error("Les deux périodes ne proviennent pas de la même révision autorisée. Actualisez la vue.")
      }
      setComparison({ aId: overview.snapshotId, b: parsed.data, from, to })
    } catch (reason) {
      if (sequence === comparisonSequence.current) setCompareError(reason instanceof Error ? reason.message : "Comparaison indisponible.")
    } finally {
      if (sequence === comparisonSequence.current) setCompareBusy(false)
    }
  }
  const navigateTab = (tab: Tab) => { setActiveTab(tab); setTableQuery(""); setQuery("") }
  const matching = (values: Array<string | number>) => values.join(" ").toLocaleLowerCase("fr").includes(tableQuery.trim().toLocaleLowerCase("fr"))
  const insights = overview?.insights
  const bi = overview?.bi.data
  const ds = overview?.dataScience.analysis
  const source = overview?.snapshot.source ?? "API analytique commune"
  const period = dateRange(portal.filters)
  const modules = insights?.modules as unknown as Record<string, unknown> | undefined
  const articles = asModule(modules?.articles)
  const purchases = asModule(modules?.purchases)
  const margin = asModule(modules?.margin)
  const stock = asModule(modules?.stock)
  const receivables = asModule(modules?.receivables)
  const debtPortfolio = asModule(modules?.debtPortfolio)
  const cash = asModule(modules?.cash)
  const purchaseReason = purchases?.reason ?? "Les factures fournisseurs reliées ne sont pas disponibles dans ce snapshot."
  const marginReason = margin?.reason ?? "Les coûts historiques nécessaires au calcul de marge ne sont pas disponibles."
  const stockReason = stock?.reason ?? "La valorisation du stock n'est pas disponible pour cette période ou cette source."
  const financeReason = receivables?.reason ?? "Les échéances détaillées ne sont pas disponibles pour cette source."
  const purchaseObserved = purchases?.status === "observed"
  const marginObserved = margin?.status === "observed"
  const stockObserved = stock?.status === "observed_current_snapshot"
  const receivablesObserved = receivables?.status === "observed"
  const debtPortfolioObserved = debtPortfolio?.status === "observed_current_snapshot"
  const cashObserved = cash?.status === "observed"
  const detailsBase: KpiInsightDetail[] = [
    { label: "Agence", value: portal.filters.agency === "all" ? "Toutes les agences autorisées" : portal.filters.agency },
    { label: "Période", value: period }, { label: "Arrêté source", value: overview?.snapshot.asOf ?? "N/D" },
    { label: "Snapshot", value: overview?.snapshotId ?? "N/D" },
    { label: "Révision PostgreSQL", value: String(overview?.snapshot.revision ?? "N/D") },
  ]
  const card = (title: string, value: string, formula: string, analysis: string,
    details: KpiInsightDetail[] = [], series: KpiInsightSeriesPoint[] = [], comparison?: string | null) => (
    <MetricCard key={title} title={title} value={value} formula={formula} analysis={analysis}
      details={[...detailsBase, ...details, ...(compareOverview ? [{ label: "Snapshot B", value: compareOverview.snapshotId }, {label:"Période B",value:comparisonDates.from+" → "+comparisonDates.to}] : [])]} series={series}
      comparison={compareOverview && overview ? comparisonText(title, overview, compareOverview) : comparison}
      subtitle={compareOverview && overview ? comparisonText(title, overview, compareOverview) : undefined} period={period} source={source} />
  )
  const unavailable = (title: string, reason: string) =>
    card(title, "N/D", "Non calculable avec les champs actuellement disponibles.",
      reason + " Aucun chiffre de substitution n'est utilisé.", [{ label: "Couverture", value: "Non disponible" }])
  const moneyDetails: KpiInsightDetail[] = [{ label: "Devise", value: "TND" }, { label: "Base", value: "Ventes postées nettes HT" }]
  const trendSeries: KpiInsightSeriesPoint[] = (insights?.months ?? []).slice(-12).map((item) => ({
    label: item.month, value: item.revenue, formattedValue: money(item.revenue),
  }))
  const topCustomers = insights?.topCustomers ?? []
  const articleRows = moduleArray<{ id: string; label: string; family: string; revenue: number; quantity: number | null; documents: number; marginPercent: number | null }>(articles, "topProducts")
  const cashMonths = moduleArray<{month:string;amount:number;count:number}>(cash,"months")
  const totalSalesRows = insights?.summary.salesRows ?? 0
  const knownCostRows = insights?.coverage.costKnownRows ?? 0
  const missingCostRows = insights?.coverage.costMissingRows ?? bi?.missingCostRecords ?? 0
  const costCoverage = totalSalesRows > 0 ? (knownCostRows / totalSalesRows) * 100 : null
  const purchaseSuppliers = moduleArray<{ id: string; label: string; amount: number; documents: number; sharePercent: number | null }>(purchases, "topSuppliers")
  const marginFamilies = moduleArray<{ family: string; revenue: number; margin: number; marginPercent: number | null; missingCostRows: number }>(margin, "byFamily")
  const stockBelow = moduleArray<{ reference: string; product: string; agency: string; quantity: number; reorderPoint: number }>(stock, "toReorder")
  const debtBuckets = moduleArray<{ label: string; amount: number; documents: number }>(receivables, "buckets")
  const forecast = ds?.forecast
  const skuDemand = ds?.skuDemand

  const openAgent = (agent: string, objective?: string) => {
    if (!embedded || !portal.connected) return
    window.parent.postMessage({ type: "AI_NEGOCE_BRIDGE_OPEN_AGENT", agent, ...(objective ? { objective } : {}) }, window.location.origin)
  }
  const openDataScience = () => {
    if (!embedded || !portal.connected) return
    window.parent.postMessage({ type: "AI_NEGOCE_BRIDGE_OPEN_PLATFORM", platform: "ds" }, window.location.origin)
  }
  const exportJson = () => {
    if (!overview) return
    const content = JSON.stringify({
      reportType: "AI_NEGOCE_BI_360_SHARED_SNAPSHOT", readOnly: true, erpWrites: 0,
      contractVersion: overview.contractVersion, snapshotId: overview.snapshotId, generatedAt: overview.generatedAt,
      scope: overview.scope, snapshot: overview.snapshot, filters: overview.bi.data.filters,
      ...(compareOverview ? { comparison: { snapshotId: compareOverview.snapshotId, filters: compareOverview.bi.data.filters, bi: compareOverview.bi.data, insights: compareOverview.insights??null } } : {}),
      bi: overview.bi.data, insights: overview.insights ?? null,
      dataScience: overview.dataScience.analysis ?? null, warnings: overview.warnings,
    }, null, 2)
    download("ai-negoce-bi-" + overview.snapshotId + ".json", "application/json;charset=utf-8", content)
  }
  const exportCsv = () => {
    if (!overview || !bi) return
    // null is written "N/D" by the shared writer: a missing value is never exported as zero.
    const rows: Array<Array<string | number | null>> = [
      ["snapshotId","agency","from","to","metric","value","unit","source"],
      [overview.snapshotId,portal.filters.agency,portal.filters.from,portal.filters.to,"revenue_ht",bi.revenue,"TND",source],
      [overview.snapshotId,portal.filters.agency,portal.filters.from,portal.filters.to,"gross_margin",bi.marginCoverage==="none"?null:bi.grossMargin,"TND",source],
      [overview.snapshotId,portal.filters.agency,portal.filters.from,portal.filters.to,"receivables_of_invoices_issued_in_period",insights?.coverage.receivablesAvailable===false?null:bi.receivables,"TND",source],
      [overview.snapshotId,portal.filters.agency,portal.filters.from,portal.filters.to,"customers",insights?.summary.customerCount??null,"count",source],
      [overview.snapshotId,portal.filters.agency,portal.filters.from,portal.filters.to,"missing_cost_rows",bi.missingCostRecords,"rows",source],
    ]
    // Shared writer of the suite: one CRLF-terminated line per record, UTF-8 byte order mark,
    // quoted cells and neutralised formulas.
    download("ai-negoce-bi-" + overview.snapshotId + ".csv", CSV_MIME, toCsv(rows))
  }

  const renderCockpit = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {card("Chiffre d'affaires HT", money(bi?.revenue), "Somme des ventes postées nettes HT sur le périmètre autorisé.",
          "Ventes postées, avoirs inclus, avec les mêmes filtres agence/période que Data Science et les agents.", moneyDetails, trendSeries)}
        {card(bi?.marginCoverage==="partial"?"Marge sur coûts connus":"Marge brute",bi?.marginCoverage==="none"?"N/D":money(bi?.grossMargin),
          "CA HT des lignes à coût connu − coûts de ces mêmes lignes.",
          bi?.marginCoverage==="complete"?"La couverture des coûts est complète pour les lignes de vente du snapshot.":
            bi?.marginCoverage==="partial"?"La marge ne couvre que les lignes dont le coût est connu; elle ne représente pas la marge totale de toutes les ventes.":
            "Aucun coût exploitable : la marge n'est pas calculable.",
          [{label:"Couverture des coûts",value:bi?.marginCoverage??"N/D"}],trendSeries)}
        {card("Taux de marge",bi?.marginCoverage==="partial"?"N/D":percent(bi?.grossMarginPercent),
          "(Marge brute ÷ chiffre d'affaires HT) × 100.",
          bi?.marginCoverage==="partial"?"Le taux global n'est pas publié car les coûts sont partiellement manquants.":"Le taux est publié uniquement lorsque la couverture des coûts permet le calcul.",
          [{label:"Couverture",value:bi?.marginCoverage??"N/D"}])}
        {card("Créances clients",insights?.coverage.receivablesAvailable===false?"N/D":money(bi?.receivables),
          "Encours ouvert sur les factures émises dans la période, arrêté à la date source.",
          insights?.coverage.receivablesAvailable===false?financeReason:"Encours issu des factures ouvertes, dans le périmètre d'agence et à la date d'arrêté.",
          [{label:"Créances échues",value:insights?.coverage.receivablesAvailable===false?"N/D":money(bi?.overdue)}],
          debtBuckets.map((b)=>({label:b.label,value:b.amount,formattedValue:money(b.amount)})))}
        {card("Valorisation du stock",insights?.coverage.inventoryValuationAvailable===false?"N/D":money(bi?.inventoryValue),
          "Somme des quantités en stock × coût unitaire connu à la date d'arrêté.",
          insights?.coverage.inventoryValuationAvailable===false?stockReason:"La valeur de stock est une position courante à la date d'arrêté, pas une reconstruction historique.",
          [{label:"Arrêté stock",value:overview?.snapshot.asOf??"N/D"}])}
        {card("Documents de vente",integer(insights?.summary.documentCount),"Nombre de factures distinctes postées dans la période.",
          "Les lignes sont regroupées par identifiant de facture pour éviter le double comptage.",
          [{label:"Lignes de vente",value:integer(insights?.summary.salesRows)}])}
        {card("Clients distincts",integer(insights?.summary.customerCount),"Nombre de clients distincts présents dans les ventes postées.",
          "Le regroupement utilise l'identifiant client et conserve la séparation par agence.",
          [{label:"Date de référence récence",value:insights?.referenceDate??"N/D"}])}
        {card("Concentration Top 5",percent(insights?.summary.topFiveSharePercent),"(CA des cinq premiers clients ÷ CA total) × 100.",
          "Mesure la part du chiffre d'affaires réalisée par les cinq principaux clients.",
          [{label:"Classement clients",value:integer(topCustomers.length)}])}
      </div>
      <div className="bi-shared-two-columns">
        <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Évolution du chiffre d'affaires</h2><span>12 derniers mois · TND</span></div><TrendChart months={insights?.months??[]} /></section>
        <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Principaux clients</h2><span>Ventes postées nettes HT</span></div><CustomerTable customers={topCustomers.filter(row=>matching([row.id,row.name])).slice(0,5)} /></section>
      </div>
    </>
  )
  const renderSales = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {card("Chiffre d'affaires HT",money(bi?.revenue),"Somme des ventes postées nettes HT.","Ventes postées de la période sélectionnée, avoirs inclus.",moneyDetails,trendSeries)}
        {card("Factures distinctes",integer(insights?.summary.documentCount),"Nombre d'identifiants de facture uniques.","Le nombre de factures est distinct du nombre de lignes de vente.")}
        {card("Clients actifs",integer(insights?.summary.customerCount),"Clients distincts avec au moins une vente postée.","Un client est actif s'il apparaît dans les ventes postées du périmètre.")}
        {card("Variation mensuelle",percent(insights?.summary.monthlyChangePercent),"Variation entre les deux derniers mois consécutifs clôturés.","Aucune variation n'est publiée si les deux mois ne sont pas consécutifs ou clôturés.")}
        {card("Concentration Top 5",percent(insights?.summary.topFiveSharePercent),"Part du CA HT attribuable aux cinq premiers clients.","Une concentration élevée signale une dépendance commerciale à surveiller.")}
      </div>
      <div className="bi-shared-two-columns">
        <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Historique mensuel</h2><span>Source analytique commune</span></div><TrendChart months={insights?.months??[]} /></section>
        <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Classement clients</h2><span>Top 10</span></div><CustomerTable customers={topCustomers.filter(row=>matching([row.id,row.name]))} /></section>
      </div>
    </>
  )
  const renderMargin = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {card("Marge brute",bi?.marginCoverage==="none"?"N/D":money(bi?.grossMargin),"CA HT des lignes à coût connu − coûts des mêmes lignes.",
          bi?.marginCoverage==="partial"?"Marge partielle : seules les lignes avec coût connu sont incluses.":bi?.marginCoverage==="complete"?"Tous les coûts du périmètre sont connus.":"Les coûts ne sont pas disponibles.",
          [{label:"Couverture",value:bi?.marginCoverage??"N/D"}])}
        {card("Taux de marge",bi?.marginCoverage==="partial"?"N/D":percent(bi?.grossMarginPercent),"(Marge brute ÷ CA HT) × 100.","Le taux global n'est publié que si la couverture des coûts est complète.")}
        {card("Lignes avec coût connu",integer(knownCostRows),"Nombre de lignes de vente dont le coût est renseigné.","La couverture est calculée sur les lignes source, sans extrapolation.",
          [{label:"Lignes sans coût",value:integer(missingCostRows)}])}
        {card("Couverture des coûts",percent(costCoverage),"(Lignes avec coût connu ÷ lignes de vente) × 100.","Mesure la complétude des coûts, pas la qualité du coût unitaire.")}
        {marginObserved?card("Familles analysées",integer(marginFamilies.length),"Nombre de familles présentes dans le calcul de marge.","Les marges par famille ne couvrent que les lignes dont le coût est connu.",
          marginFamilies.slice(0,6).map((f)=>({label:f.family,value:money(f.margin)}))):unavailable("Analyse de marge par famille",marginReason)}
      </div>
      {marginObserved?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Marge par famille</h2><span>Coûts connus uniquement</span></div>
        <div className="bi-shared-table-wrap"><table><thead><tr><th>Famille</th><th>CA HT</th><th>Marge calculée</th><th>Taux</th><th>Coûts manquants</th></tr></thead><tbody>
          {marginFamilies.filter(row=>matching([row.family])).map((row)=><tr key={row.family}><td>{row.family}</td><td>{money(row.revenue)}</td><td>{money(row.margin)}</td><td>{percent(row.marginPercent)}</td><td>{integer(row.missingCostRows)}</td></tr>)}
        </tbody></table></div></section>:null}
    </>
  )
  const renderPurchases = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {purchaseObserved?card("Achats fournisseurs HT",money(moduleNumber(purchases,"invoiceAmount")),
          "Somme des factures fournisseurs reliées à des commandes, non annulées, sur la période.",
          "Montant des factures documentées, pas les paiements bancaires.",[{label:"Factures reliées",value:integer(moduleNumber(purchases,"invoiceCount"))}]):unavailable("Achats fournisseurs HT",purchaseReason)}
        {purchaseObserved?card("Fournisseurs actifs",integer(moduleNumber(purchases,"supplierCount")),"Fournisseurs avec au moins une facture reliée.","Le classement repose sur les documents fournisseurs du snapshot."):unavailable("Fournisseurs actifs",purchaseReason)}
        {purchaseObserved?card("Commandes documentées",integer(moduleNumber(purchases,"orderCount")),"Bons de commande présents dans les lignes d'approvisionnement reliées.","Ce nombre n'est pas assimilé à une livraison physique."):unavailable("Commandes documentées",purchaseReason)}
        {purchaseObserved?card("Délai commande → facture",moduleNumber(purchases,"averageOrderToInvoiceDays")===null?"N/D":integer(moduleNumber(purchases,"averageOrderToInvoiceDays"))+" jours",
          "Moyenne du délai entre date de commande et date de facture fournisseur.","Ce délai documentaire n'est pas un délai de livraison ou OTIF."):unavailable("Délai commande → facture",purchaseReason)}
      </div>
      {purchaseObserved?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Principaux fournisseurs</h2><span>Factures reliées</span></div>
        <div className="bi-shared-table-wrap"><table><thead><tr><th>Fournisseur</th><th>Montant</th><th>Documents</th><th>Part</th></tr></thead><tbody>
          {purchaseSuppliers.filter(row=>matching([row.id,row.label])).slice(0,10).map((row)=><tr key={row.id}><td>{row.label}</td><td>{money(row.amount)}</td><td>{integer(row.documents)}</td><td>{percent(row.sharePercent)}</td></tr>)}
        </tbody></table></div></section>:<p className="bi-shared-notice">{purchaseReason}</p>}
    </>
  )
  const renderStock = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {stockObserved?card("Valorisation du stock",money(moduleNumber(stock,"totalValue")),"Somme des quantités × coût unitaire connu à la date d'arrêté.",
          "Le stock est une photo au "+String(moduleText(stock,"asOf")??overview?.snapshot.asOf)+"; aucune position historique n'est reconstruite.",
          [{label:"Positions",value:integer(moduleNumber(stock,"positions"))}]):unavailable("Valorisation du stock",stockReason)}
        {stockObserved?card("Alertes réapprovisionnement",integer(moduleNumber(stock,"belowReorder")),"Références sous leur seuil de réapprovisionnement configuré.","Les alertes utilisent les seuils documentés de la source."):unavailable("Alertes réapprovisionnement",stockReason)}
        {ds?.inventory.status==="observed_current_snapshot"?card("Positions suivies",integer(ds.inventory.positions),"Nombre de positions de stock dans le périmètre.","La position est disponible uniquement si la période inclut la date d'arrêté."):
          unavailable("Positions suivies",ds?.inventory.status==="not_available"?"La source ne fournit pas de positions de stock exploitables.":stockReason)}
      </div>
      {stockObserved?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Références à réapprovisionner</h2><span>Stock inférieur au seuil source</span></div>
        <div className="bi-shared-table-wrap"><table><thead><tr><th>Référence</th><th>Produit</th><th>Agence</th><th>Stock</th><th>Seuil</th></tr></thead><tbody>
          {stockBelow.filter(row=>matching([row.reference,row.product,row.agency])).slice(0,12).map((row)=><tr key={row.reference+row.agency}><td>{row.reference}</td><td>{row.product}</td><td>{row.agency}</td><td>{integer(row.quantity)}</td><td>{integer(row.reorderPoint)}</td></tr>)}
        </tbody></table></div></section>:<p className="bi-shared-notice">{stockReason}</p>}
    </>
  )
  const renderFinance = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {receivablesObserved?card("Créances sur la période",money(moduleNumber(receivables,"outstanding")),"Encours ouvert des factures émises dans la période, arrêté à la date source.",
          "Cette cohorte n'est pas une photographie historique des soldes à la fin de la période.",[{label:"Documents",value:integer(moduleNumber(receivables,"documents"))}]):unavailable("Créances sur la période",financeReason)}
        {receivablesObserved?card("Créances échues",money(moduleNumber(receivables,"overdue")),"Soldes ouverts dont l'échéance est antérieure à la date d'arrêté.","Les tranches d'ancienneté sont calculées à la date d'arrêté."):unavailable("Créances échues",financeReason)}
        {debtPortfolioObserved?card("Part échue du portefeuille",percent(moduleNumber(debtPortfolio,"overduePercent")),"(Créances échues ÷ encours ouvert à l'arrêté) × 100.","Le portefeuille est une photographie à l'arrêté source."):
          unavailable("Part échue du portefeuille",debtPortfolio?.reason??"La photographie du portefeuille n'est pas disponible.")}
        {cashObserved?card("Encaissements enregistrés",money(moduleNumber(cash,"total")),"Somme des événements d'encaissement client documentés dans la période.",
          "Les encaissements enregistrés ne constituent pas une preuve de rapprochement bancaire.",[{label:"Événements",value:integer(moduleNumber(cash,"count"))}]):unavailable("Encaissements enregistrés",cash?.reason??"L'historique des encaissements n'est pas fourni.")}
      </div>
      {receivablesObserved?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Balance âgée</h2><span>Échéances à la date d'arrêté</span></div>
        <div className="bi-shared-table-wrap"><table><thead><tr><th>Tranche</th><th>Montant</th><th>Documents</th></tr></thead><tbody>
          {debtBuckets.filter(row=>matching([row.label])).map((row)=><tr key={row.label}><td>{row.label}</td><td>{money(row.amount)}</td><td>{integer(row.documents)}</td></tr>)}
        </tbody></table></div></section>:<p className="bi-shared-notice">{financeReason}</p>}
    </>
  )
  const renderForecast = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {forecast?card("Statut du modèle CA",forecast.status==="backtested_pilot"?"Pilote backtesté":forecast.status==="rejected_backtest"?"Backtest rejeté":"Historique insuffisant",
          "État de validation calculé par le moteur Data Science partagé.","Le modèle n'est pas homologué en production et ne déclenche aucune action autonome.",
          [{label:"Version",value:forecast.modelVersion},{label:"Entraînement jusqu'au",value:forecast.trainedThrough??"N/D"}]):
          unavailable("Statut du modèle CA","Le service Data Science n'est pas disponible pour ce rôle ou ce snapshot.")}
        {forecast?card("WAPE du backtest",forecast.backtest.wape===null?"N/D":forecast.backtest.wape.toFixed(3),
          "Erreur absolue pondérée du backtest, dans l'unité de ratio fournie par le modèle.","WAPE est une métrique de validation, pas une garantie future.",
          [{label:"Seuil du pilote",value:forecast.backtest.thresholdWape.toFixed(3)}]):unavailable("WAPE du backtest","Aucune métrique de validation n'est fournie.")}
        {forecast?card("Mois d'entraînement",integer(forecast.trainingMonths),"Nombre de mois historiques utilisés par le modèle.","La quantité d'historique contextualise le résultat du backtest."):
          unavailable("Mois d'entraînement","Aucun historique de modèle disponible.")}
        {skuDemand?card("Prévisions SKU backtestées",integer(skuDemand.backtested),"Prévisions de demande ayant passé le backtest pilote.",
          "Les modèles SKU restent pilotes et ne déclenchent pas de commandes.",[{label:"Produits évalués",value:integer(skuDemand.evaluated)}]):
          unavailable("Prévisions SKU backtestées","Les résultats de demande SKU ne sont pas disponibles.")}
      </div>
      {forecast?.predictions.length?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Projection CA · pilote</h2><span>Intervalle bas / haut · TND</span></div>
        <div className="bi-shared-table-wrap"><table><thead><tr><th>Mois</th><th>Projection</th><th>Intervalle bas</th><th>Intervalle haut</th></tr></thead><tbody>
          {forecast.predictions.map((row)=><tr key={row.month}><td>{row.month}</td><td>{money(row.revenueTnd)}</td><td>{money(row.lowerTnd)}</td><td>{money(row.upperTnd)}</td></tr>)}
        </tbody></table></div></section>:<p className="bi-shared-notice">Aucune projection CA n'est affichée : l'historique ou le backtest n'est pas admissible.</p>}
    </>
  )
  const renderQuality = () => (
    <>
      <div className="bi-shared-kpi-grid">
        {card("Lignes de vente analysées",integer(bi?.recordCount),"Nombre de lignes de vente du snapshot.","Le périmètre et la date d'arrêté sont indiqués dans la provenance.",
          [{label:"Factures distinctes",value:integer(insights?.summary.documentCount)}])}
        {card("Coûts manquants",integer(bi?.missingCostRecords),"Nombre de lignes de vente sans coût connu.","Les lignes sans coût ne sont pas utilisées pour fabriquer une marge.",
          [{label:"Lignes avec coût",value:integer(knownCostRows)}])}
        {card("Couverture des coûts",percent(costCoverage),"(Lignes avec coût connu ÷ lignes analysées) × 100.","La couverture décrit la complétude des coûts fournis par la source.")}
        {card("Modèles certifiés","0","Nombre de modèles homologués en production.","Le contrat partagé confirme qu'aucun modèle Data Science n'est homologué.",
          [{label:"Model serving vérifié",value:overview?.dataScience.modelServingVerified?"Oui":"Non"}])}
      </div>
      <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Provenance et couverture</h2><span>Snapshot gouverné</span></div>
        <dl className="bi-shared-provenance">
          <div><dt>Source</dt><dd>{overview?.snapshot.source}</dd></div><div><dt>Type de source</dt><dd>{overview?.snapshot.sourceKind}</dd></div>
          <div><dt>Stockage</dt><dd>{overview?.snapshot.storage??"N/D"}</dd></div><div><dt>Révision</dt><dd>{overview?.snapshot.revision??"N/D"}</dd></div>
          <div><dt>Date d'arrêté</dt><dd>{overview?.snapshot.asOf}</dd></div><div><dt>Snapshot ID</dt><dd>{overview?.snapshotId}</dd></div>
          <div><dt>Couverture marge</dt><dd>{bi?.marginCoverage}</dd></div><div><dt>Rapprochement ERP LAI</dt><dd>Non homologué</dd></div>
        </dl>
        <ul className="bi-shared-warning-list">{(overview?.warnings??[]).concat(insights?.warnings??[]).slice(0,8).map((warning,index)=><li key={index}>{warning}</li>)}</ul>
      </section>
    </>
  )
  const renderClients = () => <>
    <div className="bi-shared-kpi-grid">
      {card("Clients actifs",integer(insights?.summary.customerCount),"Clients distincts ayant acheté sur la période.","Données autorisées du journal de ventes.")}
      {card("Concentration Top 5",percent(insights?.summary.topFiveSharePercent),"Part du CA HT des cinq principaux clients.","Le classement ne représente pas toute la base client.")}
      {card("Panier moyen HT",money(insights?.summary.documentCount && bi ? bi.revenue/insights.summary.documentCount : null),"CA HT / nombre de factures distinctes.","Montants TND de la période autorisée.")}
    </div>
    <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Classement clients</h2><span>Extrait du classement fourni par l’API</span></div>
      <CustomerTable customers={topCustomers.filter(row=>matching([row.id,row.name]))}/></section>
  </>
  const renderArticles = () => <>
    <div className="bi-shared-kpi-grid">
      {articles?.status==="observed"?card("Articles distincts",integer(moduleNumber(articles,"productCount")),"Nombre de produits distincts dans les ventes postées.","La liste ci-dessous est limitée au classement fourni par l’API."):unavailable("Articles distincts",articles?.reason??"Source articles indisponible.")}
    </div>
    {articles?.status==="observed"?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Principaux articles</h2><span>Top 15 · données autorisées</span></div>
      <div className="bi-shared-table-wrap"><table><thead><tr><th>Article</th><th>Famille</th><th>CA HT</th><th>Quantité</th><th>Factures</th><th>Taux de marge</th></tr></thead><tbody>
        {articleRows.filter(row=>matching([row.id,row.label,row.family])).map(row=><tr key={row.id}><td>{row.label}</td><td>{row.family}</td><td>{money(row.revenue)}</td><td>{row.quantity??"N/D"}</td><td>{integer(row.documents)}</td><td>{percent(row.marginPercent)}</td></tr>)}
      </tbody></table></div></section>:null}
  </>
  const renderOrders = () => <section className="bi-shared-panel">
    <div className="bi-shared-panel-heading"><h2>Commandes & devis</h2><span>Source non disponible</span></div>
    <p className="bi-shared-notice">Le flux devis et commandes clients reliés aux factures n’est pas fourni par le contrat analytique actuel. Aucun taux de conversion n’est calculé. Données nécessaires : identifiants, dates, statuts, montants et liens vers les factures.</p>
  </section>
  const renderCash = () => <>
    <div className="bi-shared-kpi-grid">
      {cashObserved?card("Encaissements enregistrés",money(moduleNumber(cash,"total")),"Somme des encaissements clients documentés.","Ne constitue pas une preuve de rapprochement bancaire."):unavailable("Encaissements enregistrés",cash?.reason??"Historique indisponible.")}
      {cashObserved?card("Nombre d’encaissements",integer(moduleNumber(cash,"count")),"Nombre d’événements d’encaissement documentés.","Sur la période sélectionnée."):unavailable("Nombre d’encaissements","Historique indisponible.")}
    </div>
    <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Encaissements mensuels</h2><span>TND · source documentée</span></div>
      {cashMonths.length?<div className="bi-shared-table-wrap"><table><thead><tr><th>Mois</th><th>Montant</th><th>Événements</th></tr></thead><tbody>{cashMonths.filter(row=>matching([row.month])).map(row=><tr key={row.month}><td>{row.month}</td><td>{money(row.amount)}</td><td>{integer(row.count)}</td></tr>)}</tbody></table></div>:<p className="bi-shared-notice">Aucune série exploitable.</p>}
    </section>
  </>
  const renderSuppliers = () => <>
    {renderPurchases()}
    <p className="bi-shared-notice">Le délai commande–facture n’est pas un délai de livraison. OTIF et taux de réception restent N/D tant que les réceptions physiques ne sont pas disponibles.</p>
  </>
  const renderCoverage = () => <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Couverture des sources</h2><span>Snapshot partagé</span></div>
    <div className="bi-shared-table-wrap"><table><thead><tr><th>Domaine</th><th>Statut</th><th>Limite</th></tr></thead><tbody>
    {Object.entries(modules??{}).map(([key,val])=>{const module=asModule(val);return <tr key={key}><td>{key}</td><td>{module?.status??"N/D"}</td><td>{module?.reason??"Voir les définitions et la provenance."}</td></tr>})}
    </tbody></table></div>
    <p className="bi-shared-notice">Source : {source}. Rapprochement ERP LAI non homologué. Aucune donnée embarquée ni import CSV local dans cette version gouvernée.</p>
  </section>
  const renderCatalog = () => <section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Catalogue des KPI comparables</h2><span>Définitions et unités</span></div>
    <div className="bi-shared-table-wrap"><table><thead><tr><th>Indicateur</th><th>Unité</th><th>Valeur A</th><th>Valeur B</th></tr></thead><tbody>
      {metricDefinitions.filter(m=>matching([m.title,m.unit])).map(m=><tr key={m.title}><td>{m.title}</td><td>{m.unit}</td><td>{overview?metricValue(m,overview):"N/D"}</td><td>{compareOverview?metricValue(m,compareOverview):"N/D"}</td></tr>)}
    </tbody></table></div></section>
  const renderActiveTab = () => {
    switch (activeTab) {
      case "cockpit": return renderCockpit()
      case "sales": return renderSales()
      case "clients": return renderClients()
      case "articles": return renderArticles()
      case "orders": return renderOrders()
      case "cash": return renderCash()
      case "suppliers": return renderSuppliers()
      case "coverage": return renderCoverage()
      case "catalog": return renderCatalog()
      case "margin": return renderMargin()
      case "purchases": return renderPurchases()
      case "stock": return renderStock()
      case "finance": return renderFinance()
      case "forecast": return renderForecast()
      case "quality": return renderQuality()
    }
  }
  const statusLabel = overview?.snapshot.isSynthetic ? "Sandbox synthétique · lecture seule" :
    overview?.snapshot.source.includes("Database/extractions") ? "Extraits pseudonymisés · TND seul" : "Source sandbox · lecture seule"

  if (!embedded) return <main className="bi-shared-shell bi-shared-standalone"><section className="bi-shared-empty">
    <span className="bi-shared-eyebrow">AI-NÉGOCE · INTELLIGENCE SUITE</span><h1>BI 360 Enterprise</h1>
    <p>Redirection vers le Command Center pour ouvrir le BI 360 avec la session analytique commune.</p>
  </section></main>
  if (!portal.connected) return <main className="bi-shared-shell bi-shared-standalone"><section className="bi-shared-empty">
    <span className="bi-shared-eyebrow">AI-NÉGOCE · INTELLIGENCE SUITE</span><h1>BI 360 Enterprise</h1>
    <p>Connectez la session sandbox depuis le Command Center. Le jeton reste dans le portail central.</p>
  </section></main>

  return <main className="bi-shared-shell" data-platform-app="bi" data-platform-snapshot={overview?.snapshotId??""}>
    <header className="bi-shared-header"><div><span className="bi-shared-eyebrow">AI-NÉGOCE · INTELLIGENCE SUITE</span>
      <div className="bi-shared-title-row"><h1>BI 360 Enterprise</h1><span className="bi-shared-status">{statusLabel}</span></div>
      <p>Analyse commerciale, financière et logistique sur un snapshot partagé avec Data Science et les agents.</p>
    </div><div className="bi-shared-header-actions">
      <button className="bi-shared-button" type="button" onClick={()=>openAgent("director","Analyser les performances BI 360 sur "+portal.filters.agency+" du "+portal.filters.from+" au "+portal.filters.to)}>Analyser avec AI Director</button>
      <button className="bi-shared-button bi-shared-button-secondary" type="button" onClick={openDataScience}>Ouvrir Data Science</button>
      <DownloadButton label="Exporter rapport & preuves" onClick={exportJson}/>
      <DownloadButton label="Export KPI CSV" onClick={exportCsv}/>
      <DownloadButton label="Sources & statut" onClick={()=>setSourceOpen(true)}/>
      <button className="bi-shared-button bi-shared-button-secondary" type="button" disabled={loading} onClick={()=>setRefresh((n)=>n+1)}>Rafraîchir</button>
    </div></header>
    <section className="bi-shared-snapshot" data-insights-snapshot={overview?.snapshotId??""} aria-label="Snapshot BI partagé">
      <div><small>CA HT · TND</small><strong data-shared-kpi="revenue">{bi?bi.revenue.toFixed(3):"N/D"}</strong></div>
      <div><small>Créances · TND</small><strong data-shared-kpi="receivables">{bi&&insights?.coverage.receivablesAvailable!==false?bi.receivables.toFixed(3):"N/D"}</strong></div>
      <div><small>Agence</small><strong>{portal.filters.agency==="all"?"Toutes":portal.filters.agency}</strong></div>
      <div><small>Période</small><strong>{period}</strong></div><div><small>Snapshot</small><strong>{overview?.snapshotId??"N/D"}</strong></div>
      <div><small>Arrêté</small><strong>{overview?.snapshot.asOf??"N/D"}</strong></div>
    </section>
    {loading?<div className="bi-shared-loading" role="status">Chargement du snapshot analytique commun…</div>:null}
    {error?<div className="bi-shared-error" role="alert">{error}</div>:null}
    {overview?<><div className="bi-v6-workspace"><aside className="bi-v6-sidebar"><div className="bi-v6-brand">Modules d’analyse <small>BI Standard · V6</small></div>
      <label className="bi-v6-search">Rechercher un module<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Ventes, articles, stock…"/></label>
      <nav className="bi-shared-tabs" role="tablist" aria-label="Modules BI 360" aria-orientation="vertical">
      {TABS.filter(tab=>tab.label.toLocaleLowerCase("fr").includes(query.toLocaleLowerCase("fr"))).map((tab,index,items)=><React.Fragment key={tab.id}>
        {(index===0||items[index-1].group!==tab.group)&&<span className="bi-v6-group">{tab.group}</span>}
        <button type="button" role="tab" aria-selected={activeTab===tab.id} className={activeTab===tab.id?"active":""} onClick={()=>navigateTab(tab.id)}>{tab.label}</button>
      </React.Fragment>)}
      </nav></aside><div className="bi-v6-main">
      <section className="bi-shared-panel bi-v6-compare" aria-label="Comparaison A / B">
        <div className="bi-shared-panel-heading"><h2>Comparaison A / B</h2><span>Agence commune : {portal.filters.agency}</span></div>
        <p className="bi-v6-scope">A · {period} (filtres du portail) · B · période indépendante, même agence</p>
        <form onSubmit={applyComparison} className="bi-v6-controls">
          <label>Début B<input aria-label="Début B" type="date" required value={comparisonDates.from} onChange={e=>{comparisonSequence.current++;setCompareBusy(false);setComparisonDates(v=>({...v,from:e.target.value}));setComparison(null)}}/></label>
          <label>Fin B<input aria-label="Fin B" type="date" required value={comparisonDates.to} onChange={e=>{comparisonSequence.current++;setCompareBusy(false);setComparisonDates(v=>({...v,to:e.target.value}));setComparison(null)}}/></label>
          <button type="submit" className="bi-shared-button" disabled={compareBusy||loading}>{compareBusy?"Comparaison…":"Appliquer la comparaison"}</button>
          <button type="button" className="bi-shared-button bi-shared-button-secondary" disabled={compareBusy} onClick={()=>{setComparisonDates(previousRange(portal.filters.from,portal.filters.to));setComparison(null);setCompareError("")}}>Période précédente</button>
          <button type="button" className="bi-shared-button bi-shared-button-secondary" disabled={compareBusy} onClick={()=>{setComparison(null);setCompareError("")}}>Effacer B</button>
        </form>
        {compareError?<p role="alert" className="bi-shared-error">{compareError}</p>:null}
        {compareOverview?<p role="status" className="bi-v6-scope" data-comparison-snapshot={compareOverview.snapshotId}>Comparaison active · B : {comparisonDates.from} → {comparisonDates.to} · snapshot {compareOverview.snapshotId}. Les écarts portent sur les périodes choisies, non normalisées.</p>:null}
      </section>
      <div className="bi-v6-pagehead"><h2>{TABS.find(tab=>tab.id===activeTab)?.label}</h2><label>Filtrer les données affichées<input type="search" value={tableQuery} onChange={e=>setTableQuery(e.target.value)} placeholder="Client, article, référence…"/></label></div>
      <section className="bi-shared-content" role="tabpanel" aria-label={TABS.find((tab)=>tab.id===activeTab)?.label}>{renderActiveTab()}</section>
      {compareOverview&&overview&&["cockpit","sales","clients"].includes(activeTab)?<section className="bi-shared-panel"><div className="bi-shared-panel-heading"><h2>Évolution comparée du CA</h2><span>Deux périodes autorisées · TND</span></div><div className="bi-shared-two-columns"><div><h3>Période A</h3><TrendChart months={overview.insights?.months??[]}/></div><div><h3>Période B</h3><TrendChart months={compareOverview.insights?.months??[]}/></div></div></section>:null}
      </div></div>
    <section className="bi-shared-agent-panel"><div><strong>Agents connectés</strong><p>Les agents et AI Director lisent les mêmes filtres et le même snapshot. Les propositions restent en lecture seule.</p></div>
      <div className="bi-shared-agent-actions">{AGENTS.map((agent)=><button key={agent.id} type="button" onClick={()=>openAgent(agent.id)} title={agent.description}>{agent.label}</button>)}
        <button type="button" onClick={()=>openAgent("director","Synthétiser les constats BI 360 et Data Science sur la période sélectionnée.")}>AI Director</button>
      </div></section></>:null}
    {sourceOpen&&overview?<div className="bi-shared-source-backdrop" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setSourceOpen(false)}}>
      <section className="bi-shared-source-dialog" role="dialog" aria-modal="true" aria-labelledby="bi-source-title">
        <div className="bi-shared-panel-heading"><div><span className="bi-shared-eyebrow">PROVENANCE ET VALIDATION</span><h2 id="bi-source-title">Provenance du snapshot API partagé</h2></div>
          <button id="closeDrawer" type="button" aria-label="Fermer les sources" onClick={()=>setSourceOpen(false)}>×</button></div>
        <dl className="bi-shared-provenance"><div><dt>Source</dt><dd>{overview.snapshot.source}</dd></div><div><dt>Snapshot ID</dt><dd>{overview.snapshotId}</dd></div>
          <div><dt>Date d'arrêté</dt><dd>{overview.snapshot.asOf}</dd></div><div><dt>Stockage</dt><dd>{overview.snapshot.storage??"N/D"}</dd></div>
          <div><dt>Révision</dt><dd>{overview.snapshot.revision??"N/D"}</dd></div><div><dt>Périmètre</dt><dd>{portal.filters.agency+" · "+period}</dd></div></dl>
        <ul className="bi-shared-warning-list">{overview.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>
      </section>
    </div>:null}
  </main>
}

function TrendChart({ months }: { months: Array<{month:string;revenue:number;documents:number;customers:number;closed:boolean}> }) {
  const values=months.slice(-12)
  if(values.length<2)return <p className="bi-shared-notice">Historique insuffisant pour tracer une évolution mensuelle fiable.</p>
  const max=Math.max(1,...values.map((item)=>Math.abs(item.revenue)))
  const points=values.map((item,index)=>({x:24+index*552/Math.max(1,values.length-1),y:132-item.revenue/max*108}))
  const polyline=points.map((point)=>point.x+","+point.y).join(" ")
  return <svg className="bi-shared-trend" viewBox="0 0 600 170" role="img" aria-label="Évolution mensuelle du chiffre d'affaires">
    <path d="M24 24H576 M24 78H576 M24 132H576" stroke="#e3eaf3" strokeWidth="1" fill="none"/>
    <polyline points={polyline} fill="none" stroke="#1466d8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
    {points.map((point,index)=><circle key={values[index].month} cx={point.x} cy={point.y} r="4" fill="#1466d8"><title>{values[index].month+" : "+money(values[index].revenue)}</title></circle>)}
    <text x="24" y="158" fill="#70819a" fontSize="11">{values[0].month}</text><text x="576" y="158" textAnchor="end" fill="#70819a" fontSize="11">{values[values.length-1].month}</text>
  </svg>
}
function CustomerTable({ customers }: { customers: Array<{id:string;name:string;revenue:number;documents:number;lastPurchase:string;daysSinceLastPurchase:number;sharePercent:number|null}> }) {
  if(!customers.length)return <p className="bi-shared-notice">Aucun client dans le périmètre sélectionné.</p>
  return <div className="bi-shared-table-wrap"><table><thead><tr><th>Client</th><th>CA HT</th><th>Factures</th><th>Dernier achat</th><th>Récence</th></tr></thead>
    <tbody>{customers.map((customer)=><tr key={customer.id}><td>{customer.name}</td><td>{money(customer.revenue)}</td><td>{integer(customer.documents)}</td><td>{customer.lastPurchase}</td><td>{integer(customer.daysSinceLastPurchase)} j</td></tr>)}</tbody>
  </table></div>
}
function download(filename:string,type:string,content:string){
  const url=URL.createObjectURL(new Blob([content],{type})),anchor=document.createElement("a")
  anchor.href=url;anchor.download=filename;document.body.appendChild(anchor);anchor.click();anchor.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url),1500)
}