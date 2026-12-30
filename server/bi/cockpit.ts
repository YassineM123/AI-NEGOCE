import type { AgencyScope } from "../auth.js"
import { ErpDatabase, shiftMonth } from "../erp-db.js"
import {
  calcPctChange,
  round1,
  round3,
  safePct,
  resolvePeriodDates,
  buildFilterClauses,
  costCoverageOf,
  COSTED_LINE_SQL,
  marginFigures,
  openPurchaseOrderSql,
  salesLineSum,
  MARGIN_GLOSSARY,
  UNAVAILABLE_REASON_LABELS,
} from "./semantic.js"
import type { BiUniversalFilters, BusinessAlert, ExecutiveCockpitResponse } from "./types.js"

interface SalesTotalsRow {
  revenue: number
  costedRevenue: number
  cost: number
  costedLines: number
  missingCostLines: number
  uncostedRevenue: number
  invoicesCount: number
  creditNotesCount: number
}

/** Net sales of a period; margins are restricted to the lines whose cost is known (DAT-05). */
const SALES_TOTALS_SELECT = `SELECT ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost,
            ${salesLineSum("costedLines")} costedLines,
            ${salesLineSum("missingCostLines")} missingCostLines,
            ${salesLineSum("uncostedRevenue")} uncostedRevenue,
            count(DISTINCT CASE WHEN s.doc_type = 'invoice' THEN s.id END) invoicesCount,
            count(DISTINCT CASE WHEN s.doc_type = 'credit_note' THEN s.id END) creditNotesCount
       FROM sales_invoices s
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id`

