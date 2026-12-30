import type { AgencyScope } from "../auth.js"
import { ErpDatabase } from "../erp-db.js"
import { fromM, round1, round3, toM, resolvePeriodDates, buildFilterClauses } from "./semantic.js"
import type {
  BiUniversalFilters,
  FinanceResponse,
  ReceivableAgingBucketId,
  ReceivableDueBucketId,
} from "./types.js"

/** Window, in days, of the DSO: receivables / sales TTC of the window x window. */
export const DSO_WINDOW_DAYS = 90

/**
 * Aged balance (BI-12). A receivable is overdue from the day after its due date, exactly like the
 * "overdue" KPI, so the buckets flagged `overdue` add up to it. A receivable without due date has
 * no age: it gets its own bucket instead of being pushed into the oldest one.
 */
export const RECEIVABLE_AGING_BUCKETS: {
  bucket: ReceivableAgingBucketId
  label: string
  overdue: boolean
  /** Inclusive upper bound in days late; `null` = open-ended or not applicable. */
  maxDaysLate: number | null
  tone: "success" | "info" | "warning" | "danger"
}[] = [
  { bucket: "not_due", label: "Non échu", overdue: false, maxDaysLate: 0, tone: "success" },
  { bucket: "1-30", label: "Échu 1–30 j", overdue: true, maxDaysLate: 30, tone: "info" },
  { bucket: "31-60", label: "Échu 31–60 j", overdue: true, maxDaysLate: 60, tone: "warning" },
  { bucket: "61-90", label: "Échu 61–90 j", overdue: true, maxDaysLate: 90, tone: "warning" },
  { bucket: "91-120", label: "Échu 91–120 j", overdue: true, maxDaysLate: 120, tone: "danger" },
  { bucket: "120+", label: "Échu > 120 j", overdue: true, maxDaysLate: null, tone: "danger" },
  { bucket: "no_due_date", label: "Sans échéance", overdue: false, maxDaysLate: null, tone: "info" },
]

/** Open receivables not yet due, by contractual due date (BI-03). Bounds are days from the cut-off date. */
export const RECEIVABLE_DUE_BUCKETS: { bucket: ReceivableDueBucketId; label: string; maxDaysAhead: number | null }[] = [
  { bucket: "due_0_15", label: "Échéance sous 0 à 15 jours", maxDaysAhead: 15 },
  { bucket: "due_16_30", label: "Échéance sous 16 à 30 jours", maxDaysAhead: 30 },
  { bucket: "due_31_60", label: "Échéance sous 31 à 60 jours", maxDaysAhead: 60 },
  { bucket: "due_over_60", label: "Échéance au-delà de 60 jours", maxDaysAhead: null },
  { bucket: "no_due_date", label: "Sans échéance", maxDaysAhead: null },
]

const DAY_MS = 86_400_000
function dayNumber(date: string | null): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null
  const t = Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
  return Number.isFinite(t) ? Math.round(t / DAY_MS) : null
}

export function agingBucketOf(daysLate: number | null): ReceivableAgingBucketId {
  if (daysLate === null) return "no_due_date"
  if (daysLate <= 0) return "not_due"
  if (daysLate <= 30) return "1-30"
  if (daysLate <= 60) return "31-60"
  if (daysLate <= 90) return "61-90"
  if (daysLate <= 120) return "91-120"
  return "120+"
}

export function dueBucketOf(daysAhead: number | null): ReceivableDueBucketId {
  if (daysAhead === null) return "no_due_date"
  if (daysAhead <= 15) return "due_0_15"
  if (daysAhead <= 30) return "due_16_30"
  if (daysAhead <= 60) return "due_31_60"
  return "due_over_60"
}

type Tally = { amountM: number; count: number }
const emptyTally = (): Tally => ({ amountM: 0, count: 0 })

/**
 * One pass over the open receivables, in integer millimes, feeding the totals, the aged balance
 * and the due-date schedule. Sharing the pass is what guarantees, to the millime:
 *   sum(aged buckets) = outstanding ; sum(overdue aged buckets) = overdue ;
 *   overdue + sum(schedule buckets) = outstanding.
 */
export function receivablesPortfolio(rows: { outstanding: number; dueDate: string | null }[], asOf: string) {
  const today = dayNumber(asOf)!
  const aging = new Map<ReceivableAgingBucketId, Tally>(RECEIVABLE_AGING_BUCKETS.map((b) => [b.bucket, emptyTally()]))
  const schedule = new Map<ReceivableDueBucketId, Tally>(RECEIVABLE_DUE_BUCKETS.map((b) => [b.bucket, emptyTally()]))
  const overdue = emptyTally()
  const total = emptyTally()
  let daysLateSum = 0
  let withDueDate = 0

  for (const row of rows) {
    const amountM = toM(row.outstanding)
    const due = dayNumber(row.dueDate)
    const daysLate = due === null ? null : today - due
    const add = (t: Tally) => {
      t.amountM += amountM
      t.count += 1
    }
    add(total)
    add(aging.get(agingBucketOf(daysLate))!)
    if (due !== null) withDueDate++
    if (daysLate !== null && daysLate > 0) {
      add(overdue)
      daysLateSum += daysLate
    } else {
      add(schedule.get(dueBucketOf(daysLate === null ? null : -daysLate))!)
    }
  }

  return {
    total,
    overdue,
    aging,
    schedule,
    withDueDate,
    /** Mean days late of the receivables still open and overdue; `null` when none is overdue. */
    averageDaysOverdue: overdue.count > 0 ? daysLateSum / overdue.count : null,
  }
}

