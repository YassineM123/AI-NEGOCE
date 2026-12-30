// Native Data Science module of the Intelligence Suite. Every figure comes from the governed
// analytics snapshot shared with Data Analytics and Agentic AI; nothing is computed or
// simulated in the browser, and a capability without data says so instead of showing a number.
import { useState, type ReactNode } from "react"
import type { AnalyticsOverview, DataScienceSelection, SharedFilters } from "../../api"
import type { ApiError } from "../../apiErrors"
import { DS_GROUPS, DS_MENU_GROUPS, dsGroupFor, type DsView } from "../navigation"
import { MARGIN_GLOSSARY, NAIVE_MODELS, NAIVE_REFERENCE_CAPTION, agencyLabel, modelLabel, policyValidationLabel } from "../labels"
import { SessionIssue, type IssueActions } from "../SessionIssue"
import { TabList } from "../a11y"
import {
  admissionView,
  comparisonSentence,
  historyTooShort,
  homePriorities,
  modelAdmitted,
  modelName,
  modelRegistry,
  monthLabel,
  probabilityLabel,
  registryBreakdown,
  registrySummary,
  registryTotals,
  revenueSeries,
  statusLabel,
  stockStatusRows,
  stockStatusTone,
  windowSentence,
  type AdmissionView,
  type Ds,
  type RegistryEntry,
} from "./model"
import {
  BarList,
  DataTable,
  Kpis,
  Notice,
  Panel,
  Tag,
  TrendChart,
  count,
  days,
  decimal,
  percent,
  ratio,
  tnd,
  tndShort,
  type Column,
  type Provenance,
} from "./ui"
import "./datascience.css"

export type AgentTarget = "director" | "revenue" | "finance" | "supply" | "strategy" | "missions" | "actions"
export type MissionOutcome = "created" | "exists" | "cancelled"

type Props = {
  view: DsView
  onView: (view: DsView) => void
  overview: AnalyticsOverview | null
  connected: boolean
  /** Why the shared snapshot could not be read: expired session, refused access or unavailable source. */
  failure: ApiError | null
  issue: IssueActions
  filters: SharedFilters
  onConnect: () => void
  onOpenAgent: (target: AgentTarget) => void
  onMission: (selection: DataScienceSelection) => Promise<MissionOutcome>
  onWidenPeriod: () => void
}

const VIEW_TITLES: Record<DsView, { title: string; subtitle: string }> = {
  home: { title: "Vue du jour", subtitle: "Portefeuille, tendance et points à suivre sur le périmètre sélectionné" },
  clients: { title: "Clients 360° & RFM", subtitle: "Récence, fréquence et valeur observées par client" },
  tasks: { title: "Tâches & équipes", subtitle: "Suivi des recommandations transmises aux agents" },
  forecast: { title: "Prévisions & tendances", subtitle: "Séries évaluées sur des mois clos non vus à l'entraînement ; décision d'admission publiée par le serveur" },
  churn: { title: "Risques clients", subtitle: "Inactivité observée et test du modèle de non-réachat" },
  affinity: { title: "Ventes croisées", subtitle: "Articles achetés ensemble, par facture et par agence" },
  cash: { title: "Encaissements & relances", subtitle: "Créances à l'arrêté, priorités de relance et paiements documentés" },
  inventory: { title: "Stock intelligent", subtitle: "Positions sous seuil, surplus et transferts à examiner" },
  suppliers: { title: "Fournisseurs", subtitle: "Volumes facturés et délais documentaires commande → facture" },
  production: { title: "Production", subtitle: "Ordres de fabrication et besoins matières" },
  optim: { title: "Rentabilité & scénarios", subtitle: "Marge brute par client et par article, sensibilités" },
  quality: { title: "Qualité & anomalies", subtitle: "Couverture des données et rapprochements" },
  impact: { title: "Impact des actions", subtitle: "Résultat observé après une décision" },
  models: { title: "Modèles & validation", subtitle: "Registre des séries évaluées et décision d'admission publiée pour chacune" },
  assistant: { title: "Assistant de direction", subtitle: "Questions en langage naturel sur les constats" },
  data: { title: "Sources de données", subtitle: "Provenance, arrêté et limites du jeu analysé" },
}

