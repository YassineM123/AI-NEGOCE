/**
 * Factual answer of an agent when the conversational model cannot answer
 * (no provider configured, no provider credit, timeout, quota reached…).
 *
 * Deterministic and read-only: zero model call, zero token. It restates figures
 * computed by the specialist engines for the authorised scope and period, lists
 * the findings closest to the question, and says in its first line that it is
 * not a generated answer and why the model did not answer. It never explains a
 * cause and never words advice: only what the engines measured is restated.
 */
import type { AgencyScope } from "../auth.js"
import type { Dataset } from "../services.js"
import type { LlmFailureCause } from "../llm/errors.js"
import type { AgentKey } from "./workspace.js"
import { compareFindingsByImpact, type AgentFinding, type ReportPeriod } from "./common.js"
import { analyzeRevenueGrowth, type CustomerState } from "./revenue-growth.js"
import { analyzeFinancialStrategy } from "./financial-strategy.js"
import { analyzeSupplyChain } from "./supply-chain.js"
import { analyzeBusinessStrategy } from "./business-strategy.js"
import { investigateWithDirector, type DirectorAgent } from "./ai-director.js"
import { analyzeReceivablesAging, compareThreeStrategyScenarios, proposeTransferCandidates } from "./decision-support.js"
import { expansionReadinessReview } from "./specialist-action-plans.js"

/** Stored as the `model` of the message, so that it is never counted or shown as a model reply. */
export const FACTUAL_FALLBACK_MODEL = "facts-fallback-v1"

/** Why the model did not answer. A refusal is not a reason: the request itself was declined. */
export type FallbackReason = Exclude<LlmFailureCause, "refusal"> | "unconfigured" | "quota_exceeded"

const REASONS: Record<FallbackReason, string> = {
  unconfigured: "aucun modèle conversationnel n'est configuré sur le serveur",
  insufficient_credit: "le crédit du compte fournisseur du modèle est insuffisant",
  authentication: "le fournisseur du modèle refuse la clé configurée sur le serveur",
  timeout: "le modèle n'a pas répondu dans le délai imparti",
  rate_limited: "le fournisseur du modèle limite temporairement les appels",
  unreachable: "le fournisseur du modèle est injoignable depuis le serveur",
  provider_error: "le fournisseur du modèle a renvoyé une erreur",
  empty_response: "le modèle a renvoyé une réponse vide",
  other: "l'appel au modèle a échoué",
  quota_exceeded: "le plafond quotidien d'appels au modèle est atteint",
}
export const fallbackReasonOf = (cause: LlmFailureCause): FallbackReason | null => (cause === "refusal" ? null : cause)

export type FactualAnswer = {
  content: string
  /** Evidence identifiers of the findings actually listed in the answer. */
  sources: string[]
  /** Which composition produced the answer; recorded in the audit trail. */
  rule: string
  findingsListed: number
  /** Scope the figures were computed on: the caller's, or one agency of it named in the question. */
  scope: AgencyScope
}