export function computeExecutiveCockpit(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): ExecutiveCockpitResponse {
  const { asOf, period, range, previousRange } = resolvePeriodDates(db, filters.period, filters.from, filters.to)
  const currentFilters: BiUniversalFilters = { ...filters, from: range.from, to: range.to }
  const prevFilters: BiUniversalFilters = previousRange ? { ...filters, from: previousRange.from, to: previousRange.to } : {}

  const inScope = db.scopeFilter(scope)

  // 1. Sales & Gross Margin (Current Period)
  const curSalesClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "s.invoice_date",
    customerCol: "s.customer_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
    repCol: "s.representative_id",
  })

  const curSales = db.one<SalesTotalsRow>(
    `${SALES_TOTALS_SELECT}
      WHERE s.status = 'posted' AND ${curSalesClause.whereClause}`,
    ...curSalesClause.params,
  )

  // Previous Period Sales
  let prevSales: SalesTotalsRow | null = null
  if (previousRange) {
    const prevSalesClause = buildFilterClauses(db, scope, prevFilters, {
      agencyCol: "s.agency_id",
      dateCol: "s.invoice_date",
      customerCol: "s.customer_id",
      categoryCol: "p.category_id",
      productCol: "p.id",
      repCol: "s.representative_id",
    })
    prevSales = db.one<SalesTotalsRow>(
      `${SALES_TOTALS_SELECT}
        WHERE s.status = 'posted' AND ${prevSalesClause.whereClause}`,
      ...prevSalesClause.params,
    )
  }

  // Margin = costed revenue - cost: a line without cost never counts as 100 % margin (DAT-05).
  const curRevenue = round3(curSales.revenue)
  const curFigures = marginFigures(curSales)
  const curMargin = curFigures.margin
  const costCoverage = costCoverageOf(curSales)
  const prevRevenue = prevSales ? round3(prevSales.revenue) : null
  const prevFigures = prevSales ? marginFigures(prevSales) : null
  const prevMargin = prevFigures ? prevFigures.margin : null

  // Glossary (BI-18): taux de marque = marge / CA HT ; taux de marge = marge / coût.
  const curMarkupRate = curFigures.markupRate // taux de marque
  const prevMarkupRate = prevFigures ? prevFigures.markupRate : null
  const curMarginRate = curFigures.marginRate // taux de marge
  const prevMarginRate = prevFigures ? prevFigures.marginRate : null
  const missingCostNote =
    costCoverage.missingCostLines > 0 ? ` · ${costCoverage.missingCostLines} ligne(s) sans coût exclue(s)` : ""

  // 2. Purchases (Current & Previous)
  const curPurchClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "f.agency_id",
    dateCol: "f.invoice_date",
    supplierCol: "f.supplier_id",
  })
  const curPurchases = db.one<{ totalHt: number }>(
    `SELECT coalesce(sum(f.total_ht), 0) totalHt
       FROM supplier_invoices f
      WHERE f.status != 'cancelled' AND ${curPurchClause.whereClause}`,
    ...curPurchClause.params,
  ).totalHt

  let prevPurchases: number | null = null
  if (previousRange) {
    const prevPurchClause = buildFilterClauses(db, scope, prevFilters, {
      agencyCol: "f.agency_id",
      dateCol: "f.invoice_date",
      supplierCol: "f.supplier_id",
    })
    prevPurchases = db.one<{ totalHt: number }>(
      `SELECT coalesce(sum(f.total_ht), 0) totalHt
         FROM supplier_invoices f
        WHERE f.status != 'cancelled' AND ${prevPurchClause.whereClause}`,
      ...prevPurchClause.params,
    ).totalHt
  }

  // 3. Receivables & Overdue
  const recvClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "r.agency_id",
    customerCol: "r.customer_id",
  })
  const receivables = db.one<{ outstanding: number; overdue: number }>(
    `SELECT coalesce(sum(r.outstanding), 0) outstanding,
            coalesce(sum(CASE WHEN r.due_date < ? THEN r.outstanding END), 0) overdue
       FROM receivables r
      WHERE r.outstanding > 0 AND ${recvClause.whereClause}`,
    asOf,
    ...recvClause.params,
  )

  // 4. Supplier invoices, cumulative TTC (BI-05). This is NOT a payable: the model has no
  // supplier-payment table, so what is still owed cannot be derived. The payables card is null.
  const supplierInvoicedClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "f.agency_id",
    supplierCol: "f.supplier_id",
  })
  const supplierInvoicedTtc = db.one<{ totalTtc: number }>(
    `SELECT coalesce(sum(f.total_ttc), 0) totalTtc
       FROM supplier_invoices f
      WHERE f.status != 'cancelled' AND ${supplierInvoicedClause.whereClause}`,
    ...supplierInvoicedClause.params,
  ).totalTtc

  // 5. Inventory & Stock Dormant
  const invClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "i.agency_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
  })
  const stockSummary = db.one<{ totalValue: number }>(
    `SELECT coalesce(sum(i.current_quantity * i.unit_cost), 0) totalValue
       FROM inventory i
       JOIN products p ON p.id = i.product_id
      WHERE i.current_quantity > 0 AND ${invClause.whereClause}`,
    ...invClause.params,
  ).totalValue

  const stockAging = db.one<{ active: number; watch: number; dormant: number }>(
    `SELECT coalesce(sum(CASE WHEN age < 90 THEN val END), 0) active,
            coalesce(sum(CASE WHEN age BETWEEN 90 AND 180 THEN val END), 0) watch,
            coalesce(sum(CASE WHEN age IS NULL OR age > 180 THEN val END), 0) dormant
       FROM (SELECT i.current_quantity * i.unit_cost val,
                    julianday(?) - julianday((SELECT max(m.date) FROM stock_movements m
                      WHERE m.product_id = i.product_id AND m.agency_id = i.agency_id AND m.type = 'sale')) age
               FROM inventory i
               JOIN products p ON p.id = i.product_id
              WHERE i.current_quantity > 0 AND ${invClause.whereClause})`,
    asOf,
    ...invClause.params,
  )

  // 6. Cash Inflows (Encaissements réels sur la période)
  const payClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "p.payment_date",
    customerCol: "p.customer_id",
  })
  const cashInflow = db.one<{ totalCollected: number }>(
    `SELECT coalesce(sum(p.amount), 0) totalCollected
       FROM payments p
       JOIN sales_invoices s ON s.id = p.sales_invoice_id
      WHERE ${payClause.whereClause}`,
    ...payClause.params,
  ).totalCollected

  // 7. Open Purchase Orders (Commandes fournisseurs en cours)
  const poClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "po.agency_id",
    supplierCol: "po.supplier_id",
  })
  const openOrders = db.one<{ count: number; totalHt: number }>(
    `SELECT count(*) count, coalesce(sum(po.total_ht), 0) totalHt
       FROM purchase_orders po
      WHERE ${openPurchaseOrderSql("po.status")} AND ${poClause.whereClause}`,
    ...poClause.params,
  )

  // 8. Commercial objectives (BI-01): the model has no objective table. Nothing is derived from
  // N-1 or from the current revenue: both cards are returned as null with a reason.

  // 9. 12-Month Monthly Trend (CA, Marge, Achats)
  // The trend carries the same customer / category / product / representative / supplier filters as
  // the cards (BI-11): only its window differs (12 rolling months).
  const trendStart = shiftMonth(asOf, -11).slice(0, 7) + "-01"
  const trendFilters: BiUniversalFilters = { ...filters, from: trendStart, to: asOf }
  const trendSalesClause = buildFilterClauses(db, scope, trendFilters, {
    agencyCol: "s.agency_id",
    dateCol: "s.invoice_date",
    customerCol: "s.customer_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
    repCol: "s.representative_id",
  })
  const trendPurchClause = buildFilterClauses(db, scope, trendFilters, {
    agencyCol: "f.agency_id",
    dateCol: "f.invoice_date",
    supplierCol: "f.supplier_id",
  })
  const monthlyTrend = db.all<{ month: string; revenue: number; costedRevenue: number; cost: number; purchases: number }>(
    `SELECT substr(d.date, 1, 7) month,
            coalesce(sum(d.sales_ht), 0) revenue,
            coalesce(sum(d.costed_ht), 0) costedRevenue,
            coalesce(sum(d.sales_cost), 0) cost,
            coalesce(sum(d.purch_ht), 0) purchases
       FROM (
         SELECT s.invoice_date date,
                CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END sales_ht,
                CASE WHEN ${COSTED_LINE_SQL} THEN CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END ELSE 0 END costed_ht,
                CASE WHEN ${COSTED_LINE_SQL} THEN CASE s.doc_type WHEN 'credit_note' THEN -l.line_cost ELSE l.line_cost END ELSE 0 END sales_cost,
                0 purch_ht
           FROM sales_invoices s
           JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
           JOIN products p ON p.id = l.product_id
          WHERE s.status = 'posted' AND ${trendSalesClause.whereClause}
         UNION ALL
         SELECT f.invoice_date date, 0, 0, 0, f.total_ht
           FROM supplier_invoices f
          WHERE f.status != 'cancelled' AND ${trendPurchClause.whereClause}
       ) d
      GROUP BY month ORDER BY month ASC`,
    ...trendSalesClause.params,
    ...trendPurchClause.params,
  ).map((m) => ({
    month: m.month,
    revenue: round3(m.revenue),
    margin: marginFigures(m).margin,
    purchases: round3(m.purchases),
  }))

  // 10. Performance by Agency
  const agencyClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "a.id",
    dateCol: "s.invoice_date",
  })
  const agenciesPerformance = db.all<{
    agency: string
    revenue: number
    costedRevenue: number
    cost: number
    prevRevenue: number
  }>(
    `SELECT a.name agency,
            ${salesLineSum("revenue", "s.invoice_date BETWEEN ? AND ?")} revenue,
            ${salesLineSum("costedRevenue", "s.invoice_date BETWEEN ? AND ?")} costedRevenue,
            ${salesLineSum("cost", "s.invoice_date BETWEEN ? AND ?")} cost,
            ${salesLineSum("revenue", "s.invoice_date BETWEEN ? AND ?")} prevRevenue
       FROM agencies a
       LEFT JOIN sales_invoices s ON s.agency_id = a.id AND s.status = 'posted'
       LEFT JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
      WHERE ${inScope("a.id")}
      GROUP BY a.id ORDER BY revenue DESC`,
    range.from,
    range.to,
    range.from,
    range.to,
    range.from,
    range.to,
    previousRange?.from ?? "",
    previousRange?.to ?? "",
  ).map((a) => {
    const rev = round3(a.revenue)
    const figures = marginFigures(a)
    return {
      agency: a.agency,
      revenue: rev,
      margin: figures.margin,
      markupRate: figures.markupRate,
      sharePct: curRevenue > 0 ? round1((rev / curRevenue) * 100)! : 0,
      growthPct: a.prevRevenue > 0 ? calcPctChange(rev, a.prevRevenue) : null,
    }
  })

  // 11. Alerts / Anomalies for Cockpit
  const anomalies: BusinessAlert[] = []
  if (curMarkupRate !== null && prevMarkupRate !== null && curMarkupRate < prevMarkupRate - 3) {
    anomalies.push({
      id: "alert_margin_drop_global",
      severity: "critical",
      category: "margin",
      title: `Chute globale du ${MARGIN_GLOSSARY.tauxDeMarque.label.toLowerCase()}`,
      subject: `Taux actuel : ${curMarkupRate}% (vs ${prevMarkupRate}% en N-1)`,
      detail: `Perte de ${round1(prevMarkupRate - curMarkupRate)} points de marque sur la période.`,
      threshold: "-3.0 pts",
      detectedAt: asOf,
      linkAction: { tab: "profitability" },
    })
  }
  if (receivables.overdue > 1000) {
    anomalies.push({
      id: "alert_receivables_overdue",
      severity: "warning",
      category: "receivables",
      title: "Créances échues significatives",
      subject: `${round3(receivables.overdue)} DT échus`,
      detail: `${safePct(receivables.overdue, receivables.outstanding) ?? 0}% du total des créances clients est en retard.`,
      threshold: "> 1 000 DT",
      detectedAt: asOf,
      linkAction: { tab: "finance" },
    })
  }
  if (stockAging.dormant > 5000) {
    anomalies.push({
      id: "alert_dormant_stock",
      severity: "warning",
      category: "stock",
      title: "Immobilisation en stock dormant",
      subject: `${round3(stockAging.dormant)} DT (> 180 jours sans vente)`,
      detail: "Articles nécessitant un déstockage prioritaire ou promotion commerciale.",
      threshold: "> 5 000 DT",
      detectedAt: asOf,
      linkAction: { tab: "inventory" },
    })
  }

  // Construct structured KPI cards with formulas and metadata
  const kpis: ExecutiveCockpitResponse["kpis"] = {
    revenueHt: {
      id: "KPI_REV_HT",
      label: "Chiffre d’affaires HT",
      value: curRevenue,
      previousValue: prevRevenue,
      deltaPct: calcPctChange(curRevenue, prevRevenue),
      unit: "DT",
      subtitle:
        `${curSales.invoicesCount} facture(s)` +
        (curSales.creditNotesCount > 0 ? ` · ${curSales.creditNotesCount} avoir(s) déduit(s)` : ""),
      tone: "blue",
      tooltip: "Ventes nettes facturées hors taxes, après déduction des avoirs",
      formula: "Somme(Lignes HT) - Somme(Avoirs HT)",
    },
    grossMargin: {
      id: "KPI_GROSS_MARGIN",
      label: "Marge brute",
      value: curMargin,
      previousValue: prevMargin,
      deltaPct: calcPctChange(curMargin, prevMargin),
      unit: "DT",
      subtitle: (curMarkupRate !== null ? `${curMarkupRate} % du CA net` : "CA nul") + missingCostNote,
      tone: "green",
      tooltip: "Gain brut réalisé sur les ventes dont le coût de revient est connu",
      formula: "CA net HT des lignes à coût connu - Coût des ventes HT",
    },
    markupRate: {
      id: "KPI_MARKUP_RATE",
      label: MARGIN_GLOSSARY.tauxDeMarque.label,
      value: curMarkupRate,
      unavailableReason: curMarkupRate === null ? "no_revenue" : null,
      previousValue: prevMarkupRate,
      deltaPct: null,
      deltaPts: prevMarkupRate !== null && curMarkupRate !== null ? round1(curMarkupRate - prevMarkupRate) : null,
      unit: "%",
      subtitle: prevMarkupRate !== null ? `vs ${prevMarkupRate} % en N-1` : "N-1 non dispo",
      tone: "green",
      tooltip: "Marge brute exprimée en pourcentage du chiffre d'affaires",
      formula: MARGIN_GLOSSARY.tauxDeMarque.formula,
    },
    marginRate: {
      id: "KPI_MARGIN_RATE",
      label: MARGIN_GLOSSARY.tauxDeMarge.label,
      value: curMarginRate,
      unavailableReason: curMarginRate === null ? "no_cost_of_sales" : null,
      previousValue: prevMarginRate,
      deltaPct: null,
      deltaPts: prevMarginRate !== null && curMarginRate !== null ? round1(curMarginRate - prevMarginRate) : null,
      unit: "%",
      subtitle: "sur coût de revient",
      tone: "purple",
      tooltip: "Marge brute rapportée au coût d'achat des marchandises",
      formula: MARGIN_GLOSSARY.tauxDeMarge.formula,
    },
    purchasesHt: {
      id: "KPI_PURCHASES_HT",
      label: "Achats fournisseurs HT",
      value: round3(curPurchases),
      previousValue: prevPurchases,
      deltaPct: calcPctChange(curPurchases, prevPurchases),
      unit: "DT",
      subtitle: "Factures d'achat validées",
      tone: "amber",
      tooltip: "Total des achats facturés par les fournisseurs sur la période",
      formula: "Somme(Factures fournisseurs HT)",
    },
    receivablesTotal: {
      id: "KPI_RECEIVABLES_TOTAL",
      label: "Créances clients",
      value: round3(receivables.outstanding),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: "Soldes ouverts à recouvrer",
      tone: "blue",
      tooltip: "Total des factures clients émises et non encore soldées",
      formula: "Somme(Encours clients TTC)",
    },
    receivablesOverdue: {
      id: "KPI_RECEIVABLES_OVERDUE",
      label: "Créances échues",
      value: round3(receivables.overdue),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: `${safePct(receivables.overdue, receivables.outstanding) ?? 0} % du total`,
      tone: "red",
      tooltip: "Factures dont la date d'échéance contractuelle est dépassée",
      formula: "Somme(Encours où date_échéance < as_of)",
    },
    supplierPayables: {
      id: "KPI_SUPPLIER_PAYABLES",
      label: "Dettes fournisseurs",
      value: null,
      unavailableReason: "supplier_payments_missing",
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: `Non disponible — ${UNAVAILABLE_REASON_LABELS.supplier_payments_missing}`,
      tone: "amber",
      tooltip: "Solde restant dû aux fournisseurs : non calculable sans les règlements fournisseurs",
      formula: "Factures fournisseurs TTC - Règlements fournisseurs (table absente)",
    },
    supplierInvoicedTtc: {
      id: "KPI_SUPPLIER_INVOICED_TTC",
      label: "Achats facturés cumulés (TTC)",
      value: round3(supplierInvoicedTtc),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: `Toutes périodes · dettes fournisseurs N/D (${UNAVAILABLE_REASON_LABELS.supplier_payments_missing})`,
      tone: "amber",
      tooltip:
        "Cumul TTC des factures fournisseurs non annulées, toutes périodes confondues. Ce n'est pas un encours de dettes",
      formula: "Somme(Factures fournisseurs TTC non annulées)",
    },
    inventoryValuation: {
      id: "KPI_INVENTORY_VALUATION",
      label: "Valeur du stock",
      value: round3(stockSummary),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: "au coût d'achat unitaire",
      tone: "purple",
      tooltip: "Valorisation du stock physique présent dans les dépôts",
      formula: "Somme(Quantité × Coût unitaire)",
    },
    dormantInventory: {
      id: "KPI_DORMANT_INVENTORY",
      label: "Stock dormant (> 180 j)",
      value: round3(stockAging.dormant),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: stockSummary > 0 ? `${round1((stockAging.dormant / stockSummary) * 100)} % du stock` : "0 %",
      tone: "red",
      tooltip: "Articles en stock sans aucun mouvement de vente depuis plus de 6 mois",
      formula: "Somme(Stock × Coût) où dernier_mouvement_vente > 180j",
    },
    cashInflow: {
      id: "KPI_CASH_INFLOW",
      label: "Encaissements réels",
      value: round3(cashInflow),
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: "Règlements encaissés",
      tone: "green",
      tooltip: "Total des encaissements enregistrés en banque ou caisse",
      formula: "Somme(Règlements perçus sur la période)",
    },
    openOrdersCount: {
      id: "KPI_OPEN_ORDERS",
      label: "Commandes achats en cours",
      value: openOrders.count,
      previousValue: null,
      deltaPct: null,
      unit: "u",
      subtitle: `${round3(openOrders.totalHt)} DT en commande`,
      tone: "blue",
      tooltip: "Bons de commande fournisseurs ni facturés ni annulés",
      formula: "Nombre de commandes d'achat dont le statut n'est ni « invoiced » ni « cancelled »",
    },
    salesTarget: {
      id: "KPI_SALES_TARGET",
      label: "Objectif commercial",
      value: null,
      unavailableReason: "no_target_table",
      previousValue: null,
      deltaPct: null,
      unit: "DT",
      subtitle: `Non disponible — ${UNAVAILABLE_REASON_LABELS.no_target_table}`,
      tone: "blue",
      tooltip: "Objectif de chiffre d'affaires : aucune table d'objectifs n'est chargée dans le modèle",
      formula: "Objectif saisi par la direction (aucune source disponible)",
    },
    targetAchievementRate: {
      id: "KPI_TARGET_ACHIEVEMENT",
      label: "Réalisation objectif",
      value: null,
      unavailableReason: "no_target_table",
      previousValue: null,
      deltaPct: null,
      unit: "%",
      subtitle: `Non disponible — ${UNAVAILABLE_REASON_LABELS.no_target_table}`,
      tone: "blue",
      tooltip: "Réalisation du chiffre d'affaires par rapport à l'objectif : non calculable sans objectif chargé",
      formula: "(CA réalisé / Objectif) × 100",
    },
  }

  return {
    asOf,
    period,
    range,
    previousRange,
    filters,
    kpis,
    costCoverage,
    monthlyTrend,
    agenciesPerformance,
    inventoryAgingSummary: {
      active: round3(stockAging.active),
      watch: round3(stockAging.watch),
      dormant: round3(stockAging.dormant),
    },
    recentAnomalies: anomalies,
  }
}
