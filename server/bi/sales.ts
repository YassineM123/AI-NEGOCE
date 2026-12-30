import type { AgencyScope } from "../auth.js"
import { ErpDatabase } from "../erp-db.js"
import {
  calcPctChange,
  round1,
  round3,
  resolvePeriodDates,
  buildFilterClauses,
  marginFigures,
  salesLineSum,
} from "./semantic.js"
import type { BiUniversalFilters, SalesIntelligenceResponse } from "./types.js"

export function computeSalesIntelligence(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): SalesIntelligenceResponse {
  const { asOf, range, previousRange } = resolvePeriodDates(db, filters.period, filters.from, filters.to)
  const currentFilters: BiUniversalFilters = { ...filters, from: range.from, to: range.to }
  const prevFilters: BiUniversalFilters = previousRange ? { ...filters, from: previousRange.from, to: previousRange.to } : {}

  // 1. Overall Sales KPIs
  const curClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "s.invoice_date",
    customerCol: "s.customer_id",
    categoryCol: "p.category_id",
    productCol: "p.id",
    repCol: "s.representative_id",
  })

  // BI-16: invoices and credit notes are counted and summed separately. The average basket is the
  // HT of invoices divided by the number of invoices; a credit note is neither a basket nor a sale.
  const curTotals = db.one<{
    totalHt: number
    invoicedHt: number
    creditNotesHt: number
    invoicesCount: number
    creditNotesCount: number
    activeCustomersCount: number
    totalDiscounts: number
    totalGrossPrice: number
  }>(
    `SELECT coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END), 0) totalHt,
            coalesce(sum(CASE WHEN s.doc_type = 'invoice' THEN l.line_ht END), 0) invoicedHt,
            coalesce(sum(CASE WHEN s.doc_type = 'credit_note' THEN l.line_ht END), 0) creditNotesHt,
            count(DISTINCT CASE WHEN s.doc_type = 'invoice' THEN s.id END) invoicesCount,
            count(DISTINCT CASE WHEN s.doc_type = 'credit_note' THEN s.id END) creditNotesCount,
            count(DISTINCT s.customer_id) activeCustomersCount,
            coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -1 ELSE 1 END * (l.quantity * l.unit_price - l.line_ht)), 0) totalDiscounts,
            coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -1 ELSE 1 END * (l.quantity * l.unit_price)), 0) totalGrossPrice
       FROM sales_invoices s
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}`,
    ...curClause.params,
  )

  let prevTotalHt: number | null = null
  if (previousRange) {
    const prevClause = buildFilterClauses(db, scope, prevFilters, {
      agencyCol: "s.agency_id",
      dateCol: "s.invoice_date",
      customerCol: "s.customer_id",
      categoryCol: "p.category_id",
      productCol: "p.id",
      repCol: "s.representative_id",
    })
    prevTotalHt = db.one<{ totalHt: number }>(
      `SELECT coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END), 0) totalHt
         FROM sales_invoices s
         JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
         JOIN products p ON p.id = l.product_id
        WHERE s.status = 'posted' AND ${prevClause.whereClause}`,
      ...prevClause.params,
    ).totalHt
  }

  // Count new customers who made their first purchase within the current period, among the
  // customers and representatives selected by the filters (BI-11).
  const newCustomersClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "s.invoice_date",
    customerCol: "s.customer_id",
    repCol: "s.representative_id",
  })
  const newCustomersCount = db.one<{ n: number }>(
    `SELECT count(DISTINCT s.customer_id) n
       FROM sales_invoices s
      WHERE s.status = 'posted' AND ${newCustomersClause.whereClause}
        AND s.customer_id NOT IN (
          SELECT DISTINCT customer_id FROM sales_invoices
           WHERE status = 'posted' AND invoice_date < ?
        )`,
    ...newCustomersClause.params,
    range.from,
  ).n

  const totalSalesHt = round3(curTotals.totalHt)
  const averageOrderValue = curTotals.invoicesCount > 0 ? round3(curTotals.invoicedHt / curTotals.invoicesCount) : null
  const averageDiscountPct = curTotals.totalGrossPrice > 0 ? round1((curTotals.totalDiscounts / curTotals.totalGrossPrice) * 100) ?? 0 : 0

  // 2. Monthly Trend (Revenue, Invoices, Average Basket)
  const monthlyTrend = db.all<{
    month: string
    revenue: number
    invoicedHt: number
    ordersCount: number
    creditNotesCount: number
  }>(
    `SELECT substr(s.invoice_date, 1, 7) month,
            coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END), 0) revenue,
            coalesce(sum(CASE WHEN s.doc_type = 'invoice' THEN l.line_ht END), 0) invoicedHt,
            count(DISTINCT CASE WHEN s.doc_type = 'invoice' THEN s.id END) ordersCount,
            count(DISTINCT CASE WHEN s.doc_type = 'credit_note' THEN s.id END) creditNotesCount
       FROM sales_invoices s
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY month ORDER BY month ASC`,
    ...curClause.params,
  ).map((m) => ({
    month: m.month,
    revenue: round3(m.revenue),
    ordersCount: m.ordersCount,
    creditNotesCount: m.creditNotesCount,
    averageBasket: m.ordersCount > 0 ? round3(m.invoicedHt / m.ordersCount) : null,
  }))

  // 3. Top Customers & Pareto Analysis
  const customerRows = db.all<{
    id: string
    name: string
    agency: string
    segment: string
    revenue: number
    costedRevenue: number
    cost: number
    invoicesCount: number
  }>(
    `SELECT c.id, c.name, a.name agency, coalesce(c.segment, 'Non renseigné') segment,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost,
            count(DISTINCT CASE WHEN s.doc_type = 'invoice' THEN s.id END) invoicesCount
       FROM customers c
       JOIN sales_invoices s ON s.customer_id = c.id
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN agencies a ON a.id = s.agency_id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY c.id ORDER BY revenue DESC`,
    ...curClause.params,
  )

  let cumulativeRevenue = 0
  const paretoCustomers = customerRows.map((c, idx) => {
    const rev = round3(c.revenue)
    cumulativeRevenue += rev
    const cumulativeSharePct = totalSalesHt > 0 ? round1((cumulativeRevenue / totalSalesHt) * 100) ?? 100 : 0
    let segment: "A" | "B" | "C" = "C"
    if (cumulativeSharePct <= 80) segment = "A"
    else if (cumulativeSharePct <= 95) segment = "B"
    return {
      rank: idx + 1,
      name: c.name,
      revenue: rev,
      cumulativeSharePct,
      segment,
    }
  })

  const topCustomers = customerRows.slice(0, 20).map((c) => {
    const rev = round3(c.revenue)
    return {
      id: c.id,
      name: c.name,
      agency: c.agency,
      segment: c.segment,
      revenue: rev,
      sharePct: totalSalesHt > 0 ? round1((rev / totalSalesHt) * 100) ?? 0 : 0,
      invoicesCount: c.invoicesCount,
      marginPct: marginFigures(c).markupRate,
    }
  })

  // 4. Top Products
  const topProducts = db.all<{
    id: string
    sku: string
    name: string
    category: string
    quantitySold: number
    revenue: number
    costedRevenue: number
    cost: number
  }>(
    `SELECT p.id, p.sku, p.name, pc.name category,
            coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.quantity ELSE l.quantity END), 0) quantitySold,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost
       FROM products p
       JOIN product_categories pc ON pc.id = p.category_id
       JOIN sales_invoice_lines l ON l.product_id = p.id
       JOIN sales_invoices s ON s.id = l.sales_invoice_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY p.id ORDER BY revenue DESC LIMIT 20`,
    ...curClause.params,
  ).map((p) => {
    const rev = round3(p.revenue)
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      quantitySold: round1(p.quantitySold) ?? 0,
      revenue: rev,
      marginPct: marginFigures(p).markupRate,
    }
  })

  // 5. Sales by Commercial / Representative
  const salesByRep = db.all<{
    id: string
    name: string
    agency: string
    revenue: number
    costedRevenue: number
    cost: number
    invoicesCount: number
  }>(
    `SELECT r.id, r.name, a.name agency,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost,
            count(DISTINCT CASE WHEN s.doc_type = 'invoice' THEN s.id END) invoicesCount
       FROM representatives r
       JOIN sales_invoices s ON s.representative_id = r.id
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN agencies a ON a.id = r.agency_id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY r.id ORDER BY revenue DESC`,
    ...curClause.params,
  ).map((r) => {
    const rev = round3(r.revenue)
    return {
      id: r.id,
      name: r.name,
      agency: r.agency,
      revenue: rev,
      invoicesCount: r.invoicesCount,
      marginPct: marginFigures(r).markupRate,
    }
  })

  // 6. Sales by Category
  const salesByCategory = db.all<{
    categoryId: string
    name: string
    revenue: number
    costedRevenue: number
    cost: number
  }>(
    `SELECT pc.id categoryId, pc.name,
            ${salesLineSum("revenue")} revenue,
            ${salesLineSum("costedRevenue")} costedRevenue,
            ${salesLineSum("cost")} cost
       FROM product_categories pc
       JOIN products p ON p.id = pc.id OR p.category_id = pc.id
       JOIN sales_invoice_lines l ON l.product_id = p.id
       JOIN sales_invoices s ON s.id = l.sales_invoice_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY pc.id ORDER BY revenue DESC`,
    ...curClause.params,
  ).map((cat) => {
    const rev = round3(cat.revenue)
    return {
      categoryId: cat.categoryId,
      name: cat.name,
      revenue: rev,
      sharePct: totalSalesHt > 0 ? round1((rev / totalSalesHt) * 100) ?? 0 : 0,
      marginPct: marginFigures(cat).markupRate,
    }
  })

  // 7. Customer Segments
  const customerSegments = db.all<{
    segment: string
    customersCount: number
    revenue: number
  }>(
    `SELECT coalesce(c.segment, 'Non renseigné') segment,
            count(DISTINCT c.id) customersCount,
            coalesce(sum(CASE s.doc_type WHEN 'credit_note' THEN -l.line_ht ELSE l.line_ht END), 0) revenue
       FROM customers c
       JOIN sales_invoices s ON s.customer_id = c.id
       JOIN sales_invoice_lines l ON l.sales_invoice_id = s.id
       JOIN products p ON p.id = l.product_id
      WHERE s.status = 'posted' AND ${curClause.whereClause}
      GROUP BY segment ORDER BY revenue DESC`,
    ...curClause.params,
  ).map((seg) => {
    const rev = round3(seg.revenue)
    return {
      segment: seg.segment,
      customersCount: seg.customersCount,
      revenue: rev,
      sharePct: totalSalesHt > 0 ? round1((rev / totalSalesHt) * 100) ?? 0 : 0,
    }
  })

  return {
    asOf,
    range,
    previousRange,
    kpis: {
      totalSalesHt,
      salesGrowthPct: prevTotalHt ? calcPctChange(totalSalesHt, prevTotalHt) : null,
      totalInvoices: curTotals.invoicesCount,
      totalCreditNotes: curTotals.creditNotesCount,
      invoicedHt: round3(curTotals.invoicedHt),
      creditNotesHt: round3(curTotals.creditNotesHt),
      averageOrderValue,
      averageOrderValueReason: averageOrderValue === null ? "no_invoices" : null,
      activeCustomersCount: curTotals.activeCustomersCount,
      newCustomersCount,
      totalDiscountsGranted: round3(curTotals.totalDiscounts),
      averageDiscountPct,
    },
    monthlyTrend,
    topCustomers,
    paretoCustomers: paretoCustomers.slice(0, 30),
    topProducts,
    salesByRep,
    salesByCategory,
    customerSegments,
  }
}
