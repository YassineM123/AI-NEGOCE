import type { AgencyScope } from "../auth.js"
import { ErpDatabase, shiftMonth } from "../erp-db.js"
import { round1, round3, buildFilterClauses, listReorderPositions } from "./semantic.js"
import type { BiUniversalFilters, InventoryResponse } from "./types.js"

/** Positions listed in `reorderRecommendations`; `kpis.reorderAlertCount` is counted before this cut (BI-08). */
export const REORDER_LIST_LIMIT = 20

/**
 * XYZ classification (BI-02), from the coefficient of variation (CV = standard deviation / mean)
 * of the monthly quantity sold per stock position, over complete months only:
 *   X  CV <= 0.5        regular demand
 *   Y  0.5 < CV <= 1.0  fluctuating demand
 *   Z  CV > 1.0         sporadic demand
 * 0.5 and 1.0 are the usual textbook cut-offs; they are conventions, not values fitted to this
 * dataset, and must be reviewed with the business before being used for replenishment decisions.
 */
export const XYZ_X_MAX_CV = 0.5
export const XYZ_Y_MAX_CV = 1.0
/** Complete months of sales movements looked at, at most. */
export const XYZ_WINDOW_MONTHS = 12
/** Below this number of complete months the coefficient is too unstable: no classification is returned. */
export const XYZ_MIN_MONTHS = 6

export type XyzClass = "X" | "Y" | "Z"

/**
 * Coefficient of variation (population standard deviation / mean) of a monthly demand series.
 * `null` when nothing was sold: the mean is zero and the coefficient does not exist.
 */
export function coefficientOfVariation(monthlyQuantities: number[]): number | null {
  if (monthlyQuantities.length === 0) return null
  const mean = monthlyQuantities.reduce((s, q) => s + q, 0) / monthlyQuantities.length
  if (!(mean > 0)) return null
  const variance = monthlyQuantities.reduce((s, q) => s + (q - mean) ** 2, 0) / monthlyQuantities.length
  return Math.sqrt(variance) / mean
}

export function xyzClassOf(cv: number): XyzClass {
  return cv <= XYZ_X_MAX_CV ? "X" : cv <= XYZ_Y_MAX_CV ? "Y" : "Z"
}

/** Calendar months `count` long ending at `lastMonth` (yyyy-mm), oldest first. */
function monthsEndingAt(lastMonth: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(`${lastMonth}-01`, i - (count - 1)).slice(0, 7))
}

/** Last day of the month containing `date` (yyyy-mm-dd). */
function isLastDayOfMonth(date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.getUTCDate() === 1
}