const AGENT_LABELS: Record<AgentKey, string> = {
  revenue_growth: "Revenue Growth", financial_strategy: "Financial Strategy",
  supply_chain_intelligence: "Supply Chain Intelligence", business_strategy: "Business Strategy", director: "AI Director",
}
const HELP: Record<AgentKey, { can: string; examples: string[] }> = {
  revenue_growth: {
    can: "les clients en hausse, en baisse, inactifs ou nouveaux, avec leur chiffre d'affaires sur deux fenêtres comparables",
    examples: ["Quels clients relancer en priorité ?", "Quels clients sont en baisse ?", "Quel est le chiffre d'affaires ?"],
  },
  financial_strategy: {
    can: "l'encours client, les créances échues, leur vieillissement et des hypothèses de recouvrement",
    examples: ["Quelles sont les créances échues ?", "Quels clients ont le plus de retard de paiement ?", "Quel est le vieillissement des créances ?"],
  },
  supply_chain_intelligence: {
    can: "les positions de stock sous le seuil de commande, les écarts à combler et les transferts candidats entre dépôts",
    examples: ["Quels articles commander en priorité ?", "Quels sont les stocks sous seuil ?", "Quels transferts entre dépôts étudier ?"],
  },
  business_strategy: {
    can: "la comparaison des agences (chiffre d'affaires, marge, encours) et des hypothèses de sensibilité",
    examples: ["Quelle agence réalise le plus de chiffre d'affaires ?", "Quelle agence a la meilleure marge ?", "Donne les trois scénarios"],
  },
  director: {
    can: "une synthèse des quatre domaines (ventes, créances, stocks, agences) et leurs priorités classées par montant en jeu",
    examples: ["Fais une synthèse de la situation", "Quelles sont les priorités ?", "Quel est le chiffre d'affaires ?"],
  },
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "'").trim()
const money = (value: number) => value.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + " TND"
const moneyOrNa = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? money(value) : "non disponible")
const count = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("fr-FR") : "non disponible")
const percent = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " %" : "non disponible"
const signedPercent = (value: number | null) =>
  value === null ? "variation non calculable" : (value > 0 ? "+" : "") + value.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " %"
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1) + "…" : text)

const STOPWORDS = new Set((
  "avec dans pour depuis quel quels quelle quelles sont avoir nous votre notre leurs cela comment pourquoi entre faut " +
  "donne donner montre montrer affiche afficher liste lister plus moins tres faire fais dois doit peut peux veux " +
  "priorite prioritaire prioritaires situation semaine aujourd cette tout tous toute toutes moi etre suis ete " +
  "bonjour bonsoir salut merci svp explique expliquer analyse analyser"
).split(" "))
/** Legal forms and labels present in most third-party names: never enough to name one. */
const NAME_NOISE = new Set(["sarl", "suarl", "societe", "cabinet", "fictif", "groupe", "entreprise", "client", "clients", "fournisseur"])

type Question = { text: string; words: string[]; greeting: boolean; asksJudgement: boolean }
function readQuestion(raw: string): Question {
  const text = normalize(raw)
  const words = [...new Set(text.split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOPWORDS.has(w)))].slice(0, 16)
  return {
    text, words,
    greeting: /^(bonjour|bonsoir|salut|hello|coucou|salam|aslema|merci|aide|help|test)\b/.test(text) && words.length === 0
      || /\b(que (peux|sais|fais).tu|a quoi (tu )?sers|tes capacites|aide.moi$)/.test(text),
    asksJudgement: /\b(pourquoi|comment|faut.il|dois.je|doit.on|devrai|devrions|conseil|recommand|que faire|quoi faire|explique|cause|raison)/.test(text),
  }
}

/** One agency of the authorised scope named in the question narrows the figures to it. */
function narrowScope(question: Question, scope: AgencyScope, dataset: Dataset): AgencyScope {
  const labels = new Set<string>()
  for (const row of dataset.sales) labels.add(row.agency)
  for (const row of dataset.receivables) labels.add(row.agency)
  for (const row of dataset.inventory) labels.add(row.agency)
  const mentioned = [...labels].filter((agency) => question.text.includes(normalize(agency)))
  return mentioned.length === 1 && (scope === "*" || scope.includes(mentioned[0])) ? [mentioned[0]] : scope
}

/**
 * When some findings share words with the question and others do not, only the former are
 * kept, best match first; otherwise the engine's order is kept and nothing is filtered.
 */
function rankByQuestion<T extends { title: string; explanation: string }>(items: T[], words: string[]) {
  if (!words.length || items.length < 2) return { items, specific: false }
  const scored = items.map((item, index) => {
    const title = normalize(item.title), detail = normalize(item.explanation)
    return { item, index, score: words.reduce((total, w) => total + (title.includes(w) ? 3 : 0) + (detail.includes(w) ? 1 : 0), 0) }
  })
  const scores = scored.map((s) => s.score)
  if (Math.max(...scores) === Math.min(...scores)) return { items, specific: false }
  return { items: scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).map((s) => s.item), specific: true }
}

