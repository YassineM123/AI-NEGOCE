import type { AgencyScope } from "./auth.js"
import { ErpDatabase } from "./erp-db.js"
import type { Conversation } from "./store.js"
import type { Dataset } from "./services.js"
import { defaultDataset, groundedAnswer } from "./services.js"
import { createLlmProvider, type LlmProvider } from "./llm/index.js"
import {
  toolGetSalesSummary,
  toolGetMarginAnalysis,
  toolGetCustomerReceivables,
  toolGetSupplierPurchases,
  toolGetSlowMovingInventory,
  toolGetProductStock,
  toolCompareBranches,
  toolListSalesInvoices,
  type BusinessToolResult,
} from "./copilot-tools.js"
import { planCopilotQuery } from "./copilot-planner.js"

export type CopilotAnswer = {
  status: "ok" | "denied" | "unsupported" | "error"
  tool: string
  answer: string
  table?: unknown[]
  sources: string[]
  filters: { agencies?: AgencyScope; from?: string; to?: string }
  metadata?: Record<string, unknown>
  followups?: string[]
  explanation?: string
}

export type CopilotTurnContext = {
  activeAgency?: string
  activeTopic?: "sales" | "margin" | "receivables" | "inventory" | "suppliers" | "branches"
  activePeriod?: { from?: string; to?: string }
  language?: "fr" | "ar" | "tn"
}

// Keyword patterns for Tunisian Derja (Arabizi and Arabic script). This is keyword spotting,
// not language understanding: a match only selects one of the French questions the router
// knows, and the answer always states which question was understood.
const ARABIC_PATTERNS = {
  sales_tn: /\b(ca|chiffre|vente|ventes|mbi3at|9addech bi3na|9adech bi3na|ch7al bi3na|9addech el ca|9adech el ca|el ca)\b|قد[اإ]ش (بعنا|المبيعات|رقم المعاملات)/i,
  margin_tn: /\b(marge|marj|reb7|faida|chbiha el marge|chbih el marj|tay7a|habtat)\b|علاش (طاحت|هبطت) المارج|شنو سبب هبوط المارج|هامش الربح/i,
  receivables_tn: /\b(doyon|kriyat|impayes|chkon makhallasch|flousna|retard|mou7assala)\b|شكون ما خلصش|الديون|الفلوس اللي عند الكليونات/i,
  suppliers_tn: /\b(fournisseur|fournisseurs|fournissourat|mouzawidin|chrina min 3and chkon|chkon eli chrina min 3andou)\b|المزودين|الفورنيسورات|شكون المزود/i,
  // Dormant stock and stock below the reorder point are two different questions.
  dormant_tn: /\b(ra9da|dormant|dormants)\b|الراقدة/i,
  stock_tn: /\b(stock|sel3a|stok|naghes|rupture|chfama fel stock)\b|المخزون|شنوة اللي ناقص/i,
  best_customer_tn: /\b(a7sen client|top client|chkon yechri akther)\b|أحسن كليون|أكبر حريف/i,
}

/**
 * Follow-up questions offered after an answer. Every entry is a question the deterministic
 * router answers with status "ok" on the analytical dataset alone, with the tool named here
 * (checked by server/copilot-suggestions.test.ts). Nothing else may be suggested.
 */
export const COPILOT_FOLLOWUPS = {
  revenue: { question: "Quel est le chiffre d'affaires global ?", tool: "kpi_overview" },
  margin: { question: "Quelle est la marge brute ?", tool: "kpi_overview" },
  receivables: { question: "Quelles sont les créances clients ?", tool: "receivables" },
  overdue: { question: "Quels clients ont des paiements en retard ?", tool: "receivables" },
  lowStock: { question: "Quels produits sont à réapprovisionner ?", tool: "low_stock" },
  inventoryValue: { question: "Quelle est la valeur du stock ?", tool: "inventory_value" },
  agencies: { question: "Compare les agences", tool: "agency_comparison" },
  bestMarginAgency: { question: "Quelle agence a la meilleure marge ?", tool: "agency_comparison" },
  topCustomer: { question: "Quel est le meilleur client ?", tool: "top_customers" },
} as const
const ask = (...keys: (keyof typeof COPILOT_FOLLOWUPS)[]) => keys.map((key) => COPILOT_FOLLOWUPS[key].question)
const DEFAULT_FOLLOWUPS = ask("revenue", "margin", "receivables", "lowStock")
const FOLLOWUPS_BY_TOOL: Record<string, string[]> = {
  kpi_overview: ask("agencies", "topCustomer", "bestMarginAgency"),
  receivables: ask("overdue", "agencies", "topCustomer"),
  low_stock: ask("inventoryValue", "revenue", "margin"),
  inventory_value: ask("lowStock", "revenue", "margin"),
  agency_comparison: ask("bestMarginAgency", "receivables", "topCustomer"),
  top_customers: ask("overdue", "agencies", "margin"),
}