export function computeInventory(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): InventoryResponse {
  const asOf = db.asOf()
  const inScope = db.scopeFilter(scope)

  const invClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "i.agency_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
  })

  // 1. All Inventory Items with Valuation & Days Since Last Sale
  const inventoryItems = db.all<{
    productId: string
    sku: string
    productName: string
    agencyId: string
    agencyName: string
    categoryName: string
    currentQuantity: number
    unitCost: number
    reorderPoint: number | null
    valuation: number
    daysSinceLastSale: number | null
    recentSalesQty90d: number
  }>(
    `SELECT p.id productId, p.sku, p.name productName,
            a.id agencyId, a.name agencyName, pc.name categoryName,
            i.current_quantity currentQuantity, i.unit_cost unitCost,
            coalesce(i.reorder_point, p.reorder_point) reorderPoint,
            (i.current_quantity * i.unit_cost) valuation,
            (julianday(?) - julianday((
              SELECT max(m.date) FROM stock_movements m
               WHERE m.product_id = i.product_id AND m.agency_id = i.agency_id AND m.type = 'sale'
            ))) daysSinceLastSale,
            coalesce((
              SELECT -sum(m.quantity) FROM stock_movements m
               WHERE m.product_id = i.product_id AND m.agency_id = i.agency_id AND m.type = 'sale'
                 AND m.date > date(?, '-90 days')
            ), 0) recentSalesQty90d
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       JOIN agencies a ON a.id = i.agency_id
       JOIN product_categories pc ON pc.id = p.category_id
      WHERE i.current_quantity > 0 AND ${invClause.whereClause}
      ORDER BY valuation DESC`,
    asOf,
    asOf,
    ...invClause.params,
  )

  const totalValuation = inventoryItems.reduce((acc, row) => acc + row.valuation, 0)
  const dormantItemsRaw = inventoryItems.filter((i) => i.daysSinceLastSale === null || i.daysSinceLastSale > 180)
  const dormantValuation = dormantItemsRaw.reduce((acc, row) => acc + row.valuation, 0)
  const dormantPct = totalValuation > 0 ? round1((dormantValuation / totalValuation) * 100) ?? 0 : 0

  // 2. Reorder alerts (BI-08): one shared rule, stock-outs included, counted before truncation.
  // The valuation query above only reads positions in stock, so the alerts have their own read.
  const reorderPositions = listReorderPositions(db, invClause.whereClause, invClause.params)
  const reorderAlertCount = reorderPositions.length
  const stockoutCount = reorderPositions.filter((r) => r.status === "stockout").length
  const reorderPointMissingCount = inventoryItems.filter((i) => i.reorderPoint === null).length
  const reorderRecommendations = reorderPositions.slice(0, REORDER_LIST_LIMIT).map((r) => {
    const rp = r.reorderPoint
    return {
      productId: r.productId,
      sku: r.sku,
      productName: r.productName,
      agency: r.agencyName,
      currentQuantity: round1(r.quantity) ?? 0,
      reorderPoint: rp,
      // Indicative only: bring the position back to twice its reorder point. No floor is invented.
      suggestedReorderQuantity: rp !== null && rp > 0 ? Math.max(0, Math.round(rp * 2 - r.quantity)) : null,
      unitCost: round3(r.unitCost),
      stockoutRisk: (r.status === "stockout"
        ? "stockout"
        : rp !== null && r.quantity <= rp / 2
          ? "high"
          : "medium") as "stockout" | "high" | "medium",
    }
  })

  // 3. Valuation by Agency
  const agencyMap = new Map<string, { valuation: number; count: number }>()
  for (const item of inventoryItems) {
    const cur = agencyMap.get(item.agencyName) ?? { valuation: 0, count: 0 }
    cur.valuation += item.valuation
    cur.count += 1
    agencyMap.set(item.agencyName, cur)
  }
  const valuationByAgency = [...agencyMap.entries()]
    .map(([agency, val]) => ({
      agency,
      valuation: round3(val.valuation),
      itemsCount: val.count,
      sharePct: totalValuation > 0 ? round1((val.valuation / totalValuation) * 100) ?? 0 : 0,
    }))
    .sort((a, b) => b.valuation - a.valuation)

  // 4. Valuation by Category
  const catMap = new Map<string, number>()
  for (const item of inventoryItems) {
    const cur = catMap.get(item.categoryName) ?? 0
    catMap.set(item.categoryName, cur + item.valuation)
  }
  const valuationByCategory = [...catMap.entries()]
    .map(([category, val]) => ({
      category,
      valuation: round3(val),
      sharePct: totalValuation > 0 ? round1((val / totalValuation) * 100) ?? 0 : 0,
    }))
    .sort((a, b) => b.valuation - a.valuation)

  // 5. ABC Classification (Pareto analysis of inventory value)
  let cumVal = 0
  let classACount = 0, classAVal = 0
  let classBCount = 0, classBVal = 0
  let classCCount = 0, classCVal = 0

  for (const item of inventoryItems) {
    cumVal += item.valuation
    const cumPct = totalValuation > 0 ? (cumVal / totalValuation) * 100 : 100
    if (cumPct <= 80) {
      classACount++
      classAVal += item.valuation
    } else if (cumPct <= 95) {
      classBCount++
      classBVal += item.valuation
    } else {
      classCCount++
      classCVal += item.valuation
    }
  }

  const abcClassification: InventoryResponse["abcClassification"] = [
    {
      class: "A",
      label: "Classe A — Forte valeur (80 %)",
      itemsCount: classACount,
      valuation: round3(classAVal),
      sharePct: totalValuation > 0 ? round1((classAVal / totalValuation) * 100) ?? 0 : 0,
      description: "Articles stratégiques à rotation et valeur élevées. Gestion et suivi au jour le jour recommandés.",
    },
    {
      class: "B",
      label: "Classe B — Valeur intermédiaire (15 %)",
      itemsCount: classBCount,
      valuation: round3(classBVal),
      sharePct: totalValuation > 0 ? round1((classBVal / totalValuation) * 100) ?? 0 : 0,
      description: "Articles d'importance moyenne. Réapprovisionnement régulier sur seuils standards.",
    },
    {
      class: "C",
      label: "Classe C — Faible valeur / Volume élevé (5 %)",
      itemsCount: classCCount,
      valuation: round3(classCVal),
      sharePct: totalValuation > 0 ? round1((classCVal / totalValuation) * 100) ?? 0 : 0,
      description: "Articles nombreux à faible contribution financière. Commandes groupées pour minimiser les coûts.",
    },
  ]

  // 6. XYZ demand variability (BI-02): coefficient of variation of the monthly quantity sold per
  // stock position, over complete months. No share is assumed: with too little history the
  // classification is null and the screen hides the card.
  const lastCompleteMonth = isLastDayOfMonth(asOf) ? asOf.slice(0, 7) : shiftMonth(asOf, -1).slice(0, 7)
  const moveClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "m.agency_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
  })
  const firstSaleMonth = db.one<{ month: string | null }>(
    `SELECT min(substr(m.date, 1, 7)) month
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
      WHERE m.type = 'sale' AND ${moveClause.whereClause}`,
    ...moveClause.params,
  ).month
  let availableMonths = 0
  if (firstSaleMonth && firstSaleMonth <= lastCompleteMonth) {
    const [fy, fm] = firstSaleMonth.split("-").map(Number)
    const [ly, lm] = lastCompleteMonth.split("-").map(Number)
    availableMonths = (ly - fy) * 12 + (lm - fm) + 1
  }
  const xyzWindowMonths = Math.min(XYZ_WINDOW_MONTHS, availableMonths)

  let xyzDemandAnalysis: InventoryResponse["xyzDemandAnalysis"] = null
  let xyzMethod: InventoryResponse["xyzMethod"] = null
  let xyzDemandAnalysisReason: InventoryResponse["xyzDemandAnalysisReason"] = "insufficient_history"
  if (xyzWindowMonths >= XYZ_MIN_MONTHS) {
    const months = monthsEndingAt(lastCompleteMonth, xyzWindowMonths)
    const monthIndex = new Map(months.map((m, idx) => [m, idx]))
    const demandRows = db.all<{ productId: string; agencyId: string; month: string; qty: number }>(
      `SELECT m.product_id productId, m.agency_id agencyId, substr(m.date, 1, 7) month, -sum(m.quantity) qty
         FROM stock_movements m
         JOIN products p ON p.id = m.product_id
        WHERE m.type = 'sale' AND substr(m.date, 1, 7) BETWEEN ? AND ? AND ${moveClause.whereClause}
        GROUP BY m.product_id, m.agency_id, month`,
      months[0],
      lastCompleteMonth,
      ...moveClause.params,
    )
    const demand = new Map<string, number[]>()
    for (const row of demandRows) {
      const key = `${row.productId}\u0000${row.agencyId}`
      let series = demand.get(key)
      if (!series) demand.set(key, (series = new Array<number>(xyzWindowMonths).fill(0)))
      series[monthIndex.get(row.month)!] = row.qty
    }
    const counts: Record<XyzClass, number> = { X: 0, Y: 0, Z: 0 }
    let noDemandCount = 0
    for (const item of inventoryItems) {
      const series = demand.get(`${item.productId}\u0000${item.agencyId}`)
      const cv = series ? coefficientOfVariation(series) : null
      if (cv === null) noDemandCount++
      else counts[xyzClassOf(cv)]++
    }
    xyzDemandAnalysisReason = null
    xyzMethod = {
      windowMonths: xyzWindowMonths,
      from: months[0],
      to: lastCompleteMonth,
      xMaxCv: XYZ_X_MAX_CV,
      yMaxCv: XYZ_Y_MAX_CV,
      classifiedCount: counts.X + counts.Y + counts.Z,
      noDemandCount,
    }
    xyzDemandAnalysis = [
      {
        variability: "X",
        label: `Demande régulière (X) — CV ≤ ${XYZ_X_MAX_CV}`,
        itemsCount: counts.X,
        description: "Quantités mensuelles vendues peu dispersées autour de leur moyenne.",
      },
      {
        variability: "Y",
        label: `Demande fluctuante (Y) — ${XYZ_X_MAX_CV} < CV ≤ ${XYZ_Y_MAX_CV}`,
        itemsCount: counts.Y,
        description: "Quantités mensuelles vendues sensiblement variables d'un mois à l'autre.",
      },
      {
        variability: "Z",
        label: `Demande irrégulière (Z) — CV > ${XYZ_Y_MAX_CV}`,
        itemsCount: counts.Z,
        description: "Ventes concentrées sur quelques mois ; écart-type supérieur à la moyenne mensuelle.",
      },
    ]
  }

  // 7. Turnover & Estimated Coverage — no default when the denominator is missing (BI-06).
  const totalCostOfSalesYear = db.one<{ cost: number }>(
    `SELECT coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_cost ELSE l.line_cost END), 0) cost
       FROM sales_invoice_lines l
       JOIN sales_invoices s ON s.id = l.sales_invoice_id
      WHERE s.status = 'posted' AND s.invoice_date > date(?, '-365 days') AND ${inScope("s.agency_id")}`,
    asOf,
  ).cost

  const averageTurnoverRatio = totalValuation > 0 ? round1(totalCostOfSalesYear / totalValuation) : null
  const dailyCostRate = totalCostOfSalesYear / 365
  const estimatedCoverageDays = dailyCostRate > 0 ? Math.round(totalValuation / dailyCostRate) : null

  // 8. Top Dormant Items
  const dormantItems = dormantItemsRaw.slice(0, 20).map((d) => ({
    productId: d.productId,
    sku: d.sku,
    productName: d.productName,
    agency: d.agencyName,
    quantity: round1(d.currentQuantity) ?? 0,
    unitCost: round3(d.unitCost),
    valuation: round3(d.valuation),
    daysSinceLastSale: d.daysSinceLastSale !== null ? Math.round(d.daysSinceLastSale) : null,
  }))

  return {
    asOf,
    kpis: {
      totalValuation: round3(totalValuation),
      dormantValuation: round3(dormantValuation),
      dormantPct,
      reorderAlertCount,
      stockoutCount,
      reorderPointMissingCount,
      averageTurnoverRatio,
      averageTurnoverRatioReason: averageTurnoverRatio === null ? "no_stock" : null,
      estimatedCoverageDays,
      estimatedCoverageDaysReason: estimatedCoverageDays === null ? "no_cost_of_sales" : null,
    },
    valuationByAgency,
    valuationByCategory,
    abcClassification,
    xyzDemandAnalysis,
    xyzDemandAnalysisReason,
    xyzMethod,
    reorderRecommendations,
    reorderRecommendationsLimit: REORDER_LIST_LIMIT,
    dormantItems,
  }
}