type Part = { lines: string[]; sources: string[]; warnings: string[]; rule: string; listed: number }
type Context = { question: Question; scope: AgencyScope; dataset: Dataset; period: ReportPeriod }
const LISTED = 5

/** Amounts and rates written by the engines as raw decimals ("106532.471 TND", "31.31 %") are shown in the French format used everywhere else. */
const readableAmounts = (text: string) => text
  .replace(/(?<![\d.,])(\d+\.\d+) TND/g, (_match, raw: string) => money(Number(raw)))
  .replace(/(?<![\d.,])(\d+)\.(\d+) %/g, "$1,$2 %")
function findingLine(index: number, finding: Pick<AgentFinding, "title" | "explanation" | "evidence">, prefix = "") {
  const ids = finding.evidence.map((e) => e.id)
  const pieces = ids.length ? " Pièces : " + ids.slice(0, 3).join(", ") + (ids.length > 3 ? " (+" + (ids.length - 3) + ")" : "") + "." : ""
  const explanation = readableAmounts(finding.explanation).trim()
  return clip(index + ". " + prefix + finding.title + " — " + explanation + (/[.!?…]$/.test(explanation) ? "" : "."), 360) + pieces
}
const evidenceOf = (findings: Array<Pick<AgentFinding, "evidence">>) => findings.flatMap((f) => f.evidence.slice(0, 3).map((e) => e.id))

const STATE_LABELS: Record<CustomerState, string> = { growing: "en hausse", declining: "en baisse", dormant: "inactif", new: "nouveau" }
const STATE_HEADINGS: Record<CustomerState, string> = {
  growing: "en hausse", declining: "en baisse", dormant: "inactifs", new: "nouveaux",
}
const ACTION_LABELS: Record<string, string> = {
  review_cross_sell: "vente complémentaire à étudier", review_onboarding: "accueil du nouveau client à organiser",
  prepare_reactivation_call: "appel de relance à préparer",
}

