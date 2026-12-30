import type { AgencyScope } from "../auth.js"
import { ErpDatabase } from "../erp-db.js"
import {
  round1,
  round3,
  resolvePeriodDates,
  buildFilterClauses,
  costCoverageOf,
  marginFigures,
  salesLineSum,
  COSTED_LINE_SQL,
} from "./semantic.js"
import type { BiUniversalFilters, ProfitabilityResponse } from "./types.js"

/** Number of loss-making lines listed in the payload; the KPIs are aggregated over all of them (BI-09). */
export const NEGATIVE_MARGIN_LIST_LIMIT = 25

export function computeProfitability(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): ProfitabilityResponse {
  const { asOf, range, previousRange } = resolvePeriodDates(db, filters.period, filters.from, filters.to)
  const currentFilters: BiUniversalFilters = { ...filters, from: range.from, to: range.to }
  const prevFilters: BiUniversalFilters = previousRange ? { ...filters, from: previousRange.from, to: previousRange.to } : {}

  // 1. Current Period Margin Totals
  const curClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "s.invoice_date",
    customerCol: "s.customer_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
    repCol: "s.representative_id",
  })

  const curTotals = db.one<{
    costedRevenue: number
    cost: number
    costedLines: number
    missingCostLines: number
    uncostedRevenue: number
  }>(
    `SELECT ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost,
            ${salesLineSum("costedLines")} costedLines,
            ${salesLineSum("missingCostLines")} missingCostLines,
            ${salesLineSum("uncostedRevenue")} uncostedRevenue
       FROM sales_invoices s
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}`,
    ...curClause.params,
  )

  let prevTotals = { costedRevenue: 0, cost: 0 }
  if (previousRange) {
    const prevClause = buildFilterClauses(db, scope, prevFilters, {
      agencyCol: "s.agency_id",
      dateCol: "s.invoice_date",
      customerCol: "s.customer_id",
      categoryCol: "p.category_id",
      productCol: "p.id",
      repCol: "s.representative_id",
    })
    prevTotals = db.one<{ costedRevenue: number; cost: number }>(
      `SELECT ${salesLineSum("costedRevenue")} costedRevenue,
              ${salesLineSum("cost")} cost
         FROM sales_invoices s
         JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
         JOIN products p ON p.id = l.product_id
        WHERE s.status = 'posted' AND ${prevClause.whereClause}`,
      ...prevClause.params,
    )
  }

  // Margins are computed on the lines whose cost is known (DAT-05); the others are only counted.
  const curFigures = marginFigures(curTotals)
  const prevFigures = marginFigures(prevTotals)
  const curMargin = curFigures.margin
  const prevMargin = previousRange ? prevFigures.margin : 0

  // Glossary (BI-18): markupRate = taux de marque (marge / CA HT) ; marginRate = taux de marge (marge / coût).
  const curMarkupRate = curFigures.markupRate
  const prevMarkupRate = previousRange ? prevFigures.markupRate : null
  const curMarginRate = curFigures.marginRate

  // 2. Deterministic 4-Factor Waterfall Decomposition
  // Price, Purchase Cost, Commercial Discounts, Mix & Volume
  type ProductAgg = {
    productId: string
    qty: number
    gross: number
    revenue: number
    cost: number
  }

  const getProductAggs = (from: string, to: string) => {
    const filterCopy = { ...filters, from, to }
    const clause = buildFilterClauses(db, scope, filterCopy, {
      agencyCol: "s.agency_id",
      dateCol: "s.invoice_date",
      customerCol: "s.customer_id",
      categoryCol: "p.category_id",
      productCol: "p.id",
      repCol: "s.representative_id",
    })
    return db.all<ProductAgg>(
      `SELECT p.id productId,
              sum(CASE s.doc_type WHEN 'credit_note' THEN -l.quantity ELSE l.quantity END) qty,
              sum(CASE s.doc_type WHEN 'credit_note' THEN -1 ELSE 1 END * l.quantity * l.unit_price) gross,
              sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END) revenue,
              sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_cost ELSE l.line_cost END) cost
         FROM sales_invoice_lines l
         JOIN sales_invoices s ON s.id = l.sales_invoice_id
         JOIN products p ON p.id = l.product_id
        WHERE s.status = 'posted' AND ${COSTED_LINE_SQL} AND ${clause.whereClause}
        GROUP BY p.id`,
      ...clause.params,
    )
  }

  const curProducts = getProductAggs(range.from, range.to)
  const prevProductsMap = new Map(
    previousRange ? getProductAggs(previousRange.from, previousRange.to).map((p) => [p.productId, p]) : [],
  )

  let priceEffect = 0
  let costEffect = 0
  let discountEffect = 0

  for (const cp of curProducts) {
    const pp = prevProductsMap.get(cp.productId)
    if (!pp || !pp.qty || !cp.qty) continue
    const curUnitGross = cp.gross / cp.qty
    const prevUnitGross = pp.gross / pp.qty
    const curUnitCost = cp.cost / cp.qty
    const prevUnitCost = pp.cost / pp.qty
    const curUnitDiscount = (cp.gross - cp.revenue) / cp.qty
    const prevUnitDiscount = (pp.gross - pp.revenue) / pp.qty

    priceEffect += cp.qty * (curUnitGross - prevUnitGross)
    costEffect -= cp.qty * (curUnitCost - prevUnitCost)
    discountEffect -= cp.qty * (curUnitDiscount - prevUnitDiscount)
  }

  const totalGap = round3(curMargin - prevMargin)
  const roundPrice = round3(priceEffect)
  const roundCost = round3(costEffect)
  const roundDiscount = round3(discountEffect)
  const mixVolumeEffect = round3(totalGap - (roundPrice + roundCost + roundDiscount))

  // 3. Negative Margin Sales Detection
  // BI-09: the loss and the number of lines come from their own aggregate over the whole period;
  // the list below is only the worst NEGATIVE_MARGIN_LIST_LIMIT lines.
  const NEGATIVE_MARGIN_FROM = `FROM sales_invoice_lines l
       JOIN sales_invoices s ON s.id = l.sales_invoice_id
       JOIN customers c ON c.id = s.customer_id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND s.doc_type = 'invoice'
        AND ${COSTED_LINE_SQL} AND l.line_ht < l.line_cost
        AND ${curClause.whereClause}`
  const negativeTotals = db.one<{ lossAmount: number; linesCount: number }>(
    `SELECT coalesce(sum(l.line_cost - l.line_ht), 0) lossAmount, count(*) linesCount
       ${NEGATIVE_MARGIN_FROM}`,
    ...curClause.params,
  )
  const negativeSales = db.all<{
    invoiceNumber: string
    date: string
    customer: string
    product: string
    quantity: number
    unitPrice: number
    unitCost: number
    lineHt: number
    lineCost: number
  }>(
    `SELECT s.number invoiceNumber, s.invoice_date date, c.name customer,
            p.name product, l.quantity, l.unit_price unitPrice, l.unit_cost unitCost,
            l.line_ht lineHt, l.line_cost lineCost
       ${NEGATIVE_MARGIN_FROM}
      ORDER BY (l.line_cost - l.line_ht) DESC, l.id ASC LIMIT ${NEGATIVE_MARGIN_LIST_LIMIT}`,
    ...curClause.params,
  ).map((r) => ({
    invoiceNumber: r.invoiceNumber,
    date: r.date,
    customer: r.customer,
    product: r.product,
    quantity: r.quantity,
    unitPrice: round3(r.unitPrice),
    unitCost: round3(r.unitCost),
    lossAmount: round3(r.lineCost - r.lineHt),
  }))

  // 4. Margin by Category (with N-1 comparison), under the same customer / category / product /
  // representative filters as the KPIs (BI-11); the two date windows are applied inside the sums.
  const categoryClause = buildFilterClauses(db, scope, { ...filters, from: undefined, to: undefined }, {
    agencyCol: "s.agency_id",
    customerCol: "s.customer_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
    repCol: "s.representative_id",
  })
  const marginByCategory = db.all<{
    id: string
    name: string
    revenue: number
    costedRevenue: number
    cost: number
    prevCostedRevenue: number
    prevCost: number
  }>(
    `SELECT pc.id, pc.name,
            ${salesLineSum("revenue", "s.invoice_date BETWEEN ? AND ?")} revenue,
            ${salesLineSum("costedRevenue", "s.invoice_date BETWEEN ? AND ?")} costedRevenue,
            ${salesLineSum("cost", "s.invoice_date BETWEEN ? AND ?")} cost,
            ${salesLineSum("costedRevenue", "s.invoice_date BETWEEN ? AND ?")} prevCostedRevenue,
            ${salesLineSum("cost", "s.invoice_date BETWEEN ? AND ?")} prevCost
       FROM product_categories pc
       JOIN products p ON p.category_id = pc.id
       JOIN sales_invoice_lines l ON l.product_id = p.id
       JOIN sales_invoices s ON s.id = l.sales_invoice_id
      WHERE s.status = 'posted' AND ${categoryClause.whereClause}
      GROUP BY pc.id ORDER BY revenue DESC`,
    range.from,
    range.to,
    range.from,
    range.to,
    range.from,
    range.to,
    previousRange?.from ?? "",
    previousRange?.to ?? "",
    previousRange?.from ?? "",
    previousRange?.to ?? "",
    ...categoryClause.params,
  ).map((c) => {
    const rev = round3(c.revenue)
    const cur = marginFigures(c)
    const prev = marginFigures({ costedRevenue: c.prevCostedRevenue, cost: c.prevCost })
    const curRate = cur.markupRate
    const prevRate = prev.costedRevenue > 0 ? prev.markupRate : null
    return {
      id: c.id,
      name: c.name,
      revenue: rev,
      cost: cur.cost,
      margin: cur.margin,
      markupRate: curRate,
      previousMarkupRate: prevRate,
      deltaPts: curRate !== null && prevRate !== null ? round1(curRate - prevRate) : null,
    }
  })

  // 5. Margin by Customer
  const marginByCustomer = db.all<{
    id: string
    name: string
    revenue: number
    costedRevenue: number
    cost: number
  }>(
    `SELECT c.id, c.name,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost
       FROM customers c
       JOIN sales_invoices s ON s.customer_id = c.id
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY c.id ORDER BY (costedRevenue - cost) DESC LIMIT 20`,
    ...curClause.params,
  ).map((c) => {
    const figures = marginFigures(c)
    return {
      id: c.id,
      name: c.name,
      revenue: round3(c.revenue),
      cost: figures.cost,
      margin: figures.margin,
      markupRate: figures.markupRate,
    }
  })

  return {
    asOf,
    range,
    previousRange,
    kpis: {
      grossMargin: curMargin,
      marginGrowthPts: curMarkupRate !== null && prevMarkupRate !== null ? round1(curMarkupRate - prevMarkupRate) : null,
      markupRate: curMarkupRate,
      marginRate: curMarginRate,
      negativeMarginLoss: round3(negativeTotals.lossAmount),
      negativeMarginCount: negativeTotals.linesCount,
    },
    costCoverage: costCoverageOf(curTotals),
    negativeMarginListLimit: NEGATIVE_MARGIN_LIST_LIMIT,
    waterfallBridge: {
      previousMargin: prevMargin,
      currentMargin: curMargin,
      gap: totalGap,
      factors: [
        {
          id: "cost",
          label: "Impact Coût d'achat",
          impact: roundCost,
          description: roundCost < 0 ? "Hausse des prix d'achat fournisseurs réduisant la marge" : "Économies réalisées sur les coûts d'achat",
        },
        {
          id: "discount",
          label: "Impact Remises commerciales",
          impact: roundDiscount,
          description: roundDiscount < 0 ? "Remises plus généreuses accordées aux clients" : "Meilleure discipline sur les remises",
        },
        {
          id: "price",
          label: "Impact Prix de vente",
          impact: roundPrice,
          description: roundPrice >= 0 ? "Hausses tarifaires appliquées avec succès" : "Baisse des prix de vente unitaires",
        },
        {
          id: "volume_mix",
          label: "Effet Mix produits & Volume",
          impact: mixVolumeEffect,
          description: "Variation du volume global et composition du panier d'articles vendus",
        },
      ],
    },
    marginByCategory,
    marginByCustomer,
    negativeMarginSales: negativeSales,
  }
}