function MissionButton({ selection, onMission, disabled }: { selection: DataScienceSelection; onMission: Props["onMission"]; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | MissionOutcome | "error">("idle")
  if (disabled) return <span className="ds-muted">—</span>
  const label = { idle: "Créer mission", busy: "Création…", created: "Mission créée", exists: "Mission existante", cancelled: "Créer mission", error: "Réessayer" }[state]
  return (
    <button
      type="button"
      className="ds-button"
      disabled={state === "busy" || state === "created" || state === "exists"}
      onClick={() => {
        setState("busy")
        onMission(selection).then(setState, () => setState("error"))
      }}
    >
      {label}
    </button>
  )
}

function Unavailable({ title, reason, needs, erp }: { title: string; reason: string; needs: string[]; erp?: string[] }) {
  return (
    <Panel title={title}>
      <Notice tone="warn">{reason}</Notice>
      <div className="ds-columns">
        <div>
          <h3>Données nécessaires</h3>
          <ul className="ds-list">
            {needs.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        {erp && (
          <div>
            <h3>Tables de l'ERP IAINEG concernées</h3>
            <ul className="ds-list ds-mono">
              {erp.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="ds-muted">Repérées dans le dictionnaire de la base ; elles ne sont pas chargées dans le jeu analysé ici.</p>
          </div>
        )}
      </div>
    </Panel>
  )
}

/**
 * Version of the policy whose thresholds drive a result, with the validation state the server
 * publishes for it (audit DS-08). Renders nothing when the payload names no policy.
 */
export function PolicyNote({ version, validation, detail }: { version?: string | null; validation?: string | null; detail?: string }) {
  if (!version) return null
  return (
    <p className="ds-notice ds-tone-warn ds-policy" role="note" data-ds-policy={version}>
      <b>{validation ? policyValidationLabel(validation) : "État de validation des paramètres non publié"}</b> · politique {version}
      {detail ? " · " + detail : ""}
    </p>
  )
}

/** Reads a numeric threshold of a policy block; the block is open-ended, so an absent key is null. */
const threshold = (policy: Record<string, unknown> | undefined, key: string): number | null => {
  const value = policy?.[key]
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/** The comparison with the naive reference, written from the admission block only. */
function AdmissionSummary({ view }: { view: AdmissionView }) {
  return (
    <p className="suite-note" data-ds-admission={view.decision ?? "undocumented"}>
      {comparisonSentence(view)}
      {view.reason && view.decision !== "insufficient_history" ? " " + view.reason : ""}
    </p>
  )
}

const gainLabel = (ratioValue: number | null) => (ratioValue === null ? "N/D" : (ratioValue > 0 ? "+" : "") + ratio(ratioValue))
const band = (lower: number | null, upper: number | null, reason: string | null) =>
  lower !== null && upper !== null ? `${tnd(lower)} → ${tnd(upper)}` : (reason ?? "Bande non publiée")

export default function DataScienceWorkspace(props: Props) {
  const { view, onView, overview, connected, failure, issue, filters, onConnect, onOpenAgent, onMission, onWidenPeriod } = props
  const group = dsGroupFor(view)
  const heading = VIEW_TITLES[view]
  // Views without a data source are not offered as tabs (see DS_VIEWS_WITHOUT_SOURCE).
  const menuViews = DS_MENU_GROUPS.find((g) => g.id === group.id)?.views ?? []
  const tabs = <TabList label="Analyses Data Science" tabs={menuViews} selected={view} onSelect={onView} />
  const frame = (body: ReactNode, aside?: ReactNode) => (
    <div className="suite-ds" data-ds-view={view}>
      <div className="ds-head">
        <div>
          <div className="ds-crumb">
            Data Science / <b>{group.label}</b>
          </div>
          <h1>{heading.title}</h1>
          <p>{heading.subtitle}</p>
        </div>
        {aside}
      </div>
      {tabs}
      {body}
    </div>
  )

  if (!connected)
    return frame(
      <section className="suite-panel suite-empty">
        <h2>Connectez la session centrale</h2>
        <p>Les analyses sont calculées par le serveur sur le jeu de données autorisé. Aucun chiffre de maquette n'est affiché à la place.</p>
        <button type="button" className="ds-button ds-primary" onClick={onConnect}>
          Connecter le sandbox local
        </button>
      </section>,
    )
  if (failure) return frame(<SessionIssue failure={failure} {...issue} />)
  if (!overview) return frame(<p className="ds-loading" role="status">Calcul des analyses sur le périmètre sélectionné…</p>)
  if (overview.dataScience.status === "forbidden")
    return frame(<Notice tone="warn">Votre profil n'a pas la permission de consulter les analyses Data Science.</Notice>)
  const ds = overview.dataScience.analysis
  if (!ds) return frame(<Notice tone="warn">Les analyses Data Science ne sont pas configurées pour cette source.</Notice>)

  const provenance: Provenance = {
    snapshot: overview.snapshotId,
    source: ds.source,
    asOf: ds.asOf,
    from: filters.from,
    to: filters.to,
    agency: agencyLabel(filters.agency),
  }
  const scope = (
    <div className="suite-provenance ds-scope">
      <span>
        {overview.snapshot.isSynthetic ? "Données synthétiques du serveur" : "Données du serveur"} · {ds.source} · arrêté {ds.asOf}
        {overview.snapshot.revision ? " · révision " + overview.snapshot.revision : ""}
      </span>
      <span>
        {provenance.agency} · {filters.from} → {filters.to} · référence {overview.snapshotId}
      </span>
    </div>
  )
  const widen = historyTooShort(ds) && (
    <Notice tone="warn">
      La période sélectionnée contient moins de dix mois clos : les modèles mensuels s'abstiennent plutôt que d'extrapoler.{" "}
      <button type="button" className="ds-link" onClick={onWidenPeriod}>
        Analyser l'historique 2025–2026
      </button>
    </Notice>
  )
  const body = <ViewBody ds={ds} overview={overview} provenance={provenance} view={view} onView={onView} onOpenAgent={onOpenAgent} onMission={onMission} />
  return frame(
    <>
      {scope}
      {widen}
      {body}
    </>,
    <Tag value={overview.snapshot.isSynthetic ? "Données fictives" : "Données ERP"} tone={overview.snapshot.isSynthetic ? "warn" : "good"} />,
  )
}

type BodyProps = {
  ds: Ds
  overview: AnalyticsOverview
  provenance: Provenance
  view: DsView
  onView: (view: DsView) => void
  onOpenAgent: (target: AgentTarget) => void
  onMission: Props["onMission"]
}

function AgentLink({ target, onOpenAgent, children }: { target: AgentTarget; onOpenAgent: (t: AgentTarget) => void; children: ReactNode }) {
  return (
    <button type="button" className="ds-button" title="Ouvre le module Agentic AI" onClick={() => onOpenAgent(target)}>
      {children}
    </button>
  )
}

function ViewBody({ ds, overview, provenance, view, onView, onOpenAgent, onMission }: BodyProps) {
  const decision = ds.decisionIntelligence
  const forecasts = ds.decisionForecasts
  const advanced = ds.advancedModels
  const insights = overview.insights
  const registry = modelRegistry(ds)
  const summary = registrySummary(registry)
  const totals = registryTotals(ds)
  const series = revenueSeries(ds)
  const missing = (what: string) => <Notice tone="warn">{what} : absent de ce jeu de données.</Notice>

  if (view === "home") {
    const priorities = homePriorities(ds)
    const nextForecast = series.forecast[0]
    return (
      <>
        <Kpis
          items={[
            { label: "CA HT observé", value: tndShort(insights?.summary.revenue), hint: tnd(insights?.summary.revenue) },
            { label: "Clients distincts", value: count(ds.portfolio.customers), hint: "Ayant acheté sur la période", onOpen: () => onView("clients") },
            { label: "Sans achat ≥ 90 j", value: count(ds.portfolio.inactive90), hint: "Constat de récence, pas une probabilité", onOpen: () => onView("churn") },
            {
              // Totals counted by the server over every evaluated series, not over the truncated lists returned.
              label: "Modèles pilotes admis",
              value: `${count(totals.admitted)} / ${count(totals.evaluated)}`,
              hint: `Séries évaluées par le serveur · demande par article : ${count(totals.sku.admitted)} / ${count(totals.sku.evaluated)} · 0 homologué pour la production`,
              onOpen: () => onView("models"),
            },
          ]}
        />
        <div className="ds-grid-2">
          <Panel title="CA HT mensuel observé" aside={<Tag value={ds.trend.classification} />}>
            <TrendChart observed={series.observed} forecast={series.forecast} format={tndShort} unit="Dinars tunisiens HT" label="Chiffre d'affaires hors taxes par mois" />
          </Panel>
          <Panel title="Points à surveiller">
            <ul className="ds-watch">
              <li>
                <span>
                  <b>Prévision de CA</b>
                  <small>{nextForecast ? `${monthLabel(nextForecast.month)} : ${tndShort(nextForecast.value)}` : "Aucun chiffre de modèle publié"}</small>
                </span>
                <Tag value={ds.forecast.admission?.decision ?? ds.forecast.status} />
              </li>
              <li>
                <span>
                  <b>Créances échues nées sur la période</b>
                  <small>Factures émises sur la période, échues à l'arrêté {ds.cash.asOf}</small>
                </span>
                <strong>{ds.cash.status === "observed_receivables" ? tndShort(ds.cash.overdueTnd) : "N/D"}</strong>
              </li>
              <li>
                <span>
                  <b>Positions sous seuil</b>
                  <small>Stock à la date d'arrêté</small>
                </span>
                <strong>{ds.inventory.status === "observed_current_snapshot" ? count(ds.inventory.belowReorder) : "N/D"}</strong>
              </li>
              <li>
                <span>
                  <b>Évolution mensuelle</b>
                  <small>Deux derniers mois clos</small>
                </span>
                <strong>{ds.trend.changePercent === null ? "N/D" : (ds.trend.changePercent > 0 ? "+" : "") + percent(ds.trend.changePercent)}</strong>
              </li>
            </ul>
          </Panel>
        </div>
        <Panel title="Priorités métier" aside={<span className="ds-muted">{priorities.length} constat(s)</span>}>
          {priorities.length ? (
            <div className="suite-table-wrap">
              <table className="ds-priorities">
                <thead>
                  <tr>
                    <th>Domaine</th>
                    <th>Constat</th>
                    <th>Suite</th>
                  </tr>
                </thead>
                <tbody>
                  {priorities.map((p) => (
                    <tr key={p.domain + p.finding}>
                      <td>{p.domain}</td>
                      <td>{p.finding}</td>
                      <td>
                        <button type="button" className={"ds-tag ds-tag-button ds-tone-" + p.tone} onClick={() => onView(p.view)}>
                          {p.follow}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Notice>Aucun constat prioritaire sur ce périmètre.</Notice>
          )}
        </Panel>
      </>
    )
  }

  if (view === "clients") {
    if (!decision || decision.customers.status !== "available") return missing("Segmentation RFM")
    const c = decision.customers
    type Row = (typeof c.rows)[number]
    const columns: Column<Row>[] = [
      { key: "customer", label: "Client", value: (r) => r.customer },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "segment", label: "Segment", value: (r) => statusLabel(r.segment), render: (r) => <Tag value={r.segment} /> },
      { key: "last", label: "Dernier achat", value: (r) => r.lastPurchase },
      { key: "recency", label: "Récence", value: (r) => r.recencyDays, render: (r) => days(r.recencyDays), numeric: true },
      { key: "frequency", label: "Factures", value: (r) => r.frequency, render: (r) => count(r.frequency), numeric: true },
      { key: "revenue", label: "CA net HT", value: (r) => r.netRevenueTnd, render: (r) => tnd(r.netRevenueTnd), numeric: true },
      { key: "action", label: "Action à examiner", value: (r) => r.action },
    ]
    return (
      <>
        <Kpis
          items={[
            { label: "Clients analysés", value: count(c.customers) },
            { label: "À réactiver en priorité", value: count(c.segments.find((s) => s.segment === "prioritaire_a_reactiver")?.clients ?? 0), tone: "bad", hint: "Forte valeur, sans achat récent" },
            { label: "Fidèles à valeur", value: count(c.segments.find((s) => s.segment === "fideles_a_valeur")?.clients ?? 0) },
            { label: "Lignes sans identifiant", value: count(c.missingIdentityRows), hint: "Exclues de la segmentation" },
          ]}
        />
        <div className="ds-grid-2">
          <Panel title="Clients par segment">
            <BarList label="Nombre de clients par segment RFM" format={count} rows={c.segments.map((s) => ({ label: statusLabel(s.segment), value: s.clients }))} />
          </Panel>
          <Panel title="CA net par segment">
            <BarList label="Chiffre d'affaires net par segment RFM" format={tndShort} rows={c.segments.map((s) => ({ label: statusLabel(s.segment), value: s.revenueTnd }))} />
          </Panel>
        </div>
        <Panel title="Clients 360°" aside={<AgentLink target="revenue" onOpenAgent={onOpenAgent}>Examiner avec Revenue Growth</AgentLink>}>
          <DataTable
            name="clients-rfm"
            columns={columns}
            rows={c.rows}
            rowKey={(r) => r.agency + "|" + r.customerId}
            provenance={provenance}
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "customer", agency: r.agency, keys: [r.customerId] }} />}
          />
          {windowSentence(c.window) && <p className="suite-note" data-ds-window="customers">{windowSentence(c.window)}.</p>}
          <p className="suite-note">{c.note}</p>
          <PolicyNote version={c.policy?.version} validation={c.policy?.validation} detail="seuils de récence, de fréquence et de valeur des segments" />
        </Panel>
      </>
    )
  }

  if (view === "tasks")
    return (
      <Panel title="Les tâches sont des missions Agentic">
        <p className="suite-note">
          Une recommandation Data Science devient une tâche lorsqu'elle est transmise à un agent avec le bouton « Créer mission » présent dans les tableaux. La mission est alors
          suivie, commentée et validée par une personne dans le module Agentic AI. Aucune tâche n'est créée automatiquement et rien n'est écrit dans l'ERP.
        </p>
        <div className="ds-actions">
          <AgentLink target="actions" onOpenAgent={onOpenAgent}>
            Ouvrir le centre d'actions
          </AgentLink>
          <AgentLink target="missions" onOpenAgent={onOpenAgent}>
            Ouvrir les missions
          </AgentLink>
        </div>
      </Panel>
    )

  if (view === "forecast") {
    type Row = NonNullable<typeof forecasts>["rows"][number]
    const rows = forecasts?.rows ?? []
    const revenue = admissionView(ds.forecast.admission, ds.forecast.status)
    const reference = ds.forecast.referenceForecast ?? null
    const policyVersion = revenue.policyVersion ?? forecasts?.policyVersion ?? ds.skuDemand.policyVersion ?? null
    const policyValidation = decision?.policy && decision.policy.version === policyVersion ? decision.policy.validation : null
    const admitted = (r: Row) => modelAdmitted(r.admission, r.status)
    const columns: Column<Row>[] = [
      { key: "kind", label: "Mesure", value: (r) => (r.kind === "collections" ? "Encaissements" : "Ventes HT") },
      { key: "label", label: "Périmètre", value: (r) => (r.dimension === "family" && r.agency ? `${r.label} · ${r.agency}` : r.label) },
      { key: "status", label: "Décision", value: (r) => admissionView(r.admission, r.status).label, render: (r) => <Tag value={r.admission?.decision ?? r.status} /> },
      { key: "model", label: "Candidat", value: (r) => (r.admission?.modelName ?? r.model ? modelLabel(r.admission?.modelName ?? r.model) : null) },
      { key: "wape", label: "Erreur du candidat (WAPE)", value: (r) => r.admission?.modelWape ?? r.wape, render: (r) => ratio(r.admission?.modelWape ?? r.wape), numeric: true },
      { key: "reference", label: "Référence naïve", value: (r) => (r.admission?.referenceName ? modelLabel(r.admission.referenceName) : null) },
      { key: "baseline", label: "Erreur de la référence (WAPE)", value: (r) => r.admission?.referenceWape ?? r.baselineWape, render: (r) => ratio(r.admission?.referenceWape ?? r.baselineWape), numeric: true },
      { key: "gain", label: "Gain en test", value: (r) => r.admission?.relativeGain ?? null, render: (r) => gainLabel(r.admission?.relativeGain ?? null), numeric: true },
      { key: "required", label: "Gain exigé", value: (r) => r.admission?.requiredRelativeGain ?? null, render: (r) => ratio(r.admission?.requiredRelativeGain ?? null), numeric: true },
      { key: "origins", label: "Origines", value: (r) => r.admission?.origins ?? null, render: (r) => count(r.admission?.origins ?? null), numeric: true },
      // A figure of the model only when the server admitted a model.
      { key: "next", label: "Prévision du modèle", value: (r) => (admitted(r) ? (r.predictions[0]?.amountTnd ?? null) : null), render: (r) => (admitted(r) && r.predictions[0] ? `${monthLabel(r.predictions[0].month)} : ${tnd(r.predictions[0].amountTnd)}` : "Aucune"), numeric: true },
      {
        key: "naive",
        label: NAIVE_REFERENCE_CAPTION,
        value: (r) => r.referenceForecast?.predictions[0]?.amountTnd ?? null,
        render: (r) => {
          const first = r.referenceForecast?.predictions[0]
          return first ? `${monthLabel(first.month)} : ${tnd(first.amountTnd)}` : "—"
        },
        numeric: true,
      },
      {
        key: "naiveBand",
        label: "Bande de la référence",
        value: (r) => {
          const first = r.referenceForecast?.predictions[0]
          return first ? band(first.lowerTnd, first.upperTnd, first.bandReason) : null
        },
        render: (r) => {
          const first = r.referenceForecast?.predictions[0]
          return first ? band(first.lowerTnd, first.upperTnd, first.bandReason) : "—"
        },
      },
    ]
    type Sku = (typeof ds.skuDemand.results)[number]
    const skuAdmitted = (r: Sku) => modelAdmitted(r.admission, r.status)
    const skuColumns: Column<Sku>[] = [
      { key: "product", label: "Article", value: (r) => r.product },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "status", label: "Décision", value: (r) => admissionView(r.admission, r.status).label, render: (r) => <Tag value={r.admission?.decision ?? r.status} /> },
      { key: "model", label: "Candidat", value: (r) => (r.admission?.modelName ?? r.model ? modelLabel(r.admission?.modelName ?? r.model) : null) },
      { key: "wape", label: "Erreur du candidat (WAPE)", value: (r) => r.admission?.modelWape ?? r.backtest.wape, render: (r) => ratio(r.admission?.modelWape ?? r.backtest.wape), numeric: true },
      { key: "reference", label: "Référence naïve", value: (r) => (r.admission?.referenceName ? modelLabel(r.admission.referenceName) : null) },
      { key: "baseline", label: "Erreur de la référence (WAPE)", value: (r) => r.admission?.referenceWape ?? r.backtest.baselineWape, render: (r) => ratio(r.admission?.referenceWape ?? r.backtest.baselineWape), numeric: true },
      { key: "gain", label: "Gain en test", value: (r) => r.admission?.relativeGain ?? null, render: (r) => gainLabel(r.admission?.relativeGain ?? null), numeric: true },
      { key: "required", label: "Gain exigé", value: (r) => r.admission?.requiredRelativeGain ?? null, render: (r) => ratio(r.admission?.requiredRelativeGain ?? null), numeric: true },
      { key: "origins", label: "Origines", value: (r) => r.admission?.origins ?? null, render: (r) => count(r.admission?.origins ?? null), numeric: true },
      { key: "forecast", label: "Quantité prévue par le modèle", value: (r) => (skuAdmitted(r) ? (r.forecast?.quantity ?? null) : null), render: (r) => (skuAdmitted(r) && r.forecast ? `${monthLabel(r.forecast.month)} : ${count(r.forecast.quantity)}` : "Aucune"), numeric: true },
      { key: "naive", label: NAIVE_REFERENCE_CAPTION, value: (r) => r.referenceForecast?.quantity ?? null, render: (r) => (r.referenceForecast ? `${monthLabel(r.referenceForecast.month)} : ${count(r.referenceForecast.quantity)}` : "—"), numeric: true },
    ]
    const forecastTotals = forecasts?.totals
    const skuTotals = ds.skuDemand.totals
    return (
      <>
        <Kpis
          items={[
            { label: "Prévision de CA", value: revenue.label, hint: ds.forecast.modelLabel ?? ds.forecast.modelVersion },
            {
              label: "Erreur du candidat (WAPE)",
              value: ratio(revenue.modelWape ?? ds.forecast.backtest.wape),
              hint: revenue.referenceName ? `Référence « ${modelLabel(revenue.referenceName)} » : ${ratio(revenue.referenceWape)}` : `Plafond d'erreur ${ratio(ds.forecast.backtest.thresholdWape, 0)}`,
            },
            {
              label: "Gain en test",
              value: gainLabel(revenue.relativeGain),
              hint: revenue.requiredRelativeGain === null ? "Gain exigé non publié" : `Gain exigé pour l'admission : ${ratio(revenue.requiredRelativeGain)}`,
              tone: revenue.decision === "model_admitted" ? "good" : undefined,
            },
            revenue.origins === null
              ? { label: "Mois d'entraînement", value: count(ds.forecast.trainingMonths), hint: ds.forecast.trainedThrough ? "Jusqu'à " + monthLabel(ds.forecast.trainedThrough) : "Aucun mois clos" }
              : { label: "Origines d'évaluation", value: count(revenue.origins), hint: `${count(revenue.selectionOrigins)} de sélection · ${count(revenue.testOrigins)} de test · ${count(ds.forecast.trainingMonths)} mois d'historique` },
          ]}
        />
        <Panel title={series.forecast.length ? "CA HT mensuel et prévision du modèle admis" : "CA HT mensuel observé"} aside={<Tag value={revenue.decision ?? ds.forecast.status} />} id="revenue-forecast">
          <TrendChart observed={series.observed} forecast={series.forecast} format={tndShort} unit="Dinars tunisiens HT" label={series.forecast.length ? "Chiffre d'affaires mensuel observé et prévision du modèle admis" : "Chiffre d'affaires mensuel observé"} />
          <AdmissionSummary view={revenue} />
          {reference && (
            <div className="ds-reference" data-ds-reference="revenue">
              <h3>{NAIVE_REFERENCE_CAPTION}</h3>
              <table className="ds-mini">
                <tbody>
                  <tr>
                    <th>Méthode</th>
                    <td>{reference.label}</td>
                  </tr>
                  <tr>
                    <th>Valeur de la référence · {monthLabel(reference.month)}</th>
                    <td>{tnd(reference.revenueTnd)}</td>
                  </tr>
                  <tr>
                    <th>Bande</th>
                    <td>{band(reference.lowerTnd, reference.upperTnd, reference.bandReason)}</td>
                  </tr>
                  <tr>
                    <th>Erreur de la référence (WAPE)</th>
                    <td>{ratio(reference.wape)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="suite-note">Ce chiffre prolonge l'historique par une règle simple. Il n'est pas tracé comme une prévision et ne déclenche aucune mission.</p>
            </div>
          )}
          {ds.forecast.warnings.map((w) => (
            <p className="suite-note" key={w}>
              {w}
            </p>
          ))}
          <PolicyNote version={policyVersion} validation={policyValidation} detail="gain exigé, plafonds d'erreur et nombre d'origines" />
        </Panel>
        <Panel
          title="Prévisions par agence et par famille"
          id="forecasts"
          aside={
            <span className="ds-muted" data-ds-total="forecasts">
              {forecastTotals
                ? `${count(forecastTotals.admitted)} modèle(s) admis sur ${count(forecastTotals.evaluated)} · ${count(forecastTotals.naiveReferenceRetained)} référence(s) naïve(s) retenue(s) · ${count(forecastTotals.rejected)} rejetée(s) · ${count(forecastTotals.insufficientHistory)} sans historique`
                : forecasts
                  ? `${forecasts.admitted} admise(s) sur ${forecasts.evaluated}`
                  : "N/D"}
            </span>
          }
        >
          <DataTable
            name="previsions"
            columns={columns}
            rows={rows}
            rowKey={(r) => [r.kind, r.dimension, r.agency, r.label].join("|")}
            provenance={provenance}
            action={(r) => {
              const next = r.predictions[0]
              return <MissionButton onMission={onMission} disabled={!r.agency || !admitted(r) || !next} selection={{ kind: "forecast", agency: r.agency ?? "", keys: [r.kind, r.dimension, r.label, next?.month ?? ""] }} />
            }}
          />
          {forecasts && <p className="suite-note">{forecasts.note}</p>}
        </Panel>
        <Panel
          title="Demande par article et par agence"
          id="sku-demand"
          aside={
            <span className="ds-muted" data-ds-total="sku">
              {skuTotals
                ? `${count(skuTotals.admitted)} modèle(s) admis sur ${count(skuTotals.evaluated)} couples évalués · ${count(skuTotals.naiveReferenceRetained)} référence(s) naïve(s) retenue(s) · ${count(skuTotals.rejected)} rejeté(s) · ${count(skuTotals.insufficientHistory)} sans historique · ${count(skuTotals.returned)} ligne(s) renvoyée(s)`
                : `${ds.skuDemand.backtested} admise(s) sur ${count(ds.skuDemand.evaluated)} couples évalués`}
            </span>
          }
        >
          <DataTable name="demande-sku" columns={skuColumns} rows={ds.skuDemand.results} rowKey={(r) => r.agency + "|" + r.productId} provenance={provenance} />
          {ds.skuDemand.warnings.map((w) => (
            <p className="suite-note" key={w}>
              {w}
            </p>
          ))}
        </Panel>
      </>
    )
  }

  if (view === "churn") {
    const inactivity = advanced?.inactivity
    const atRisk = (decision?.customers.rows ?? []).filter((r) => r.segment === "prioritaire_a_reactiver" || r.segment === "inactif")
    type Row = (typeof atRisk)[number]
    const columns: Column<Row>[] = [
      { key: "customer", label: "Client", value: (r) => r.customer },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "segment", label: "Segment", value: (r) => statusLabel(r.segment), render: (r) => <Tag value={r.segment} /> },
      { key: "last", label: "Dernier achat", value: (r) => r.lastPurchase },
      { key: "recency", label: "Récence", value: (r) => r.recencyDays, render: (r) => days(r.recencyDays), numeric: true },
      { key: "revenue", label: "CA net HT", value: (r) => r.netRevenueTnd, render: (r) => tnd(r.netRevenueTnd), numeric: true },
    ]
    return (
      <>
        <Kpis
          items={[
            { label: "Récents (0–29 j)", value: count(ds.portfolio.recent0to29) },
            { label: "À surveiller (30–89 j)", value: count(ds.portfolio.watch30to89), tone: "warn" },
            { label: "Sans achat (≥ 90 j)", value: count(ds.portfolio.inactive90), tone: "bad" },
            { label: "Modèle de non-réachat", value: statusLabel(inactivity?.status), hint: "Aucune probabilité individuelle publiée" },
          ]}
        />
        <div className="ds-grid-2">
          <Panel title="Récence des clients">
            <BarList
              label="Nombre de clients par tranche de récence"
              format={count}
              rows={[
                { label: "Récent : 0–29 jours", value: ds.portfolio.recent0to29 },
                { label: "À surveiller : 30–89 jours", value: ds.portfolio.watch30to89 },
                { label: "Sans achat : 90 jours et plus", value: ds.portfolio.inactive90 },
              ]}
            />
            <p className="suite-note">Le seuil de 90 jours est une règle descriptive : il mesure l'absence d'achat, pas une résiliation ni une probabilité de départ.</p>
          </Panel>
          <Panel title="Test du modèle de non-réachat à 90 jours" aside={inactivity && <Tag value={inactivity.status} />}>
            {inactivity ? (
              <>
                <table className="ds-mini">
                  <thead>
                    <tr>
                      <th>Variante</th>
                      <th className="ds-num">Score de Brier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inactivity.candidates.map((cand) => (
                      <tr key={cand.name} className={cand.name === inactivity.model ? "ds-selected" : undefined}>
                        <td>{modelLabel(cand.name)}</td>
                        <td className="ds-num">{decimal(cand.score, 3)}</td>
                      </tr>
                    ))}
                    {!inactivity.candidates.length && (
                      <tr>
                        <td colSpan={2}>Aucune variante évaluée.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <p className="suite-note">
                  Référence (taux historique) : {decimal(inactivity.baselineScore, 3)} · entraînement {count(inactivity.trainSamples)} observations · test {count(inactivity.holdoutSamples)}. {inactivity.reason}
                </p>
                {inactivity.note && <p className="suite-note">{inactivity.note}</p>}
              </>
            ) : (
              <Notice tone="warn">Évaluation indisponible pour cette source.</Notice>
            )}
          </Panel>
        </div>
        <Panel title="Clients inactifs ou à réactiver" aside={<AgentLink target="revenue" onOpenAgent={onOpenAgent}>Examiner avec Revenue Growth</AgentLink>}>
          <DataTable
            name="clients-a-risque"
            columns={columns}
            rows={atRisk}
            rowKey={(r) => r.agency + "|" + r.customerId}
            provenance={provenance}
            empty="Aucun client inactif parmi les lignes retournées pour ce périmètre."
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "customer", agency: r.agency, keys: [r.customerId] }} />}
          />
        </Panel>
      </>
    )
  }

  if (view === "affinity") {
    // The server reports "not_available" both when the invoice lines are missing and when no rule
    // passes the test: baskets were analysed in the second case, and the screen says "0 règle".
    if (!decision || (decision.affinity.status !== "available" && decision.affinity.baskets === 0)) return missing("Liens article–facture")
    const a = decision.affinity
    type Row = (typeof a.rows)[number]
    const columns: Column<Row>[] = [
      { key: "a", label: "Article A", value: (r) => r.nameA },
      { key: "b", label: "Article B", value: (r) => r.nameB },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "count", label: "Achats conjoints", value: (r) => r.count, render: (r) => count(r.count), numeric: true },
      { key: "expected", label: "Attendus si indépendants", value: (r) => r.expectedCooccurrences ?? null, render: (r) => decimal(r.expectedCooccurrences ?? null, 2), numeric: true },
      { key: "support", label: "Support", value: (r) => r.support, render: (r) => ratio(r.support, 2), numeric: true },
      { key: "confAB", label: "Confiance A→B", value: (r) => r.confidenceAB, render: (r) => ratio(r.confidenceAB), numeric: true },
      { key: "confBA", label: "Confiance B→A", value: (r) => r.confidenceBA, render: (r) => ratio(r.confidenceBA), numeric: true },
      { key: "lift", label: "Lift", value: (r) => r.lift, render: (r) => decimal(r.lift, 2), numeric: true },
      { key: "p", label: "p-valeur", value: (r) => r.pValue ?? null, render: (r) => probabilityLabel(r.pValue), numeric: true },
      { key: "q", label: "q-valeur (corrigée)", value: (r) => r.qValue ?? null, render: (r) => probabilityLabel(r.qValue), numeric: true },
    ]
    const policy = a.policy as Record<string, unknown> | undefined
    const minBaskets = threshold(policy, "minBaskets")
    const minCooccurrences = threshold(policy, "minCooccurrences")
    const minSupport = threshold(policy, "minSupport")
    const minLift = threshold(policy, "minLift")
    const fdr = threshold(policy, "falseDiscoveryRate")
    const thresholds = [
      minBaskets === null ? null : `≥ ${count(minBaskets)} paniers`,
      minCooccurrences === null ? null : `≥ ${count(minCooccurrences)} achats conjoints`,
      minSupport === null ? null : `support ≥ ${ratio(minSupport)}`,
      minLift === null ? null : `lift > ${decimal(minLift, 0)}`,
      fdr === null ? null : `taux de fausses découvertes ≤ ${ratio(fdr, 0)}`,
    ].filter((t): t is string => t !== null)
    return (
      <>
        <Kpis
          items={[
            { label: "Factures analysées", value: count(a.baskets), hint: count(a.excludedBaskets) + " exclue(s) · " + count(a.missingProductRows) + " ligne(s) sans article" },
            { label: "Règles significatives", value: count(a.rules), hint: thresholds.length ? thresholds.join(" · ") : "Seuils non publiés par le serveur" },
            { label: "Paires testées", value: count(a.testedPairs ?? null), hint: "Paires d'articles au-dessus des seuils, soumises au test" },
            { label: "Hypothèses corrigées", value: count(a.hypotheses ?? null), hint: "Toutes les paires possibles, prises en compte dans la correction" },
          ]}
        />
        <Panel title="Articles achetés ensemble" id="affinity" aside={<AgentLink target="revenue" onOpenAgent={onOpenAgent}>Examiner avec Revenue Growth</AgentLink>}>
          <DataTable
            name="ventes-croisees"
            columns={columns}
            rows={a.rows}
            rowKey={(r) => [r.agency, r.a, r.b].join("|")}
            provenance={provenance}
            empty="0 règle significative : aucune association d'articles ne passe le test statistique sur ce périmètre."
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "affinity", agency: r.agency, keys: [r.a, r.b] }} />}
          />
          {windowSentence(a.window) && <p className="suite-note" data-ds-window="affinity">{windowSentence(a.window)}.</p>}
          <p className="suite-note">{a.note}</p>
          <PolicyNote version={a.policy?.version} validation={a.policy?.validation} detail="seuils de paniers, de co-occurrences, de support et de fausses découvertes" />
        </Panel>
      </>
    )
  }

  if (view === "cash") {
    const collections = advanced?.collections
    const collectionsNaive = Boolean(collections?.model && NAIVE_MODELS.has(collections.model))
    const rows = decision?.cash.status === "available" ? decision.cash.rows : []
    type Row = (typeof rows)[number]
    const columns: Column<Row>[] = [
      { key: "customer", label: "Client", value: (r) => r.customer },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "invoice", label: "Facture", value: (r) => r.invoiceId },
      { key: "due", label: "Échéance", value: (r) => r.dueDate },
      { key: "late", label: "Retard", value: (r) => r.daysOverdue, render: (r) => days(r.daysOverdue), numeric: true },
      { key: "amount", label: "Encours", value: (r) => r.outstandingTnd, render: (r) => tnd(r.outstandingTnd), numeric: true },
      { key: "priority", label: "Priorité", value: (r) => statusLabel(r.priority), render: (r) => <Tag value={r.priority} /> },
    ]
    const share = ds.cash.outstandingTnd > 0 ? (ds.cash.overdueTnd / ds.cash.outstandingTnd) * 100 : null
    return (
      <>
        <Kpis
          items={[
            // The server restricts this measure to invoices issued in the selected period: it is a
            // cohort, not the whole receivables portfolio shown in Data Analytics › Créances.
            { label: "Créances nées sur la période", value: tndShort(ds.cash.outstandingTnd), hint: `${tnd(ds.cash.outstandingTnd)} · restant dû à l'arrêté ${ds.cash.asOf}` },
            { label: "Dont échu", value: tndShort(ds.cash.overdueTnd), hint: share === null ? undefined : percent(share) + " de ces créances", tone: "bad" },
            {
              // The retained method can be the naive reference itself: the figure is then labelled as such.
              label: collectionsNaive ? "Paiements · référence naïve" : "Paiements prévus",
              value: collections?.forecast != null ? tndShort(collections.forecast) : "N/D",
              hint: collections?.forecastMonth ? monthLabel(collections.forecastMonth) + " · documentaire" + (collectionsNaive ? " · " + NAIVE_REFERENCE_CAPTION : "") : "Aucun chiffre publié",
            },
            { label: "Modèle de paiements", value: statusLabel(collections?.status), hint: collections?.model ? modelLabel(collections.model) : undefined },
          ]}
        />
        <div className="ds-grid-2">
          <Panel title="Balance âgée des créances nées sur la période">
            {ds.cash.status === "observed_receivables" ? (
              <BarList label="Créances nées sur la période, par ancienneté de retard" format={tndShort} rows={ds.cash.buckets.map((b) => ({ label: b.label, value: b.amountTnd, note: count(b.documents) + " pièce(s)" }))} />
            ) : (
              <Notice tone="warn">Créances détaillées absentes de ce jeu de données.</Notice>
            )}
            <p className="suite-note">
              Factures émises pendant la période, restant dû à la date d'arrêté. Le portefeuille complet à l'arrêté, toutes dates d'émission confondues, se lit dans Data Analytics ›
              Créances. Ce n'est ni un solde bancaire ni un plan de trésorerie.
            </p>
          </Panel>
          <Panel title="Test du modèle de paiements mensuels" aside={collections && <Tag value={collections.status} />}>
            {collections ? (
              <>
                <table className="ds-mini">
                  <thead>
                    <tr>
                      <th>Variante</th>
                      <th className="ds-num">WAPE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collections.candidates.map((cand) => (
                      <tr key={cand.name} className={cand.name === collections.model ? "ds-selected" : undefined}>
                        <td>{modelLabel(cand.name)}</td>
                        <td className="ds-num">{ratio(cand.score)}</td>
                      </tr>
                    ))}
                    {!collections.candidates.length && (
                      <tr>
                        <td colSpan={2}>Aucune variante évaluée.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <p className="suite-note">{collections.reason}</p>
              </>
            ) : (
              <Notice tone="warn">Historique de paiements absent de cette source.</Notice>
            )}
          </Panel>
        </div>
        <Panel title="Relances à examiner" aside={<AgentLink target="finance" onOpenAgent={onOpenAgent}>Examiner avec Financial Strategy</AgentLink>}>
          <DataTable
            name="relances"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.agency + "|" + r.invoiceId}
            provenance={provenance}
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "cash", agency: r.agency, keys: [r.invoiceId] }} />}
          />
          {decision && <p className="suite-note">{decision.cash.note}</p>}
        </Panel>
      </>
    )
  }

  if (view === "inventory") {
    if (!decision || decision.stock.status !== "available") return missing("Positions de stock par article")
    const s = decision.stock
    type Row = (typeof s.rows)[number]
    const columns: Column<Row>[] = [
      { key: "product", label: "Article", value: (r) => r.product },
      { key: "ref", label: "Référence", value: (r) => r.reference },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "stockStatus", label: "Statut", value: (r) => r.stockStatusLabel ?? null, render: (r) => (r.stockStatusLabel ? <Tag value={r.stockStatusLabel} tone={stockStatusTone(r.stockStatus)} /> : "N/D") },
      { key: "qty", label: "Stock", value: (r) => r.quantity, render: (r) => count(r.quantity), numeric: true },
      { key: "threshold", label: "Seuil ERP", value: (r) => r.threshold, render: (r) => count(r.threshold), numeric: true },
      { key: "shortage", label: "Écart au seuil ERP", value: (r) => r.shortage, render: (r) => count(r.shortage), numeric: true },
      { key: "coverage", label: "Couverture", value: (r) => r.coverageDays, render: (r) => days(r.coverageDays), numeric: true },
      { key: "transfer", label: "Transfert possible", value: (r) => r.proposedTransfer, render: (r) => count(r.proposedTransfer), numeric: true },
      { key: "action", label: "Action à examiner", value: (r) => r.action },
    ]
    const statusRows = stockStatusRows(s.statusCounts)
    type Transfer = (typeof s.transfers)[number]
    const transferColumns: Column<Transfer>[] = [
      { key: "product", label: "Article", value: (r) => r.product },
      { key: "ref", label: "Référence", value: (r) => r.reference },
      { key: "from", label: "Depuis", value: (r) => r.fromAgency },
      { key: "to", label: "Vers", value: (r) => r.toAgency },
      { key: "qty", label: "Quantité", value: (r) => r.quantity, render: (r) => count(r.quantity), numeric: true },
      { key: "status", label: "État", value: (r) => statusLabel(r.status), render: (r) => <Tag value={r.status} /> },
    ]
    return (
      <>
        <Kpis
          items={[
            { label: "Positions évaluées", value: count(s.evaluated), hint: count(s.excluded) + " exclue(s)" },
            { label: "Écart au seuil ERP", value: count(s.belowThreshold), tone: "warn", hint: "Articles vendus sous le seuil saisi dans l'ERP" },
            { label: "Dormants", value: count(s.dormantCandidates), hint: s.neverSold === undefined ? "Sans vente récente observée" : `Sans vente récente · ${count(s.neverSold)} jamais vendu(s) en plus` },
            { label: "Valeur du surplus", value: tndShort(s.surplusValueTnd), hint: count(s.transferCount) + " transfert(s) à examiner" },
          ]}
        />
        {statusRows.length > 0 && (
          <Panel title="Positions par statut" id="stock-status" aside={<span className="ds-muted">Statuts exclusifs · {count(s.evaluated)} position(s)</span>}>
            <BarList label="Nombre de positions de stock par statut" format={count} rows={statusRows.map((r) => ({ label: r.label, value: r.value }))} />
            {s.dormantOrNeverSoldBelowThreshold !== undefined && (
              <p className="suite-note" data-ds-stock="dormant-below">
                {count(s.dormantOrNeverSoldBelowThreshold)} position(s) dormante(s) ou jamais vendue(s) se trouvent sous leur seuil ERP : elles ne reçoivent aucune proposition de
                réapprovisionnement.
              </p>
            )}
            <PolicyNote version={s.policy?.version} validation={s.policy?.validation} detail="fenêtre du taux de ventes et réserve du donneur" />
          </Panel>
        )}
        <Panel title="Positions à examiner" aside={<AgentLink target="supply" onOpenAgent={onOpenAgent}>Examiner avec Supply Chain</AgentLink>}>
          <DataTable
            name="stock"
            columns={columns}
            rows={s.rows}
            rowKey={(r) => r.agency + "|" + r.reference}
            provenance={provenance}
            action={(r) => <MissionButton onMission={onMission} disabled={!(r.shortage > 0 || r.surplus > 0 || r.dormantCandidate)} selection={{ kind: "stock", agency: r.agency, keys: [r.reference] }} />}
          />
          <p className="suite-note">{s.note}</p>
        </Panel>
        <Panel title="Transferts entre agences à examiner">
          <DataTable name="transferts" columns={transferColumns} rows={s.transfers} rowKey={(r, i) => [r.reference, r.fromAgency, r.toAgency, i].join("|")} provenance={provenance} empty="Aucun transfert possible sans descendre le donateur sous son seuil." />
          <p className="suite-note">Proposition à vérifier avec les deux agences : aucun transfert n'est créé dans l'ERP.</p>
        </Panel>
      </>
    )
  }

  if (view === "suppliers") {
    if (!decision || decision.suppliers.status !== "available") return missing("Factures fournisseurs liées aux commandes")
    const s = decision.suppliers
    type Row = (typeof s.rows)[number]
    const columns: Column<Row>[] = [
      { key: "supplier", label: "Fournisseur", value: (r) => r.supplier },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "docs", label: "Factures", value: (r) => r.documentCount, render: (r) => count(r.documentCount), numeric: true },
      { key: "amount", label: "Montant facturé", value: (r) => r.amountTnd, render: (r) => tnd(r.amountTnd), numeric: true },
      { key: "lag", label: "Délai commande → facture", value: (r) => r.meanDocumentLagDays, render: (r) => decimal(r.meanDocumentLagDays) + " j", numeric: true },
      { key: "dup", label: "Doublons", value: (r) => r.duplicates, render: (r) => count(r.duplicates), numeric: true },
    ]
    type Price = (typeof s.prices)[number]
    const priceColumns: Column<Price>[] = [
      { key: "sku", label: "Article", value: (r) => r.sku },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "suppliers", label: "Fournisseurs", value: (r) => r.suppliers, render: (r) => count(r.suppliers), numeric: true },
      { key: "low", label: "Prix le plus bas", value: (r) => r.lowestObservedTnd, render: (r) => tnd(r.lowestObservedTnd), numeric: true },
      { key: "high", label: "Prix le plus haut", value: (r) => r.highestObservedTnd, render: (r) => tnd(r.highestObservedTnd), numeric: true },
      { key: "spread", label: "Écart", value: (r) => r.spreadTnd, render: (r) => tnd(r.spreadTnd), numeric: true },
      { key: "who", label: "Moins-disant", value: (r) => r.lowestSupplier },
    ]
    const lag = advanced?.suppliers
    return (
      <>
        <Kpis
          items={[
            { label: "Couples fournisseur × agence", value: count(s.suppliers) },
            { label: "Articles comparables", value: count(s.comparableArticles), hint: "Même article, plusieurs fournisseurs" },
            { label: "Délais documentaires testés", value: lag ? `${lag.backtested} / ${lag.eligibleGroups}` : "N/D", hint: "Groupes avec ≥ 12 jalons" },
            { label: "Mesure de livraison (OTIF)", value: "N/D", hint: "Réceptions physiques absentes", tone: "warn" },
          ]}
        />
        <Panel title="Fournisseurs par volume facturé" aside={<AgentLink target="supply" onOpenAgent={onOpenAgent}>Examiner avec Supply Chain</AgentLink>}>
          <DataTable
            name="fournisseurs"
            columns={columns}
            rows={s.rows}
            rowKey={(r) => r.agency + "|" + r.supplierId}
            provenance={provenance}
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "supplier", agency: r.agency, keys: [r.supplierId] }} />}
          />
          <p className="suite-note">{s.note}</p>
        </Panel>
        <Panel title="Écarts de prix d'achat observés">
          <DataTable
            name="prix-achat"
            columns={priceColumns}
            rows={s.prices}
            rowKey={(r) => r.agency + "|" + r.productId + "|" + r.sku}
            provenance={provenance}
            empty="Aucun article n'a été facturé par plusieurs fournisseurs dans la même agence sur ce périmètre."
            action={(r) => <MissionButton onMission={onMission} selection={{ kind: "purchase_price", agency: r.agency, keys: [r.productId, r.sku] }} />}
          />
        </Panel>
      </>
    )
  }

  if (view === "production")
    return (
      <Unavailable
        title="Planification de la production : non disponible"
        reason="Le jeu analysé ne contient ni ordres de fabrication, ni nomenclatures, ni capacités d'atelier. Aucune charge ni besoin matière n'est estimé à la place."
        needs={["Ordres de fabrication avec dates, quantités lancées et fabriquées", "Composants consommés par ordre (nomenclature réelle)", "Programmes de production et besoins matières", "Capacités et calendriers d'atelier, absents de l'ERP d'après son dictionnaire"]}
        erp={["dbo.Doc_Ent_Prod_Of — entêtes d'ordres de fabrication", "dbo.Doc_lignedet_Prod_of — matières consommées par OF", "dbo.Doc_ligneens_Prod_of — produits finis des OF", "dbo.Doc_Ent_Prod_Prog — programmes de production", "dbo.tab_besoinmat — besoins en matières premières"]}
      />
    )

  if (view === "optim") {
    if (!decision || decision.profitability.status !== "available") return missing("Coûts par ligne de vente")
    const p = decision.profitability
    type Row = (typeof p.clients)[number]
    const columns = (first: string): Column<Row>[] => [
      { key: "label", label: first, value: (r) => r.label },
      { key: "agency", label: "Agence", value: (r) => r.agency },
      { key: "revenue", label: "CA net HT", value: (r) => r.revenueTnd, render: (r) => tnd(r.revenueTnd), numeric: true },
      { key: "margin", label: "Marge brute", value: (r) => r.grossMarginTnd, render: (r) => tnd(r.grossMarginTnd), numeric: true },
      // marginPercent is gross margin over revenue: a "taux de marque", not a "taux de marge" (margin over cost).
      { key: "rate", label: MARGIN_GLOSSARY.markRate.label, value: (r) => r.marginPercent, render: (r) => percent(r.marginPercent), numeric: true },
      { key: "plus3", label: "Marge si prix +3 % (volume constant)", value: (r) => r.marginAtPlus3PercentTnd, render: (r) => tnd(r.marginAtPlus3PercentTnd), numeric: true },
    ]
    const mission = (r: Row) => <MissionButton onMission={onMission} disabled={r.grossMarginTnd === null || r.coveragePercent !== 100} selection={{ kind: "profit", agency: r.agency, keys: [r.dimension, r.id] }} />
    return (
      <>
        <Kpis
          items={[
            { label: "Groupes analysés", value: count(p.groups), hint: "Clients et articles par agence" },
            { label: "Coûts complets", value: count(p.fullyCosted), hint: count(p.excluded) + " exclu(s) faute de coût" },
            { label: "Marge brute négative", value: count(p.negativeMarginGroups), tone: "bad" },
            { label: "Marge brute du périmètre", value: tndShort(overview.bi.data.grossMargin), hint: overview.bi.data.grossMarginPercent == null ? undefined : `${MARGIN_GLOSSARY.markRate.label} : ${percent(overview.bi.data.grossMarginPercent)} du CA HT` },
          ]}
        />
        <Panel title="Rentabilité par client" aside={<AgentLink target="strategy" onOpenAgent={onOpenAgent}>Examiner avec Business Strategy</AgentLink>}>
          <DataTable name="rentabilite-clients" columns={columns("Client")} rows={p.clients} rowKey={(r) => r.agency + "|" + r.id} provenance={provenance} action={mission} />
        </Panel>
        <Panel title="Rentabilité par article">
          <DataTable name="rentabilite-articles" columns={columns("Article")} rows={p.products} rowKey={(r) => r.agency + "|" + r.id} provenance={provenance} action={mission} />
          <p className="suite-note">{p.note}</p>
          <PolicyNote version={p.policy?.version} validation={p.policy?.validation} detail="part de hausse de prix simulée" />
        </Panel>
        <Panel title="Scénarios de chiffre d'affaires">
          {ds.scenarios.status === "hypotheses" ? (
            <BarList label="Chiffre d'affaires simulé par scénario" format={tndShort} rows={ds.scenarios.options.filter((o) => o.revenueTnd !== null).map((o) => ({ label: `${o.label} (${o.variationPercent > 0 ? "+" : ""}${o.variationPercent} %)`, value: o.revenueTnd ?? 0 }))} />
          ) : (
            <Notice tone="warn">Aucune vente sur la période : pas de base pour les scénarios.</Notice>
          )}
          <p className="suite-note">Sensibilités arithmétiques sur le CA observé. Marge nette, trésorerie et faisabilité ne sont pas calculées : ce ne sont pas des prévisions.</p>
        </Panel>
      </>
    )
  }

  if (view === "quality") {
    const linked = ds.linkedEvidence
    const coverage = insights?.coverage
    const checks: { label: string; state: string; ok: boolean | null }[] = [
      { label: "Lignes de ventes du périmètre", state: count(insights?.summary.salesRows), ok: (insights?.summary.salesRows ?? 0) > 0 },
      { label: "Lignes sans coût", state: count(coverage?.costMissingRows), ok: coverage ? coverage.costMissingRows === 0 : null },
      { label: "Quantités connues sur les ventes", state: `${count(ds.skuDemand.quantityCoverage.withQuantity)} / ${count(ds.skuDemand.quantityCoverage.salesRows)}`, ok: ds.skuDemand.quantityCoverage.withQuantity === ds.skuDemand.quantityCoverage.salesRows },
      { label: "Créances détaillées", state: coverage?.receivablesAvailable ? "Présentes, non rapprochées avec la banque" : "Absentes", ok: coverage?.receivablesAvailable ?? null },
      { label: "Valorisation du stock", state: coverage?.inventoryValuationAvailable ? "Présente à l'arrêté" : "Absente", ok: coverage?.inventoryValuationAvailable ?? null },
      { label: "Liens article ↔ facture", state: coverage?.invoiceItemLinksAvailable ? "Présents" : "Absents", ok: coverage?.invoiceItemLinksAvailable ?? null },
      { label: "Modèle homologué pour la production", state: "Aucun", ok: false },
    ]
    return (
      <>
        <Panel title="Contrôles de couverture">
          <table className="ds-mini ds-checks">
            <thead>
              <tr>
                <th>Contrôle</th>
                <th>Constat</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.label}>
                  <td>{c.label}</td>
                  <td>{c.state}</td>
                  <td>
                    <span className={"ds-tag ds-tone-" + (c.ok === null ? "neutral" : c.ok ? "good" : "warn")}>{c.ok === null ? "Inconnu" : c.ok ? "Conforme" : "À noter"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        {linked ? (
          <div className="ds-grid-2">
            <Panel title="Rapprochement des stocks" aside={<Tag value={linked.stock.status === "reconciled" ? "Réconcilié" : "Non vérifié"} tone={linked.stock.status === "reconciled" ? "good" : "warn"} />}>
              <ul className="ds-watch">
                <li>
                  <span>
                    <b>Positions réconciliées</b>
                    <small>Ouverture + mouvements = stock à l'arrêté</small>
                  </span>
                  <strong>
                    {count(linked.stock.reconciledPositions)} / {count(linked.stock.positions)}
                  </strong>
                </li>
                <li>
                  <span>
                    <b>Mouvements analysés</b>
                    <small>Entrées {count(linked.stock.inflowUnits)} · sorties {count(Math.abs(linked.stock.outflowUnits))}</small>
                  </span>
                  <strong>{count(linked.stock.movementRows)}</strong>
                </li>
                <li>
                  <span>
                    <b>Écarts détectés</b>
                    <small>Positions dont le journal ne retrouve pas le stock</small>
                  </span>
                  <strong>{count(linked.stock.mismatches.length)}</strong>
                </li>
              </ul>
            </Panel>
            <Panel title="Rapprochement des achats">
              <ul className="ds-watch">
                <li>
                  <span>
                    <b>Lignes de commande</b>
                    <small>{count(linked.procurement.orders)} commande(s)</small>
                  </span>
                  <strong>{count(linked.procurement.orderLines)}</strong>
                </li>
                <li>
                  <span>
                    <b>Lignes sous-facturées</b>
                    <small>Quantité facturée inférieure à la commande</small>
                  </span>
                  <strong>{count(linked.procurement.incompleteLines)}</strong>
                </li>
                <li>
                  <span>
                    <b>Lignes sur-facturées</b>
                    <small>Quantité facturée supérieure à la commande</small>
                  </span>
                  <strong>{count(linked.procurement.overInvoicedLines)}</strong>
                </li>
              </ul>
              <p className="suite-note">Une facture fournisseur ne prouve pas une réception physique.</p>
            </Panel>
          </div>
        ) : (
          <Notice tone="warn">Historiques liés (mouvements, commandes) absents de ce jeu de données.</Notice>
        )}
        <Panel title="Limites à garder en tête">
          <ul className="ds-list">
            {[...ds.warnings, ...(decision?.limitations ?? [])].map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Panel>
      </>
    )
  }

  if (view === "impact")
    return (
      <Unavailable
        title="Impact observé des actions : non disponible"
        reason="Mesurer un impact demande de relier une décision datée à un résultat observé ensuite, avec un groupe de comparaison. Ces éléments ne sont pas encore enregistrés ; aucun gain n'est estimé à la place."
        needs={["Décisions approuvées avec leur date d'application réelle", "Résultat observé après la décision (ventes, encaissements, stock)", "Clients ou articles comparables non concernés par la décision", "Durée d'observation suffisante après l'action"]}
      />
    )

  if (view === "models") {
    const columns: Column<RegistryEntry>[] = [
      { key: "domain", label: "Domaine", value: (r) => r.domain },
      { key: "target", label: "Cible", value: (r) => r.target },
      { key: "scope", label: "Périmètre", value: (r) => r.scope },
      { key: "status", label: "Décision", value: (r) => statusLabel(r.decision ?? r.status), render: (r) => <Tag value={r.decision ?? r.status} /> },
      { key: "model", label: "Candidat", value: (r) => modelName(r.model, r.naive) },
      { key: "metric", label: "Mesure", value: (r) => r.metric },
      { key: "score", label: "Erreur du candidat", value: (r) => r.score, render: (r) => (r.metric === "WAPE" ? ratio(r.score) : decimal(r.score, 3)), numeric: true },
      { key: "reference", label: "Référence naïve", value: (r) => (r.referenceName ? modelLabel(r.referenceName) : null), render: (r) => (r.referenceName ? modelLabel(r.referenceName) : "Non publiée") },
      { key: "baseline", label: "Erreur de la référence", value: (r) => r.baseline, render: (r) => (r.metric === "WAPE" ? ratio(r.baseline) : decimal(r.baseline, 3)), numeric: true },
      { key: "gain", label: "Gain en test", value: (r) => r.gainPercent, render: (r) => (r.gainPercent === null ? "N/D" : (r.gainPercent > 0 ? "+" : "") + percent(r.gainPercent)), numeric: true },
      { key: "required", label: "Gain exigé", value: (r) => r.requiredGainPercent, render: (r) => percent(r.requiredGainPercent), numeric: true },
      { key: "origins", label: "Origines", value: (r) => r.origins, render: (r) => count(r.origins), numeric: true },
      { key: "version", label: "Version", value: (r) => r.version },
    ]
    const byDomain = [...new Set(registry.map((r) => r.domain))].map((domain) => ({
      label: domain,
      value: registry.filter((r) => r.domain === domain && (r.decision ? r.decision === "model_admitted" : r.status === "backtested_pilot")).length,
      note: registry.filter((r) => r.domain === domain).length + " ligne(s) listée(s)",
    }))
    const truncated = totals.listed < totals.evaluated
    const breakdown = registryBreakdown(ds)
    const revenue = admissionView(ds.forecast.admission, ds.forecast.status)
    return (
      <>
        <Kpis
          items={[
            // Totals published by the server for the whole scope; the lists it returns are truncated.
            { label: "Séries évaluées", value: count(totals.evaluated), hint: `Total du serveur sur le périmètre · dont ${count(totals.sku.evaluated)} couples article × agence` },
            { label: "Modèles admis", value: count(totals.admitted), tone: "good", hint: `Décision du serveur · dont ${count(totals.sku.admitted)} en demande par article` },
            {
              label: "Non admis",
              value: count(totals.evaluated - totals.admitted),
              hint: `Parmi les ${count(summary.evaluated)} lignes listées : ${summary.referenceRetained} référence(s) naïve(s) retenue(s) · ${summary.rejected} rejeté(s) · ${summary.insufficient} sans historique`,
            },
            { label: "Homologués production", value: count(summary.certified), tone: "warn", hint: "Aucune action automatique autorisée" },
          ]}
        />
        {truncated && (
          <Notice>
            Le registre ci-dessous liste {count(totals.listed)} ligne(s) sur {count(totals.evaluated)} série(s) évaluée(s) : le serveur ne renvoie que les premières lignes de chaque
            famille. Les totaux affichés au-dessus sont ceux du serveur.
          </Notice>
        )}
        {summary.naive > 0 && (
          <Notice tone="warn">
            Parmi les lignes listées, {count(summary.naive)} pilote(s) admis retiennent la référence naïve elle-même : le seuil d'erreur est respecté, sans gain démontré par rapport
            à cette référence.
          </Notice>
        )}
        {breakdown.length > 0 && (
          <Panel title="Répartition des séries évaluées" id="registry-breakdown" aside={<span className="ds-muted">Totaux du serveur sur tout le périmètre</span>}>
            <div className="suite-table-wrap">
              <table className="ds-mini ds-breakdown">
                <thead>
                  <tr>
                    <th>Famille</th>
                    <th className="ds-num">Évaluées</th>
                    <th className="ds-num">Modèle admis</th>
                    <th className="ds-num">Référence naïve retenue</th>
                    <th className="ds-num">Rejetées</th>
                    <th className="ds-num">Historique insuffisant</th>
                    <th className="ds-num">Lignes renvoyées</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdown.map((b) => (
                    <tr key={b.id} data-ds-breakdown={b.id}>
                      <td>{b.label}</td>
                      <td className="ds-num">{count(b.evaluated)}</td>
                      <td className="ds-num">{count(b.admitted)}</td>
                      <td className="ds-num">{count(b.naiveReferenceRetained)}</td>
                      <td className="ds-num">{count(b.rejected)}</td>
                      <td className="ds-num">{count(b.insufficientHistory)}</td>
                      <td className="ds-num">{count(b.returned)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="suite-note">
              Chaque série reçoit une seule décision. Les autres évaluations (non-réachat, paiements, délais fournisseurs) ne publient pas cette répartition : elles figurent dans le
              registre ci-dessous avec leur seul état.
            </p>
          </Panel>
        )}
        <div className="ds-grid-2">
          <Panel title="Modèles admis par domaine (lignes listées)">
            <BarList label="Nombre de modèles admis par domaine, parmi les lignes listées" format={count} rows={byDomain} />
          </Panel>
          <Panel title="Règle d'admission" id="admission-rule">
            <ul className="ds-list">
              <li data-ds-admission={revenue.decision ?? "undocumented"}>Prévision de CA du périmètre — {comparisonSentence(revenue)}</li>
              <li>Quand aucun modèle n'est admis, seule la référence naïve peut être affichée, libellée comme telle ; une série rejetée n'affiche aucun chiffre.</li>
              <li>« Modèle admis » ne vaut pas homologation : les données sont {overview.snapshot.isSynthetic ? "synthétiques" : "à contrôler"} et aucune décision n'est exécutée sans accord humain.</li>
            </ul>
            <PolicyNote version={revenue.policyVersion ?? decision?.policy?.version} validation={decision?.policy?.validation} detail="gain exigé, plafonds d'erreur et nombre d'origines" />
          </Panel>
        </div>
        <Panel title="Registre des modèles" aside={<span className="ds-muted">{count(totals.listed)} ligne(s) listée(s) sur {count(totals.evaluated)}</span>}>
          <DataTable name="registre-modeles" columns={columns} rows={registry} rowKey={(r) => r.id} provenance={provenance} pageSize={15} />
        </Panel>
      </>
    )
  }

  if (view === "assistant")
    return (
      <Panel title="L'assistant conversationnel se trouve dans Agentic AI">
        <p className="suite-note">
          Les questions en langage naturel sont traitées par l'AI Director et les quatre spécialistes, qui répondent à partir des mêmes constats que ceux affichés ici, avec leurs
          références. Aucune réponse n'est générée localement dans ce module.
        </p>
        <div className="ds-actions">
          <AgentLink target="director" onOpenAgent={onOpenAgent}>
            Ouvrir l'AI Director
          </AgentLink>
        </div>
      </Panel>
    )

  // view === "data"
  const coverage = insights?.coverage
  return (
    <>
      <Panel title="Jeu de données analysé">
        <table className="ds-mini">
          <tbody>
            <tr>
              <th>Source</th>
              <td>{ds.source}</td>
            </tr>
            <tr>
              <th>Nature</th>
              <td>{overview.snapshot.isSynthetic ? "Données synthétiques — aucune donnée d'entreprise réelle" : "Données ERP"}</td>
            </tr>
            <tr>
              <th>Date d'arrêté</th>
              <td>{ds.asOf}</td>
            </tr>
            <tr>
              <th>Stockage</th>
              <td>{overview.snapshot.storage === "postgres" ? "Snapshot PostgreSQL versionné" : "Jeu local"}{overview.snapshot.revision ? " · révision " + overview.snapshot.revision : ""}</td>
            </tr>
            <tr>
              <th>Référence du calcul</th>
              <td className="ds-mono">{overview.snapshotId}</td>
            </tr>
            <tr>
              <th>Périmètre autorisé</th>
              <td>{overview.scope === "*" ? "Toutes les agences" : overview.scope.join(", ")}</td>
            </tr>
            <tr>
              <th>Devise</th>
              <td>Dinar tunisien (TND), trois décimales</td>
            </tr>
          </tbody>
        </table>
      </Panel>
      <Panel title="Ce que le jeu contient">
        <ul className="ds-watch">
          {[
            ["Ventes et avoirs", (insights?.summary.salesRows ?? 0) > 0],
            ["Coûts par ligne de vente", coverage ? coverage.costMissingRows === 0 : null],
            ["Créances par facture", coverage?.receivablesAvailable ?? null],
            ["Valorisation du stock", coverage?.inventoryValuationAvailable ?? null],
            ["Rattachement des ventes aux agences", coverage?.agencyAttributionAvailable ?? null],
            ["Paiements clients datés", advanced ? advanced.collections.status !== "insufficient_history" : null],
            ["Commandes et factures fournisseurs", decision ? decision.suppliers.status === "available" : null],
          ].map(([label, ok]) => (
            <li key={String(label)}>
              <span>
                <b>{label}</b>
              </span>
              <span className={"ds-tag ds-tone-" + (ok === null ? "neutral" : ok ? "good" : "warn")}>{ok === null ? "Inconnu" : ok ? "Présent" : "Absent ou partiel"}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Ce que le jeu ne contient pas">
        <ul className="ds-list">
          <li>Soldes et mouvements bancaires : aucune prévision de trésorerie réelle.</li>
          <li>Réceptions physiques des achats : ni taux de service fournisseur, ni délai de livraison.</li>
          <li>Ordres de fabrication et nomenclatures : pas de planification de production.</li>
          <li>Connexion à l'ERP IAINEG réel : les résultats ne sont pas des chiffres certifiés de l'entreprise.</li>
        </ul>
        {overview.warnings.map((w) => (
          <p className="suite-note" key={w}>
            {w}
          </p>
        ))}
      </Panel>
    </>
  )
}

export const DS_VIEW_COUNT = DS_GROUPS.reduce((n, g) => n + g.views.length, 0)