/** States the agencies and the period an answer really covers (same wording as the router). */
const scopeNote = (agencies: AgencyScope, from?: string, to?: string) =>
  `Périmètre : ${agencies === "*" ? "toutes les agences" : agencies.join(", ") || "aucune agence"} ; période : ${
    from || to ? `${from ?? "début"} → ${to ?? "fin"}` : "toutes dates"
  }.`
/** Stock and receivable positions are a situation at the as-of date, not a period total. */
const positionNote = (agencies: AgencyScope) =>
  `Périmètre : ${agencies === "*" ? "toutes les agences" : agencies.join(", ") || "aucune agence"} ; situation à la date d'arrêté (aucun filtre de période appliqué).`
/** Period words a user may type. The router does not interpret them: it only says so. */
const PERIOD_WORDS =
  /\b(janvier|fevrier|février|mars|avril|mai|juin|juillet|aout|août|septembre|octobre|novembre|decembre|décembre|trimestres?|semestres?|mois (?:dernier|precedent|précédent|en cours)|ce mois|cette annee|cette année|an dernier|annee derniere|année dernière|semaine|hier|aujourd'hui|20\d{2})\b/i
const periodNotInterpreted = (question: string, from?: string, to?: string) => {
  const word = from || to ? undefined : question.match(PERIOD_WORDS)?.[0]
  return word
    ? ` La période citée dans la question (« ${word} ») n'est pas interprétée : le calcul porte sur toutes les dates. Utilisez les filtres de date.`
    : ""
}

// Normalize text for token analysis (handles Arabic, Arabizi, and French)
function detectLanguage(text: string): "ar" | "tn" | "fr" {
  if (/[\u0600-\u06FF]/.test(text)) {
    return text.includes("شكون") || text.includes("قداش") || text.includes("علاش") ? "tn" : "ar"
  }
  if (/\b(9addech|chbiha|chkon|fama|chfama|kriyat|khalas|sel3a)\b/i.test(text)) {
    return "tn"
  }
  return "fr"
}

export async function processConversationalQuery(
  question: string,
  opts: {
    scope: AgencyScope
    explicitAgency?: string
    from?: string
    to?: string
    conversation?: Conversation
    erpDb?: ErpDatabase | null
    dataset?: Dataset
    apiKey?: string
    llm?: LlmProvider
  },
): Promise<CopilotAnswer> {
  const { scope, explicitAgency, from, to, conversation, erpDb } = opts
  const dataset = opts.dataset ?? defaultDataset()
  const lang = detectLanguage(question)
  const normQ = question.trim().toLowerCase()

  // 1. Context extraction from previous turns
  let contextTurn: CopilotTurnContext = {}
  if (conversation && conversation.messages.length > 0) {
    const userMsgs = conversation.messages.filter((m) => m.role === "user")
    const lastUserMsg = userMsgs.at(-1)?.content ?? ""

    // Agency named in the previous question, among the agencies of the dataset (no fixed list).
    const knownAgencies = [...new Set([...dataset.sales, ...dataset.inventory, ...dataset.receivables].map((row) => row.agency))]
    for (const a of knownAgencies) {
      if (lastUserMsg.toLowerCase().includes(a.toLowerCase())) {
        contextTurn.activeAgency = a
        break
      }
    }
    // Check last topic
    if (/\bmarges?\b/i.test(lastUserMsg) || ARABIC_PATTERNS.margin_tn.test(lastUserMsg)) {
      contextTurn.activeTopic = "margin"
    } else if (/\b(creances?|impayes?)\b/i.test(lastUserMsg) || ARABIC_PATTERNS.receivables_tn.test(lastUserMsg)) {
      contextTurn.activeTopic = "receivables"
    } else if (/\b(stocks?|dormant)\b/i.test(lastUserMsg) || ARABIC_PATTERNS.stock_tn.test(lastUserMsg)) {
      contextTurn.activeTopic = "inventory"
    } else if (/\b(fournisseurs?|achats?)\b/i.test(lastUserMsg) || ARABIC_PATTERNS.suppliers_tn.test(lastUserMsg)) {
      contextTurn.activeTopic = "suppliers"
    }
  }

  // 1.5 Refusals and greetings. Greetings are fixed texts: no model writes them.
  const HR_REGEX = /\b(salaires?|paie|fiches? de paie|bulletins?|remunerat|personnel|employes?|recrutement|embauche)\b/i
  if (HR_REGEX.test(normQ)) {
    return {
      status: "denied",
      tool: "guard",
      answer: "Cette demande concerne des données RH non autorisées pour votre rôle.",
      sources: [],
      filters: { agencies: scope, from, to },
      followups: ask("agencies", "revenue"),
    }
  }

  const isGreetingOrSmallTalk =
    /^(hi|hello|hey|bonjour|bonsoir|salut|slt|coucou|yo|qui es-tu|qui es tu|tu es qui|que peux-tu faire|que sais-tu faire|aide|help)\b/i.test(normQ) ||
    /\b(comme\s+cv|ca\s+va|ça\s+va|comment\s+vas-tu|kifesh\s+rak|cv\b)/i.test(normQ) ||
    /\b(chnowa\s+ahwelek|chnawa\s+a7welek|ahwelik)\b/i.test(normQ) ||
    /^(مرحبا|أهلا|اهلين|السلام عليكم|صباح الخير|مساء الخير|من أنت|شكون إنت|عسلامة|أهلين|شنو تنجم تعمل|ساعدني|مساعدة|شنوة أحوالك|شنو أحوالك)/i.test(normQ) ||
    // Whole message only: "chfama fel stock ?" is a question, not a greeting.
    /^(ahla|ahla bik|aslema|3asslema|slm|salam|chkoun enti|chbik|chfama|chnawa tnejem taamel|chnowa tnejem taamel|3awani)[\s?!.]*$/i.test(normQ) ||
    /^(merci|thanks|thank you|يعطيك الصحة|شكرا)/i.test(normQ) ||
    /^(ok|d'accord|super|parfait)[\s.!]*$/i.test(normQ) ||
    (normQ.length <= 3 && /^(hi|yo|cv|slm)$/i.test(normQ))

  if (isGreetingOrSmallTalk) {
    const reply = (answer: string): CopilotAnswer => ({
      status: "ok",
      tool: "conversation",
      answer,
      sources: [],
      filters: { agencies: scope, from, to },
      followups: DEFAULT_FOLLOWUPS,
    })
    // What the assistant really is and does, stated the same way in every greeting.
    const CAPABILITIES =
      "Je suis **AI-NÉGOCE Copilot**, un assistant à règles (réponses déterministes) : je reconnais un nombre limité de questions en français et je calcule la réponse sur les données autorisées de votre périmètre.\n\n" +
      "Questions prises en charge :\n" +
      "- **Chiffre d'affaires et marge brute** : total, par agence, sur la période des filtres de date.\n" +
      "- **Créances clients** : encours et part échue à la date d'arrêté.\n" +
      "- **Stock** : valeur du stock et articles sous le seuil de réapprovisionnement.\n" +
      "- **Clients et agences** : premier client, comparaison des agences.\n\n" +
      "Je ne calcule ni explication causale (« pourquoi »), ni tendance, ni prévision, et je n'interprète pas les périodes écrites en toutes lettres."

    if (/\b(comme\s+cv|ca\s+va|ça\s+va|kifesh\s+rak|cv\b)/i.test(normQ))
      return reply("Ça va très bien, merci ! Comment puis-je vous aider aujourd'hui ?")
    if (/^(merci|thanks|thank you|ok|d'accord|super|parfait|يعطيك الصحة|شكرا)/i.test(normQ))
      return reply("Je vous en prie ! Vous pouvez poser une autre question sur le chiffre d'affaires, la marge, les créances ou le stock.")
    if (lang !== "fr")
      // Derja and Arabic are not understood: say so instead of answering as if they were.
      return reply(
        `Bonjour ! ${CAPABILITIES}\n\nLe derja et l'arabe ne sont pas pris en charge : seuls quelques mots-clés sont reconnus, et la question comprise est alors rappelée en français dans la réponse.`,
      )
    return reply(`Bonjour ! ${CAPABILITIES}`)
  }

  // 2. Keyword spotting for Derja / Arabic: a match selects one French question of the router.
  // The answer then states which question was understood (see `interpreted` below).
  let resolvedQuestion = question
  if (lang !== "fr") {
    if (ARABIC_PATTERNS.sales_tn.test(normQ)) {
      resolvedQuestion = "Quel est le chiffre d'affaires ?"
    } else if (ARABIC_PATTERNS.margin_tn.test(normQ)) {
      resolvedQuestion = "Quelle est la marge brute ?"
    } else if (ARABIC_PATTERNS.receivables_tn.test(normQ)) {
      resolvedQuestion = "Quel est le montant total des créances clients ?"
    } else if (ARABIC_PATTERNS.best_customer_tn.test(normQ)) {
      resolvedQuestion = "Quel est le meilleur client ?"
    } else if (ARABIC_PATTERNS.dormant_tn.test(normQ)) {
      resolvedQuestion = "Quels articles sont en stock dormant ?"
    } else if (ARABIC_PATTERNS.stock_tn.test(normQ)) {
      resolvedQuestion = "Quels produits sont sous le seuil de réapprovisionnement ?"
    } else if (ARABIC_PATTERNS.suppliers_tn.test(normQ)) {
      resolvedQuestion = "Quels sont nos principaux achats fournisseurs ?"
    }
  }
  const routedQ = resolvedQuestion.trim().toLowerCase()
  const interpreted =
    resolvedQuestion === question
      ? ""
      : `Question comprise par mots-clés comme : « ${resolvedQuestion} » (le derja et l'arabe ne sont pas pris en charge). `
  // A "why" question only gets figures: say that no cause is computed.
  const noCausalAnalysis = /\b(pourquoi|causes?|expliqu\w*|raisons?)\b/i.test(routedQ)
    ? "Aucune analyse causale n'est calculée : seuls les chiffres ci-dessous sont établis. "
    : ""

  const effectiveAgencies = (agency?: string): AgencyScope => (!agency || agency === "all" || agency === "*" ? scope : [agency])
  /** Answer of a read-only tool, with the scope and the period really used. */
  const toolAnswer = (
    res: BusinessToolResult,
    used: { agency?: string; from?: string; to?: string; position?: boolean; lead?: string; metadata?: Record<string, unknown> } = {},
  ): CopilotAnswer => ({
    status: res.status,
    tool: res.tool,
    answer:
      res.status === "ok"
        ? `${interpreted}${used.lead ?? ""}${res.summary} ${
            used.position
              ? positionNote(effectiveAgencies(used.agency))
              : scopeNote(effectiveAgencies(used.agency), used.from, used.to) + periodNotInterpreted(question, used.from, used.to)
          }`
        : res.summary,
    table: res.table,
    sources: res.sources,
    filters: { agencies: scope, from: used.from, to: used.to },
    explanation: res.explanation,
    ...(used.metadata ? { metadata: used.metadata } : {}),
    followups: DEFAULT_FOLLOWUPS,
  })
  const ctx = { scope, erpDb, dataset }
  // The sandbox only holds the list of purchase invoices: no price, delay or balance analysis.
  const PURCHASES_LEAD = "Seule la liste des factures d'achat est disponible (aucune analyse de prix, de délai ou de solde fournisseur). "

  // 3. Follow-up on suppliers after a sales or margin question
  const isFollowUpSupplier = /\b(fournisseurs?|achats?|fournisseur)\b/i.test(routedQ) && (contextTurn.activeTopic === "margin" || contextTurn.activeTopic === "sales")

  if (isFollowUpSupplier) {
    const agency = explicitAgency ?? contextTurn.activeAgency
    return toolAnswer(toolGetSupplierPurchases({ agency, from, to, limit: 10 }, ctx), { agency, from, to, lead: PURCHASES_LEAD })
  }

  // 4. Deterministic router first: it is the reference implementation graded by the benchmark.
  const previousQuestion = conversation?.messages.filter((m) => m.role === "user").at(-1)?.content
  const baseResult = groundedAnswer(
    resolvedQuestion,
    {
      scope,
      explicitAgency,
      from,
      to,
    },
    dataset,
    { previousQuestion },
  )

  // 5. A router answer ("ok" or "denied") is returned as is, with supported follow-ups only.
  if (baseResult.status === "denied") {
    return {
      ...baseResult,
      followups: ask("agencies", "revenue"),
    }
  }

  if (baseResult.status === "ok") {
    return {
      ...baseResult,
      answer: `${interpreted}${noCausalAnalysis}${baseResult.answer}${periodNotInterpreted(question, from, to)}`,
      followups: FOLLOWUPS_BY_TOOL[baseResult.tool] ?? DEFAULT_FOLLOWUPS,
      explanation: "Calcul déterministe sur le jeu de données autorisé ; aucun modèle de langage n'écrit les chiffres.",
    }
  }

  // 5.5 A configured language model may only choose one allowlisted, read-only tool call.
  // Explicit UI filters always win; tool functions enforce the authenticated scope again.
  const llm = opts.llm ?? createLlmProvider()
  const plan = await planCopilotQuery({
    question,
    asOf: dataset.metadata.asOf,
    llm,
    conversation,
  })
  if (plan && plan.intent !== "unsupported") {
    const agency = explicitAgency ?? plan.agency
    const planFrom = from ?? plan.from
    const planTo = to ?? plan.to
    const metadata = { planner: llm.name, language: plan.language }
    const period = { agency, from: planFrom, to: planTo, metadata }
    const position = { agency, position: true, metadata }
    switch (plan.intent) {
      case "sales_invoices":
        return toolAnswer(toolListSalesInvoices({ agency, from: planFrom, to: planTo, limit: 50 }, ctx), period)
      case "sales_summary":
        return toolAnswer(toolGetSalesSummary({ agency, from: planFrom, to: planTo }, ctx), period)
      case "margin_analysis":
        return toolAnswer(toolGetMarginAnalysis({ agency, from: planFrom, to: planTo }, ctx), period)
      case "customer_receivables":
        return toolAnswer(toolGetCustomerReceivables({ agency, overdueOnly: plan.overdueOnly, limit: 20 }, ctx), position)
      case "supplier_purchases":
        return toolAnswer(toolGetSupplierPurchases({ agency, from: planFrom, to: planTo, limit: 20 }, ctx), { ...period, lead: PURCHASES_LEAD })
      case "slow_inventory":
        return toolAnswer(toolGetSlowMovingInventory({ agency, limit: 20 }, ctx), position)
      case "product_stock":
        return toolAnswer(toolGetProductStock({ agency, query: plan.query, lowStockOnly: plan.lowStockOnly, limit: 25 }, ctx), position)
      case "compare_branches":
        // This tool compares every agency of the authenticated scope.
        return toolAnswer(toolCompareBranches({ metric: plan.metric ?? "revenue", from: planFrom, to: planTo }, ctx), { from: planFrom, to: planTo, metadata })
    }
  }

  // 6. Questions the router declines but a read-only tool can answer from the ERP sandbox.
  if (/\b(fournisseurs?|achats?)\b/i.test(routedQ)) {
    return toolAnswer(toolGetSupplierPurchases({ agency: explicitAgency, from, to }, ctx), { agency: explicitAgency, from, to, lead: PURCHASES_LEAD })
  }

  if (/\b(dormants?|inactifs?)\b/i.test(routedQ)) {
    // "depuis plus de 180 jours": the threshold of the question is the one applied.
    const days = Number(routedQ.match(/\b(\d{2,4})\s*(?:jours|j)\b/)?.[1])
    return toolAnswer(
      toolGetSlowMovingInventory({ agency: explicitAgency, ...(days > 0 ? { daysThreshold: days } : {}) }, ctx),
      { agency: explicitAgency, position: true },
    )
  }

  if (/\b(pourquoi|cause|baisse|chute)\b/i.test(routedQ) && /\bmarges?\b/i.test(routedQ)) {
    return toolAnswer(toolGetMarginAnalysis({ agency: explicitAgency, from, to }, ctx), {
      agency: explicitAgency,
      from,
      to,
      lead: "Aucune explication causale n'est calculée ; voici la marge décomposée par famille sur le périmètre demandé. ",
    })
  }

  // Fallback to base result unsupported message
  return {
    ...baseResult,
    followups: DEFAULT_FOLLOWUPS,
  }
}