function revenuePart({ question, scope, dataset, period }: Context): Part {
  const q = question.text
  const states: CustomerState[] | null =
    /\b(relanc|inacti|dorman|perdu|reactiv|churn|sans achat)/.test(q) ? ["dormant", "declining"]
    : /\b(baisse|declin|recul|chute|diminu|erosion|perte)/.test(q) ? ["declining"]
    : /\b(hausse|croissance|progress|augment|develop|vente croisee|cross|opportunit)/.test(q) ? ["growing"]
    : /\b(nouveau|nouveaux|nouvelle|acquisition)/.test(q) ? ["new"]
    : null
  const nameWords = question.words.filter((w) => !NAME_NOISE.has(w))
  const run = (select?: Parameters<typeof analyzeRevenueGrowth>[0]["select"], limit = LISTED) =>
    analyzeRevenueGrowth({ scope, dataset, period, limit, ...(select ? { select } : {}) })

  // A customer named in the question wins over a state; a word shared by many names is not a name.
  let heading = "Clients à examiner en priorité (classement heuristique, pas une probabilité)"
  let rule = "fallback_revenue_priorities"
  let result = nameWords.length
    ? run((o) => { const name = normalize(o.customerName).split(/[^a-z0-9]+/); return nameWords.some((w) => name.includes(w)) }, 21)
    : null
  if (result && result.opportunities.length > 0 && result.opportunities.length <= 20) {
    heading = "Clients cités dans votre question"
    rule = "fallback_revenue_named_customer"
  } else if (states) {
    result = run((o) => states.includes(o.state))
    heading = "Clients " + states.map((s) => STATE_HEADINGS[s]).join(" ou ") + " (classement heuristique, pas une probabilité)"
    rule = "fallback_revenue_" + states.join("_")
  } else result = null
  const lines: string[] = []
  if (result && result.opportunities.length === 0 && states) {
    lines.push("Aucun client " + states.map((s) => STATE_LABELS[s]).join(" ou ") + " dans ce périmètre et cette période.")
    result = null
  }
  if (!result) {
    result = run()
    if (rule !== "fallback_revenue_priorities" && result.opportunities.length) {
      heading = "Clients à examiner en priorité (classement heuristique, pas une probabilité)"
      rule = "fallback_revenue_priorities"
    }
  }
  const a = result.analysis, t = result.thresholds, s = result.snapshot
  if (result.status === "no_data")
    return { lines: ["Aucune vente exploitable dans ce périmètre et cette période : ne pas l'interpréter comme un chiffre d'affaires nul."],
      sources: [], warnings: result.warnings, rule: "fallback_revenue_no_data", listed: 0 }
  const listed = result.opportunities.slice(0, LISTED)
  return {
    lines: [
      "Clients analysés : " + count(a.customersAnalyzed) + " ; à examiner : " + count(a.opportunitiesFound) + " (" +
        count(a.byState.growing) + " en hausse, " + count(a.byState.declining) + " en baisse, " + count(a.byState.dormant) +
        " inactifs, " + count(a.byState.new) + " nouveaux) ; stables : " + count(a.stableCustomers) + ".",
      "Fenêtres comparées : " + s.current.from + " → " + s.current.to + " contre " + s.previous.from + " → " + s.previous.to +
        " ; variation retenue à partir de " + t.minChangePercent + " %, inactivité à partir de " + t.dormantDays +
        " jours (seuils de démonstration, non validés par le métier).",
      ...lines,
      ...(listed.length ? [heading + " :"] : []),
      ...listed.map((o, i) => {
        const m = o.metrics
        const detail = o.state === "dormant"
          ? "aucun achat depuis " + (m.daysSinceLastPurchase ?? "?") + " jour(s)" + (m.lastPurchase ? " (dernier achat le " + m.lastPurchase + ")" : "") +
            (m.previousRevenueTnd > 0 ? " ; " + money(m.previousRevenueTnd) + " sur la fenêtre précédente" : "")
          : o.state === "new"
            ? money(m.currentRevenueTnd) + " sur la fenêtre courante, sans chiffre d'affaires sur la précédente"
            : money(m.currentRevenueTnd) + " sur la fenêtre courante contre " + money(m.previousRevenueTnd) + " (" + signedPercent(m.growthPercent) + ")"
        return (i + 1) + ". " + o.customerName + " (" + o.agency + ") — " + STATE_LABELS[o.state] + " : " + detail +
          " ; score heuristique " + o.priorityScore + "/100 ; brouillon : " + (ACTION_LABELS[o.proposedAction.type] ?? o.proposedAction.type) + "."
      }),
    ],
    sources: listed.flatMap((o) => o.evidence.invoiceIds.slice(0, 3)),
    warnings: result.warnings, rule, listed: listed.length,
  }
}

function financePart({ question, scope, dataset, period }: Context): Part {
  const report = analyzeFinancialStrategy({ scope, dataset, period, limit: 100 })
  if (report.status === "no_data")
    return { lines: ["Aucune créance exploitable dans ce périmètre et cette période : ne pas l'interpréter comme une absence d'impayé."],
      sources: [], warnings: report.warnings, rule: "fallback_finance_no_data", listed: 0 }
  const m = report.metrics
  const aging = analyzeReceivablesAging(dataset, scope, period)
  const ranked = rankByQuestion(report.findings, question.words.filter((w) => !NAME_NOISE.has(w)))
  const listed = ranked.items.slice(0, LISTED)
  const wantsScenarios = /\b(tresorerie|cash|encaiss|recouvr|scenario|hypothese|amelior)/.test(question.text)
  return {
    lines: [
      "Encours client documenté : " + moneyOrNa(m.outstandingTnd) + " sur " + count(m.openInvoiceCount) + " facture(s) ouverte(s) ; échu : " +
        moneyOrNa(m.overdueTnd) + " (" + percent(m.overdueSharePercent) + " de l'encours), dont échu depuis plus de 90 jours : " +
        moneyOrNa(m.overdue90Tnd) + " ; " + count(m.exposedCustomers) + " client(s) avec un solde échu.",
      ...(aging.status === "observed"
        ? ["Vieillissement : " + aging.buckets.map((b) => b.label + " " + money(b.amountTnd)).join(" · ") + "."] : []),
      ...(listed.length ? [(ranked.specific ? "Créances échues correspondant à votre question" : "Créances échues les plus élevées (classées par solde échu)") + " :"] : []),
      ...listed.map((f, i) => findingLine(i + 1, f)),
      ...(wantsScenarios
        ? ["Hypothèses de sensibilité (ni prévision ni garantie d'encaissement) : " +
            report.scenarios.map((s) => s.label.replace("Recouvrement hypothétique de ", "recouvrer ") + " = " + moneyOrNa(s.valueTnd)).join(" ; ") + "."]
        : []),
    ],
    sources: evidenceOf(listed), warnings: report.warnings.slice(1),
    rule: ranked.specific ? "fallback_finance_matched" : "fallback_finance_overdue", listed: listed.length,
  }
}

