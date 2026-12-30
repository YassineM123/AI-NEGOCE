import type { AgencyScope } from "../auth.js"
import { ErpDatabase } from "../erp-db.js"
import {
  calcPctChange,
  round1,
  round3,
  resolvePeriodDates,
  buildFilterClauses,
  openPurchaseOrderSql,
} from "./semantic.js"
import type { BiUniversalFilters, PurchasesResponse } from "./types.js"

/**
 * Rise between the first and the last purchase price of the period, in percent, above which a
 * supplier price alert is raised. One threshold for the purchases screen and the diagnostics (BI-15).
 */
export const SUPPLIER_PRICE_INCREASE_ALERT_PCT = 5

export interface SupplierPriceChange {
  productId: string
  sku: string
  productName: string
  supplierId: string
  supplierName: string
  firstDate: string
  firstUnitCost: number
  lastDate: string
  lastUnitCost: number
  /** (last - first) / first, in percent; negative when the price went down. */
  changePct: number
  totalQuantity: number
  /** Sum over the period of (unit cost - first unit cost) x quantity. */
  extraCost: number
}

/**
 * Purchase price evolution per article and supplier, in chronological order (BI-15): the first
 * price is the oldest invoice line of the window, the last price the most recent one. A falling
 * price therefore yields a negative change and can never be reported as an increase.
 * Aliases available to `whereClause`: `f` = supplier_invoices, `l` = lines, `p` = products.
 * The caller's scope and date window apply to every line read: nothing is looked up outside them.
 */
export function supplierPriceChanges(
  db: ErpDatabase,
  whereClause: string,
  params: (string | number)[] = [],
): SupplierPriceChange[] {
  const lines = db.all<{
    productId: string
    sku: string
    productName: string
    supplierId: string
    supplierName: string
    date: string
    unitCost: number
    quantity: number | null
  }>(
    `SELECT p.id productId, p.sku, p.name productName, sup.id supplierId, sup.name supplierName,
            f.invoice_date date, l.unit_cost unitCost, l.quantity
       FROM supplier_invoice_lines l
       JOIN supplier_invoices f ON f.id = l.supplier_invoice_id
       JOIN products p ON p.id = l.product_id
       JOIN suppliers sup ON sup.id = f.supplier_id
      WHERE f.status != 'cancelled' AND l.unit_cost IS NOT NULL AND l.unit_cost > 0 AND ${whereClause}
      ORDER BY f.invoice_date ASC, f.id ASC, l.id ASC`,
    ...params,
  )
  const groups = new Map<string, typeof lines>()
  for (const line of lines) {
    const key = `${line.productId}\u0000${line.supplierId}`
    const group = groups.get(key)
    if (group) group.push(line)
    else groups.set(key, [line])
  }
  const changes: SupplierPriceChange[] = []
  for (const group of groups.values()) {
    const first = group[0]
    const last = group[group.length - 1]
    // Two prices on the same day have no order: no evolution can be asserted.
    if (last.date <= first.date) continue
    changes.push({
      productId: first.productId,
      sku: first.sku,
      productName: first.productName,
      supplierId: first.supplierId,
      supplierName: first.supplierName,
      firstDate: first.date,
      firstUnitCost: round3(first.unitCost),
      lastDate: last.date,
      lastUnitCost: round3(last.unitCost),
      changePct: round1(((last.unitCost - first.unitCost) / first.unitCost) * 100) ?? 0,
      totalQuantity: group.reduce((sum, l) => sum + (l.quantity ?? 0), 0),
      extraCost: round3(group.reduce((sum, l) => sum + (l.unitCost - first.unitCost) * (l.quantity ?? 0), 0)),
    })
  }
  return changes
}

/** Price changes above the alert threshold, largest extra cost first. */
export function supplierPriceIncreases(changes: SupplierPriceChange[]): SupplierPriceChange[] {
  return changes
    .filter((c) => c.changePct > SUPPLIER_PRICE_INCREASE_ALERT_PCT)
    .sort((a, b) => b.extraCost - a.extraCost || a.productId.localeCompare(b.productId))
}