export function computeFinance(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
): FinanceResponse {
  const { asOf, range } = resolvePeriodDates(db, filters.period, filters.from, filters.to)
  const currentFilters: BiUniversalFilters = { ...filters, from: range.from, to: range.to }
  const inScope = db.scopeFilter(scope)

  // 1. Open receivables: totals, aged balance and due-date schedule from a single pass.
  const recvClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "r.agency_id",
    customerCol: "r.customer_id",
  })
  const portfolio = receivablesPortfolio(
    db.all<{ outstanding: number; dueDate: string | null }>(
      `SELECT r.outstanding, r.due_date dueDate
         FROM receivables r
        WHERE r.outstanding > 0 AND ${recvClause.whereClause}`,
      ...recvClause.params,
    ),
    asOf,
  )

  const totalReceivables = fromM(portfolio.total.amountM)
  const overdueReceivables = fromM(portfolio.overdue.amountM)
  const overduePct = totalReceivables > 0 ? round1((overdueReceivables / totalReceivables) * 100) ?? 0 : 0

  // 2. DSO = receivables TTC / sales TTC of the last DSO_WINDOW_DAYS days x DSO_WINDOW_DAYS.
  // Numerator and denominator share the agency and customer filters. Without sales in the
  // window the ratio does not exist: null, never a "typical" 45 days (BI-06).
  const dsoSalesClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "agency_id",
    customerCol: "customer_id",
  })
  const salesTtcWindow = db.one<{ totalTtc: number }>(
    `SELECT coalesce(sum(CASE doc_type WHEN 'credit_note' THEN -total_ttc ELSE total_ttc END), 0) totalTtc
       FROM sales_invoices
      WHERE status = 'posted' AND invoice_date > date(?, '-${DSO_WINDOW_DAYS} days') AND ${dsoSalesClause.whereClause}`,
    asOf,
    ...dsoSalesClause.params,
  ).totalTtc

  const dsoDays = salesTtcWindow > 0 ? Math.round((totalReceivables / salesTtcWindow) * DSO_WINDOW_DAYS) : null

  // 3. Supplier side (BI-05). The model holds supplier invoices but no supplier payments, so the
  // amount still owed is unknown: payables are null. The cumulative invoiced amount is returned
  // under its real name.
  const supplierInvoicedClause = buildFilterClauses(db, scope, filters, {
    agencyCol: "f.agency_id",
    supplierCol: "f.supplier_id",
  })
  const supplierInvoicedTtc = round3(
    db.one<{ totalTtc: number }>(
      `SELECT coalesce(sum(f.total_ttc), 0) totalTtc
         FROM supplier_invoices f
        WHERE f.status != 'cancelled' AND ${supplierInvoicedClause.whereClause}`,
      ...supplierInvoicedClause.params,
    ).totalTtc,
  )

  // 4. Actual Collected Cash in the Period
  const payClause = buildFilterClauses(db, scope, currentFilters, {
    agencyCol: "s.agency_id",
    dateCol: "p.payment_date",
    customerCol: "p.customer_id",
  })
  const totalCollectedPeriod = round3(
    db.one<{ collected: number }>(
      `SELECT coalesce(sum(p.amount), 0) collected
         FROM payments p
         JOIN sales_invoices s ON s.id = p.sales_invoice_id
        WHERE ${payClause.whereClause}`,
      ...payClause.params,
    ).collected,
  )

  // 5. Aged balance (BI-12): not due / 1-30 / 31-60 / 61-90 / 91-120 / > 120 / no due date.
  const agingBuckets: FinanceResponse["agingBuckets"] = RECEIVABLE_AGING_BUCKETS.map((def) => {
    const tally = portfolio.aging.get(def.bucket)!
    return {
      bucket: def.bucket,
      label: def.label,
      amount: fromM(tally.amountM),
      invoicesCount: tally.count,
      sharePct: portfolio.total.amountM > 0 ? round1((tally.amountM / portfolio.total.amountM) * 100) ?? 0 : 0,
      overdue: def.overdue,
      tone: def.tone,
    }
  })

  // 6. Top Debtor Customers
  const topDebtorCustomers = db.all<{
    customerId: string
    name: string
    agency: string
    outstandingAmount: number
    overdueAmount: number
    oldestDueDays: number
    creditLimit: number | null
  }>(
    `SELECT c.id customerId, c.name, a.name agency,
            coalesce(sum(r.outstanding), 0) outstandingAmount,
            coalesce(sum(CASE WHEN r.due_date < ? THEN r.outstanding END), 0) overdueAmount,
            max(CAST(julianday(?) - julianday(r.due_date) AS INTEGER)) oldestDueDays,
            c.credit_limit creditLimit
       FROM customers c
       JOIN receivables r ON r.customer_id = c.id
       JOIN agencies a ON a.id = r.agency_id
      WHERE r.outstanding > 0 AND ${recvClause.whereClause}
      GROUP BY c.id ORDER BY outstandingAmount DESC LIMIT 15`,
    asOf,
    asOf,
    ...recvClause.params,
  ).map((c) => ({
    customerId: c.customerId,
    name: c.name,
    agency: c.agency,
    outstandingAmount: round3(c.outstandingAmount),
    overdueAmount: round3(c.overdueAmount),
    oldestDueDays: Math.max(0, c.oldestDueDays),
    creditLimit: c.creditLimit ? round3(c.creditLimit) : null,
    isOverLimit: c.creditLimit !== null && c.outstandingAmount > c.creditLimit,
  }))

  // 7. Payment Collection by Method
  const collectionByMethod = db.all<{
    method: string
    amount: number
    paymentsCount: number
  }>(
    `SELECT coalesce(p.method, 'Non renseigné') method,
            coalesce(sum(p.amount), 0) amount,
            count(*) paymentsCount
       FROM payments p
       JOIN sales_invoices s ON s.id = p.sales_invoice_id
      WHERE ${payClause.whereClause}
      GROUP BY method ORDER BY amount DESC`,
    ...payClause.params,
  ).map((m) => ({
    method: m.method,
    amount: round3(m.amount),
    paymentsCount: m.paymentsCount,
    sharePct: totalCollectedPeriod > 0 ? round1((m.amount / totalCollectedPeriod) * 100) ?? 0 : 0,
  }))

  // 8. Monthly Invoiced TTC vs Collected TTC Trend
  const monthlyCollectionTrend = db.all<{
    month: string
    invoicedTtc: number
    collectedTtc: number
  }>(
    `SELECT substr(d.date, 1, 7) month,
            coalesce(sum(d.invoiced), 0) invoicedTtc,
            coalesce(sum(d.collected), 0) collectedTtc
       FROM (
         SELECT invoice_date date,
                CASE doc_type WHEN 'credit_note' THEN -total_ttc ELSE total_ttc END invoiced,
                0 collected
           FROM sales_invoices
          WHERE status = 'posted' AND invoice_date > date(?, '-365 days') AND ${inScope("agency_id")}
         UNION ALL
         SELECT p.payment_date date, 0, p.amount
           FROM payments p
           JOIN sales_invoices s ON s.id = p.sales_invoice_id
          WHERE p.payment_date > date(?, '-365 days') AND ${inScope("s.agency_id")}
       ) d
      GROUP BY month ORDER BY month ASC`,
    asOf,
    asOf,
  ).map((m) => ({
    month: m.month,
    invoicedTtc: round3(m.invoicedTtc),
    collectedTtc: round3(m.collectedTtc),
  }))

  // 9. Due-date schedule of the open receivables (BI-03). This is the contractual calendar, not
  // a collection forecast: no ratio is applied. Overdue amounts are shown apart, and
  // overdue + sum(buckets) = outstanding. Nothing to schedule -> null with a reason.
  let receivablesDueSchedule: FinanceResponse["receivablesDueSchedule"] = null
  let receivablesDueScheduleReason: FinanceResponse["receivablesDueScheduleReason"] = null
  if (portfolio.total.count === 0) receivablesDueScheduleReason = "no_open_receivables"
  else if (portfolio.withDueDate === 0) receivablesDueScheduleReason = "due_dates_missing"
  else {
    receivablesDueSchedule = {
      outstanding: totalReceivables,
      overdue: { amount: overdueReceivables, invoicesCount: portfolio.overdue.count },
      buckets: RECEIVABLE_DUE_BUCKETS.map((def) => {
        const tally = portfolio.schedule.get(def.bucket)!
        return { bucket: def.bucket, label: def.label, amount: fromM(tally.amountM), invoicesCount: tally.count }
      }),
    }
  }

  const averagePaymentDelayDays = portfolio.averageDaysOverdue !== null ? Math.round(portfolio.averageDaysOverdue) : null

  return {
    asOf,
    range,
    kpis: {
      totalReceivables,
      overdueReceivables,
      overduePct,
      dsoDays,
      dsoDaysReason: dsoDays === null ? "no_sales_in_window" : null,
      totalSupplierPayables: null,
      totalSupplierPayablesReason: "supplier_payments_missing",
      supplierInvoicedTtc,
      totalCollectedPeriod,
      averagePaymentDelayDays,
      averagePaymentDelayDaysReason: averagePaymentDelayDays === null ? "no_overdue_receivables" : null,
    },
    agingBuckets,
    topDebtorCustomers,
    collectionByMethod,
    monthlyCollectionTrend,
    receivablesDueSchedule,
    receivablesDueScheduleReason,
    supplierPayablesSchedule: null,
    supplierPayablesScheduleReason: "supplier_payments_missing",
  }
}