function supplyPart({ question, scope, dataset, period }: Context): Part {
  const report = analyzeSupplyChain({ scope, dataset, period, limit: 100 })
  if (report.status === "no_data")
    return { lines: ["Aucune position de stock exploitable dans ce périmètre et cette période : ne pas conclure à l'absence de rupture."],
      sources: [], warnings: report.warnings, rule: "fallback_supply_no_data", listed: 0 }
  const m = report.metrics
  const wantsTransfers = /\b(transfert|transferer|inter.?depot|surplus|excedent)/.test(question.text)
  const reorder = report.findings.filter((f) => f.action.type === "prepare_purchase_request")
  const ranked = rankByQuestion(reorder, question.words)
  const listed = ranked.items.slice(0, wantsTransfers ? 3 : LISTED)
  const transfers = proposeTransferCandidates(dataset, scope, period).candidates.slice(0, wantsTransfers ? LISTED : 2)
  return {
    lines: [
      "Positions de stock : " + count(m.stockPositions) + " ; sous le seuil de commande : " + count(m.lowStockPositions) + ", dont à zéro : " +
        count(m.emptyStockPositions) + " ; sans seuil exploitable : " + count(m.positionsWithMissingThreshold) + ".",
      "Coût indicatif pour revenir aux seuils : " + moneyOrNa(m.indicativeReorderCostTnd) +
        " (écart au seuil × coût unitaire ; hors délais, quantités minimales, transport et TVA).",
      ...(listed.length ? [(ranked.specific ? "Positions correspondant à votre question" : "Positions à examiner en priorité (stock nul d'abord)") + " :"] : []),
      ...listed.map((f, i) => findingLine(i + 1, f)),
      ...(transfers.length
        ? ["Transferts entre dépôts candidats, non vérifiés : " +
            transfers.map((t) => t.product + " (" + t.sku + ") " + t.fromAgency + " → " + t.toAgency + ", " + t.proposedUnits + " unité(s)").join(" ; ") + "."]
        : wantsTransfers ? ["Aucun transfert candidat vérifiable entre dépôts dans ce périmètre."] : []),
    ],
    sources: [...evidenceOf(listed), ...transfers.map((t) => t.sku)], warnings: report.warnings,
    rule: wantsTransfers ? "fallback_supply_transfers" : ranked.specific ? "fallback_supply_matched" : "fallback_supply_reorder",
    listed: listed.length,
  }
}