export function computePurchases(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): PurchasesResponse {
  const { asOf, range, previousRange } = resolvePeriodDates(db, filters.period, filters.from, filters.to)
  const currentFilters: BiUniversalFilters = { ...filters, from: range.from, to: range.to }
  const prevFilters: BiUniversalFilters = previousRange ? { ...filters, from: previousRange.from, to: previousRange.to } : {}

  const inScope = db.scopeFilter(scope)

  // 1. Current Purchases Totals
  const curClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "f.agency_id",
    dateCol: "f.invoice_date",
    supplierCol: "f.supplier_id",
  })

  const curTotals = db.one<{
    totalHt: number
    invoicesCount: number
    activeSuppliersCount: number
  }>(
    `SELECT coalesce(sum(f.total_ht), 0) totalHt,
            count(DISTINCT f.id) invoicesCount,
            count(DISTINCT f.supplier_id) activeSuppliersCount
       FROM supplier_invoices f
      WHERE f.status != 'cancelled' AND ${curClause.whereClause}`,
    ...curClause.params,
  )

  let prevTotalHt: number | null = null
  if (previousRange) {
    const prevClause = buildFilterClauses(db, scope, prevFilters, {
      agencyCol: "f.agency_id",
      dateCol: "f.invoice_date",
      supplierCol: "f.supplier_id",
    })
    prevTotalHt = db.one<{ totalHt: number }>(
      `SELECT coalesce(sum(f.total_ht), 0) totalHt
         FROM supplier_invoices f
        WHERE f.status != 'cancelled' AND ${prevClause.whereClause}`,
      ...prevClause.params,
    ).totalHt
  }

  const totalPurchasesHt = round3(curTotals.totalHt)

  // 2. Open Purchase Orders
  const poClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "po.agency_id",
    supplierCol: "po.supplier_id",
  })
  const poStats = db.one<{ count: number; totalHt: number }>(
    `SELECT count(*) count, coalesce(sum(po.total_ht), 0) totalHt
       FROM purchase_orders po
      WHERE ${openPurchaseOrderSql("po.status")} AND ${poClause.whereClause}`,
    ...poClause.params,
  )

  // 3. Monthly Purchases Trend
  const monthlyPurchases = db.all<{
    month: string
    purchasesHt: number
    ordersCount: number
  }>(
    `SELECT substr(f.invoice_date, 1, 7) month,
            coalesce(sum(f.total_ht), 0) purchasesHt,
            count(DISTINCT f.id) ordersCount
       FROM supplier_invoices f
      WHERE f.status != 'cancelled' AND ${curClause.whereClause}
      GROUP BY month ORDER BY month ASC`,
    ...curClause.params,
  ).map((m) => ({
    month: m.month,
    purchasesHt: round3(m.purchasesHt),
    ordersCount: m.ordersCount,
  }))

  // 4. Top Suppliers & Concentration Pareto
  const supplierRows = db.all<{
    id: string
    name: string
    city: string | null
    totalPurchasesHt: number
    invoicesCount: number
    paymentTermsDays: number | null
  }>(
    `SELECT s.id, s.name, s.city city,
            coalesce(sum(f.total_ht), 0) totalPurchasesHt,
            count(DISTINCT f.id) invoicesCount,
            s.payment_terms_days paymentTermsDays
       FROM suppliers s
       JOIN supplier_invoices f ON f.supplier_id = s.id
      WHERE f.status != 'cancelled' AND ${curClause.whereClause}
      GROUP BY s.id ORDER BY totalPurchasesHt DESC`,
    ...curClause.params,
  )

  let cumulativePurchases = 0
  const supplierConcentrationPareto = supplierRows.map((s, idx) => {
    const val = round3(s.totalPurchasesHt)
    cumulativePurchases += val
    return {
      rank: idx + 1,
      name: s.name,
      purchasesHt: val,
      cumulativeSharePct: totalPurchasesHt > 0 ? round1((cumulativePurchases / totalPurchasesHt) * 100) ?? 100 : 0,
    }
  })

  const topSuppliers = supplierRows.slice(0, 20).map((s) => {
    const val = round3(s.totalPurchasesHt)
    return {
      id: s.id,
      name: s.name,
      city: s.city,
      totalPurchasesHt: val,
      sharePct: totalPurchasesHt > 0 ? round1((val / totalPurchasesHt) * 100) ?? 0 : 0,
      invoicesCount: s.invoicesCount,
      paymentTermsDays: s.paymentTermsDays,
    }
  })

  const top3Purchases = supplierRows.slice(0, 3).reduce((sum, s) => sum + s.totalPurchasesHt, 0)
  const supplierConcentrationTop3Pct = totalPurchasesHt > 0 ? round1((top3Purchases / totalPurchasesHt) * 100) ?? 0 : 0

  // 5. Price Evolution Alerts: first vs last purchase price of the period, in date order and
  // inside the caller's scope (BI-15).
  const priceEvolutionAlerts = supplierPriceIncreases(supplierPriceChanges(db, curClause.whereClause, curClause.params))
    .slice(0, 15)
    .map((a) => ({
      productId: a.productId,
      sku: a.sku,
      productName: a.productName,
      supplierName: a.supplierName,
      initialUnitCost: a.firstUnitCost,
      latestUnitCost: a.lastUnitCost,
      inflationPct: a.changePct,
      impactDt: a.extraCost,
    }))

  // 6. Recent Purchase Orders
  const recentPurchaseOrders = db.all<{
    id: string
    orderDate: string
    supplier: string
    agency: string
    status: string
    totalHt: number
  }>(
    `SELECT po.id, po.order_date orderDate, s.name supplier, a.name agency, po.status, po.total_ht totalHt
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN agencies a ON a.id = po.agency_id
      WHERE ${poClause.whereClause}
      ORDER BY po.order_date DESC LIMIT 20`,
    ...poClause.params,
  ).map((po) => ({
    id: po.id,
    date: po.orderDate,
    supplier: po.supplier,
    agency: po.agency,
    status: po.status,
    totalHt: round3(po.totalHt),
  }))

  return {
    asOf,
    range,
    previousRange,
    kpis: {
      totalPurchasesHt,
      purchasesGrowthPct: prevTotalHt ? calcPctChange(totalPurchasesHt, prevTotalHt) : null,
      activeSuppliersCount: curTotals.activeSuppliersCount,
      supplierConcentrationTop3Pct,
      openOrdersCount: poStats.count,
      openOrdersValue: round3(poStats.totalHt),
    },
    monthlyPurchases,
    topSuppliers,
    supplierConcentrationPareto: supplierConcentrationPareto.slice(0, 30),
    priceEvolutionAlerts,
    recentPurchaseOrders,
  }
}