function strategyPart({ question, scope, dataset, period }: Context): Part {
  const report = analyzeBusinessStrategy({ scope, dataset, period, limit: 100 })
  if (report.status === "no_data")
    return { lines: ["Aucune donnée vérifiable dans ce périmètre et cette période."],
      sources: [], warnings: report.warnings, rule: "fallback_strategy_no_data", listed: 0 }
  const m = report.metrics
  const agencies = expansionReadinessReview(dataset, scope, period).agencies.filter((row) => (row.revenueTnd ?? 0) > 0)
  const total = typeof m.revenueTnd === "number" ? m.revenueTnd : 0
  const listed = agencies.slice(0, LISTED)
  const withMargin = agencies.filter((row) => row.grossMarginPercent !== null)
  const bestMargin = [...withMargin].sort((a, b) => (b.grossMarginPercent ?? 0) - (a.grossMarginPercent ?? 0))[0]
  const scenarios = compareThreeStrategyScenarios(dataset, scope, period).scenarios
  const wantsInvestment = /\b(invest|expansion|ouvrir|ouverture|nouvelle agence|capex|roi|rentab)/.test(question.text)
  return {
    lines: [
      "Agences comparées : " + count(m.agenciesCompared) + " ; chiffre d'affaires HT net : " + moneyOrNa(m.revenueTnd) +
        " ; encours client : " + moneyOrNa(m.outstandingTnd) + ".",
      ...(agencies.length === 1 ? ["Une seule agence dans votre périmètre : aucune comparaison possible."] : []),
      ...(listed.length ? ["Classement par chiffre d'affaires HT net :"] : []),
      ...listed.map((row, i) => (i + 1) + ". " + row.agency + " — " + moneyOrNa(row.revenueTnd) +
        (total > 0 && row.revenueTnd !== null ? " (" + percent(Math.round(row.revenueTnd / total * 10000) / 100) + " du total)" : "") +
        " ; marge brute " + (row.grossMarginPercent === null ? "non disponible (coûts incomplets)" : percent(row.grossMarginPercent)) +
        " ; encours " + moneyOrNa(row.outstandingTnd) + ", dont échu " + moneyOrNa(row.overdueTnd) + "."),
      ...(withMargin.length > 1 && bestMargin
        ? ["Taux de marge brute le plus élevé : " + bestMargin.agency + " (" + percent(bestMargin.grossMarginPercent) + ")."] : []),
      "Hypothèses de sensibilité sur le chiffre d'affaires (arithmétique, pas une prévision) : " +
        scenarios.map((s) => s.title + " (" + (s.variationPercent > 0 ? "+" : "") + s.variationPercent + " %) = " + moneyOrNa(s.revenueTnd)).join(" ; ") + ".",
      ...(wantsInvestment
        ? ["Investissement ou ouverture d'agence : non évaluable ici. Données absentes : marché adressable, coût du site, coûts d'exploitation, capacité de trésorerie, calendrier."]
        : []),
    ],
    sources: report.findings.slice(0, LISTED).flatMap((f) => f.evidence.slice(0, 2).map((e) => e.id)),
    warnings: report.warnings.slice(1), rule: wantsInvestment ? "fallback_strategy_investment" : "fallback_strategy_agencies", listed: listed.length,
  }
}

const DOMAIN_LABELS: Record<DirectorAgent, string> = {
  revenue_growth: "Ventes", financial_strategy: "Créances", supply_chain_intelligence: "Stocks", business_strategy: "Agences",
}
function directorPart({ question, scope, dataset, period }: Context, raw: string): Part {
  const objective = raw.trim().length >= 5 && raw.trim().length <= 500 && !question.greeting
    ? raw.trim() : "Analyser les opportunités, créances, stocks et stratégie"
  const report = investigateWithDirector({ objective, scope, dataset, period, limit: 10 })
  if (report.status === "no_data")
    return { lines: ["Aucune donnée exploitable dans ce périmètre et cette période pour les domaines analysés."],
      sources: [], warnings: report.warnings, rule: "fallback_director_no_data", listed: 0 }
  const summary = report.sections.map((section) => {
    const m = section.metrics
    const label = "· " + DOMAIN_LABELS[section.agent] + " (" + AGENT_LABELS[section.agent] + ") : "
    if (section.status === "no_data") return label + "aucune donnée exploitable."
    switch (section.agent) {
      case "revenue_growth": return label + count(m.customersAnalyzed) + " clients analysés, " + count(m.opportunitiesFound) + " à examiner."
      case "financial_strategy": return label + "échu " + moneyOrNa(m.overdueTnd) + " sur " + moneyOrNa(m.outstandingTnd) + " d'encours ; " + count(m.exposedCustomers) + " client(s) concerné(s)."
      case "supply_chain_intelligence": return label + count(m.lowStockPositions) + " position(s) sous le seuil sur " + count(m.stockPositions) + "."
      case "business_strategy": return label + count(m.agenciesCompared) + " agence(s) comparée(s) ; chiffre d'affaires HT net " + moneyOrNa(m.revenueTnd) + "."
    }
  })
  // Two findings per analysed domain, so that one domain with many high priorities does not hide the others.
  const perDomain = report.sections.length > 1 ? 2 : LISTED
  const priorities = report.sections
    .flatMap((section) => [...section.findings].sort(compareFindingsByImpact).slice(0, perDomain).map((f) => ({ agent: section.agent, ...f })))
    .sort(compareFindingsByImpact).slice(0, 6)
  return {
    lines: [
      "Domaines analysés : " + report.sections.map((section) => AGENT_LABELS[section.agent]).join(", ") + ".",
      ...summary,
      ...(priorities.length ? ["Priorités (deux par domaine, classées par niveau de priorité puis par montant en jeu) :"] : []),
      ...priorities.map((f, i) => findingLine(i + 1, f, "[" + DOMAIN_LABELS[f.agent] + "] ") +
        (typeof f.amountAtStakeTnd === "number" ? " Montant en jeu : " + money(f.amountAtStakeTnd) + "." : "")),
    ],
    sources: evidenceOf(priorities), warnings: report.warnings,
    rule: "fallback_director_" + (report.sections.length === 4 ? "synthesis" : report.sections.map((s) => s.agent).join("+")), listed: priorities.length,
  }
}

/**
 * The answer is plain text with line breaks (the chat renders it as such). Throws
 * only when an engine throws, for instance on a dataset without a valid cut-off date.
 */
export function composeFactualAnswer(input: {
  agent: AgentKey; question: string; scope: AgencyScope; dataset: Dataset; period?: ReportPeriod; reason: FallbackReason
}): FactualAnswer {
  const question = readQuestion(input.question)
  const period = input.period ?? {}
  const scope = narrowScope(question, input.scope, input.dataset)
  const context: Context = { question, scope, dataset: input.dataset, period }
  const part = input.agent === "revenue_growth" ? revenuePart(context)
    : input.agent === "financial_strategy" ? financePart(context)
    : input.agent === "supply_chain_intelligence" ? supplyPart(context)
    : input.agent === "business_strategy" ? strategyPart(context)
    : directorPart(context, input.question)
  const help = HELP[input.agent]
  const lines = [
    "Réponse factuelle calculée sans IA générative : " + REASONS[input.reason] + ".",
    AGENT_LABELS[input.agent] + " · périmètre : " + (scope === "*" ? "toutes les agences autorisées" : scope.join(", ")) +
      " · période : " + (period.from ?? "début") + " → " + (period.to ?? "fin") + " · données arrêtées au " + input.dataset.metadata.asOf +
      " · source : " + input.dataset.metadata.source + ".",
    ...(question.greeting
      ? ["Bonjour. Sans le modèle, je restitue " + help.can + ". Exemples de questions : " + help.examples.map((e) => "« " + e + " »").join(", ") + "."]
      : question.asksJudgement
        ? ["Votre question appelle une explication ou un avis, que seul le modèle conversationnel peut rédiger ; voici les constats mesurés qui s'y rapportent."]
        : []),
    ...part.lines,
    ...(part.warnings.length ? ["Limites : " + part.warnings.slice(0, 2).map((w) => clip(w.replace(/[.\s]+$/, ""), 200)).join(" ; ") + "."] : []),
    "Cette réponse restitue des constats calculés : elle n'explique aucune cause et ne rédige aucune recommandation. Toute action reste un brouillon soumis à validation humaine ; rien n'est écrit dans l'ERP.",
  ]
  return {
    content: clip(lines.join("\n"), 4400),
    sources: [...new Set(part.sources)].slice(0, 16),
    rule: question.greeting ? "fallback_help_" + input.agent : part.rule,
    findingsListed: part.listed,
    scope,
  }
}
