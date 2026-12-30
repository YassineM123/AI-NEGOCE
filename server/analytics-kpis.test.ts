// Governed KPI definitions (audit BI-10, BI-13, BI-14, BI-16, BI-17, BI-19, BI-26, section D).
// Every expected value below is computed by hand from the fixture of this file and written
// as a literal: none is produced by the code under test.
import { describe, expect, it } from "vitest"
import { analyticsOverviewSchema } from "../shared/contracts/analytics-platform.js"
import { buildAnalyticsInsights } from "./analytics-insights.js"
import {
  DORMANT_STOCK_THRESHOLD_DAYS, comparisonPeriods, computeDso, dormantStock, dsoCountBack,
  sameDateYearBefore, settlementDelay,
} from "./analytics-kpis.js"
import { buildAnalyticsOverview } from "./analytics-platform.js"
import { DS_POLICY } from "./ds-policy.js"
import { defaultDataset, overview, type Dataset } from "./services.js"

const AS_OF = "2026-03-31"
const MARCH = { agencies: ["Sfax"], from: "2026-03-01", to: "2026-03-31" }

/**
 * Sfax, March 2026 (as-of 2026-03-31):
 *   F1 05/03 invoice     L1 600 HT cost 400 (P1, Amel) · L2 400 HT cost 450 (P2, Amel)   TTC 1190
 *   F2 20/03 invoice     500 HT, cost unknown (P1, Yassine)                             TTC  695
 *   A1 25/03 credit note −100 HT, cost −80 (P1, Amel)                                   TTC  119
 * Before: F3 10/02/2026 300 HT (TTC 357) · F0 10/03/2025 800 HT (TTC 952).
 * Out of scope: T1 (Tunis Centre) and X1 (cancelled).
 */
function fixture(): Dataset {
  const base = defaultDataset()
  const line = (id: string, invoiceId: string, date: string, revenue: number, cost: number | null, extra: Partial<Dataset["sales"][number]> = {}) => ({
    id, invoiceId, date, agency: "Sfax", customer: "Client " + (extra.customerId ?? "C1"), customerId: "C1",
    product: "Produit " + (extra.productId ?? "P1"), productId: "P1", family: "Famille", representative: "Amel",
    revenue, cost, kind: "invoice" as const, status: "posted" as const, quantity: 1, ...extra,
  })
  const stock = (reference: string, quantity: number, unitCost: number, openingDate?: string) =>
    ({ reference, product: "Article " + reference, agency: "Sfax", quantity, reorderPoint: 0, unitCost, ...(openingDate ? { openingDate } : {}) })
  const move = (id: string, sku: string, date: string, type: "sale" | "receipt" | "transfer_in" | "adjustment") =>
    ({ id, date, agency: "Sfax", productId: sku, sku, type, quantity: type === "sale" ? -1 : 1, reference: id })
  return {
    ...base,
    sales: [
      line("F1-L1", "F1", "2026-03-05", 600, 400),
      line("F1-L2", "F1", "2026-03-05", 400, 450, { productId: "P2" }),
      line("F2-L1", "F2", "2026-03-20", 500, null, { customerId: "C2", representative: "Yassine" }),
      line("A1-L1", "A1", "2026-03-25", -100, -80, { kind: "credit_note" }),
      line("F3-L1", "F3", "2026-02-10", 300, 200),
      line("F0-L1", "F0", "2025-03-10", 800, 500),
      line("T1-L1", "T1", "2026-03-10", 9999, 1, { agency: "Tunis Centre" }),
      line("X1-L1", "X1", "2026-03-11", 5000, 1, { status: "cancelled" }),
    ],
    salesDocuments: [
      { invoiceId: "F1", agency: "Sfax", date: "2026-03-05", kind: "invoice", totalTtcTnd: 1190 },
      { invoiceId: "F2", agency: "Sfax", date: "2026-03-20", kind: "invoice", totalTtcTnd: 695 },
      { invoiceId: "A1", agency: "Sfax", date: "2026-03-25", kind: "credit_note", totalTtcTnd: 119 },
      { invoiceId: "F3", agency: "Sfax", date: "2026-02-10", kind: "invoice", totalTtcTnd: 357 },
      { invoiceId: "F0", agency: "Sfax", date: "2025-03-10", kind: "invoice", totalTtcTnd: 952 },
      { invoiceId: "T1", agency: "Tunis Centre", date: "2026-03-10", kind: "invoice", totalTtcTnd: 11898.81 },
    ],
    // Open balances only (F1 and F0 are settled): F2 not due, F3 19 days late.
    receivables: [
      { invoiceId: "F2", agency: "Sfax", customer: "Client C2", customerId: "C2", date: "2026-03-20", dueDate: "2026-04-19", outstanding: 595 },
      { invoiceId: "F3", agency: "Sfax", customer: "Client C1", customerId: "C1", date: "2026-02-10", dueDate: "2026-03-12", outstanding: 357 },
      { invoiceId: "T1", agency: "Tunis Centre", customer: "Client C1", customerId: "C1", date: "2026-03-10", dueDate: "2026-03-11", outstanding: 11898.81 },
    ],
    collections: [
      { id: "P1", invoiceId: "F1", agency: "Sfax", customerId: "C1", date: "2026-03-15", amountTnd: 571 },
      { id: "P2", invoiceId: "F1", agency: "Sfax", customerId: "C1", date: "2026-03-25", amountTnd: 500 },
      { id: "P3", invoiceId: "F2", agency: "Sfax", customerId: "C2", date: "2026-03-28", amountTnd: 100 },
      { id: "P0", invoiceId: "F0", agency: "Sfax", customerId: "C1", date: "2025-04-09", amountTnd: 952 },
    ],
    inventory: [
      stock("S-ACTIVE", 10, 5), stock("S-DORMANT", 4, 25), stock("S-RECEIVED", 3, 10),
      stock("S-NEVER", 2, 100, "2025-01-01"), stock("S-NEW", 1, 40), stock("S-UNDATED", 5, 2),
      stock("S-EDGE", 1, 1), stock("S-OUT", 0, 30), stock("S-NEG", -2, 10),
      { reference: "T-STOCK", product: "Article Tunis", agency: "Tunis Centre", quantity: 100, reorderPoint: 0, unitCost: 1000 },
    ],
    stockMovements: [
      move("M1", "S-ACTIVE", "2026-03-01", "sale"),
      move("M2", "S-DORMANT", "2025-11-01", "receipt"), move("M3", "S-DORMANT", "2025-12-31", "sale"),
      move("M4", "S-RECEIVED", "2025-06-01", "sale"), move("M5", "S-RECEIVED", "2026-03-30", "receipt"),
      move("M6", "S-NEW", "2026-03-15", "receipt"),
      move("M7", "S-EDGE", "2026-01-01", "sale"),
      move("M8", "S-UNDATED", "2026-03-20", "adjustment"),
    ],
    metadata: { ...base.metadata, asOf: AS_OF, lastUpdated: AS_OF + "T00:00:00.000Z", source: "Jeu fictif KPI gouvernés" },
  }
}

describe("BI-16 — invoices, credit notes and average basket", () => {
  it("counts invoices and credit notes separately; the basket ignores credit notes", () => {
    const k = overview(MARCH, fixture())
    expect(k.revenue).toBe(1400) // 600 + 400 + 500 − 100
    expect(k.recordCount).toBe(3) // legacy count: F1, F2 and the credit note A1
    expect(k.invoiceCount).toBe(2)
    expect(k.creditNoteCount).toBe(1)
    expect(k.creditNoteAmount).toBe(100)
    expect(k.invoicedRevenue).toBe(1500)
    expect(k.averageBasket).toBe(750) // 1500 / 2, not 1400 / 3 = 466.667
  })
  it("returns a null basket, not zero, without any invoice", () => {
    const k = overview({ agencies: ["Sfax"], from: "2026-01-01", to: "2026-01-31" }, fixture())
    expect(k.invoiceCount).toBe(0)
    expect(k.averageBasket).toBeNull()
  })
})

describe("BI-26 — ratios served by the contract", () => {
  const kpis = buildAnalyticsInsights(fixture(), MARCH).kpis
  it("serves each ratio with its unit, French label and formula", () => {
    expect(kpis.averageBasket).toEqual({
      value: 750, unit: "TND", label: "Panier moyen HT", reason: null,
      formula: "CA facturé HT des factures / nombre de factures (avoirs exclus des deux termes).",
    })
    expect(kpis.invoiceCount.value).toBe(2)
    expect(kpis.creditNoteCount.value).toBe(1)
    expect(kpis.creditNoteAmount.value).toBe(100)
    expect(kpis.creditNoteRatePercent.value).toBe(6.67) // 100 / 1500
    expect(kpis.averageRevenuePerCustomer.value).toBe(700) // 1400 / 2 customers
    expect(kpis.averageRevenuePerProduct.value).toBe(700) // 1400 / 2 products
    expect(kpis.costCoveragePercent.value).toBe(75) // 3 costed rows out of 4
    expect(kpis.markupOnCostPercent.value).toBe(16.88) // (900 − 770) / 770
    expect(kpis.markupOnCostPercent.label).toBe("Taux de marge sur coûts connus")
    expect(kpis.averageCollection.value).toBe(390.333) // (571 + 500 + 100) / 3
    expect(kpis.receivablesOver90SharePercent.value).toBe(0)
  })
  it("counts negative-margin invoice lines and their loss; credit notes are not judged", () => {
    expect(kpis.negativeMarginLineCount.value).toBe(1) // F1-L2: 400 HT for a cost of 450
    expect(kpis.negativeMarginLoss.value).toBe(50)
  })
  it("reports a missing source as null with a reason, never as zero", () => {
    expect(kpis.discountAmount).toMatchObject({ value: null, reason: "line_gross_amount_not_in_dataset" })
    expect(kpis.discountRatePercent.value).toBeNull()
    const empty = buildAnalyticsInsights(fixture(), { agencies: ["Sfax"], from: "2026-01-01", to: "2026-01-31" }).kpis
    expect(empty.averageBasket).toMatchObject({ value: null, reason: "no_invoice_in_period" })
    expect(empty.costCoveragePercent).toMatchObject({ value: null, reason: "no_sales_row" })
    expect(empty.markupOnCostPercent).toMatchObject({ value: null, reason: "no_known_cost" })
    expect(empty.averageRevenuePerCustomer).toMatchObject({ value: null, reason: "no_active_customer" })
    expect(empty.stockOutCount).toMatchObject({ value: null, reason: "position_as_of_date_outside_period" })
    expect(empty.dsoDays).toMatchObject({ value: null, reason: "position_as_of_date_outside_period" })
  })
  it("serves revenue per sales representative, credit notes deducted", () => {
    const reps = buildAnalyticsInsights(fixture(), MARCH).salesByRepresentative
    expect(reps).toMatchObject({ status: "observed", representativeCount: 2, unassignedRevenue: 0 })
    expect(reps.status === "observed" && reps.rows).toEqual([
      { representative: "Amel", revenue: 900, invoices: 1, sharePercent: 64.29 },
      { representative: "Yassine", revenue: 500, invoices: 1, sharePercent: 35.71 },
    ])
    const data = fixture()
    const anonymous = { ...data, sales: data.sales.map((s) => ({ ...s, representative: "—" })) }
    expect(buildAnalyticsInsights(anonymous, MARCH).salesByRepresentative)
      .toMatchObject({ status: "not_available", reasonCode: "representative_not_provided" })
  })
})

describe("BI-10 — one comparison rule served with its label", () => {
  it("previous period: same length, ending the day before the current start", () => {
    const c = comparisonPeriods("2026-03-01", "2026-03-31", AS_OF)
    expect(c.current).toMatchObject({ from: "2026-03-01", to: "2026-03-31", days: 31, truncatedAtAsOf: false })
    expect(c.previousPeriod).toEqual({
      from: "2026-01-29", to: "2026-02-28", days: 31,
      label: "Période précédente de même durée (31 jours) : du 29/01/2026 au 28/02/2026",
      shortLabel: "vs période précédente (du 29/01/2026 au 28/02/2026)",
    })
    expect(c.previousYear).toEqual({
      from: "2025-03-01", to: "2025-03-31", days: 31,
      label: "N-1, mêmes dates un an plus tôt : du 01/03/2025 au 31/03/2025",
      shortLabel: "vs N-1 (du 01/03/2025 au 31/03/2025)",
    })
  })
  it("a custom period has no day in common with its previous period", () => {
    const c = comparisonPeriods("2026-03-10", "2026-03-19", AS_OF)
    expect(c.previousPeriod).toMatchObject({ from: "2026-02-28", to: "2026-03-09", days: 10 })
  })
  it("for any range, the reference periods end before the current start", () => {
    let seed = 20261230
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const base = Date.parse("2019-01-01T00:00:00Z")
    for (let i = 0; i < 3000; i++) {
      const from = new Date(base + Math.floor(random() * 3000) * 86400000).toISOString().slice(0, 10)
      const length = Math.floor(random() * (i % 3 === 0 ? 900 : 120))
      const to = new Date(Date.parse(from + "T00:00:00Z") + length * 86400000).toISOString().slice(0, 10)
      const c = comparisonPeriods(from, to, "2099-12-31")
      expect(c.previousPeriod!.to < from).toBe(true)
      expect(c.previousPeriod!.days).toBe(length + 1)
      expect(c.previousPeriod!.from <= c.previousPeriod!.to).toBe(true)
      if (c.previousYear) {
        expect(c.previousYear.to < from).toBe(true)
        expect(c.previousYear.from <= c.previousYear.to).toBe(true)
      } else expect(c.previousYearReason).toBe("period_longer_than_one_year")
      if (length < 365) expect(c.previousYear).not.toBeNull()
    }
  })
  it("keeps month ends and maps 29 February to 28 February", () => {
    expect(sameDateYearBefore("2025-02-28")).toBe("2024-02-29")
    expect(sameDateYearBefore("2024-02-29")).toBe("2023-02-28")
    expect(sameDateYearBefore("2026-06-15")).toBe("2025-06-15")
    expect(sameDateYearBefore("2026-12-31")).toBe("2025-12-31")
  })
  it("compares the observed period only and refuses open or future periods", () => {
    const partial = comparisonPeriods("2026-03-01", "2026-06-30", AS_OF)
    expect(partial.current).toMatchObject({ to: "2026-03-31", days: 31, truncatedAtAsOf: true })
    expect(partial.previousPeriod).toMatchObject({ from: "2026-01-29", to: "2026-02-28" })
    expect(comparisonPeriods(undefined, "2026-03-31", AS_OF)).toMatchObject({ current: null, previousPeriod: null, reason: "period_bounds_required" })
    expect(comparisonPeriods("2026-04-01", "2026-04-30", AS_OF)).toMatchObject({ previousPeriod: null, reason: "period_after_as_of" })
  })
  it("serves the revenue of each reference period on the same scope", () => {
    const c = buildAnalyticsInsights(fixture(), MARCH).comparison
    expect(c.current?.revenue).toBe(1400)
    expect(c.previousPeriod).toMatchObject({ revenue: 300, revenueChangePercent: 366.67, revenueReason: null }) // F3
    expect(c.previousYear).toMatchObject({ revenue: 800, revenueChangePercent: null, revenueReason: "reference_period_before_history" }) // F0 is the first sale: March 2025 is only partly covered
    const february = buildAnalyticsInsights(fixture(), { agencies: ["Sfax"], from: "2026-02-01", to: "2026-02-28" }).comparison
    expect(february.previousPeriod).toMatchObject({ revenue: null, revenueChangePercent: null, revenueReason: "no_sales_in_reference_period" })
  })
})

describe("BI-13 — DSO by exhaustion and real settlement delay", () => {
  it("counts back the most recent invoicing days needed to exhaust the open balance", () => {
    // Balance 500. 31/03: 100 (1 day, 400 left) · 30/03: nothing (2 days) · 29/03: 200 (3 days,
    // 200 left) · 28/03 → 21/03: 8 days without invoicing (11 days) · 20/03: 400, half of it
    // is enough → 11.5 days.
    const invoicedByDay = new Map([["2026-03-31", 100_000], ["2026-03-29", 200_000], ["2026-03-20", 400_000]])
    expect(dsoCountBack({ asOf: AS_OF, outstanding: 500_000, invoicedByDay })).toEqual({ days: 11.5, reason: null })
    expect(dsoCountBack({ asOf: AS_OF, outstanding: 900_000, invoicedByDay })).toEqual({ days: null, reason: "receivables_exceed_invoiced_history" })
    expect(dsoCountBack({ asOf: AS_OF, outstanding: 0, invoicedByDay })).toEqual({ days: null, reason: "no_open_receivable" })
  })
  it("computes the DSO of the scope at the as-of date from TTC documents", () => {
    // Open balance 595 + 357 = 952. 31/03 → 26/03: 6 days. 25/03: credit note −119 → balance
    // 1071 (7 days). 24/03 → 21/03: 11 days. 20/03: 695 → 376 left (12 days). 19/03 → 06/03:
    // 26 days. 05/03: 1190 invoiced, 376 / 1190 = 0.316 → 26.3 days.
    expect(computeDso(fixture(), MARCH)).toEqual({ days: 26.3, reason: null })
    expect(buildAnalyticsInsights(fixture(), MARCH).kpis.dsoDays).toMatchObject({
      value: 26.3, unit: "j", label: "DSO (méthode par épuisement)", reason: null,
    })
  })
  it("is N/D with a reason when the TTC basis is absent, incomplete or the period excludes the as-of date", () => {
    const data = fixture()
    expect(computeDso({ ...data, salesDocuments: undefined }, MARCH)).toEqual({ days: null, reason: "invoiced_ttc_not_provided" })
    expect(computeDso({ ...data, salesDocuments: data.salesDocuments!.filter((d) => d.invoiceId !== "F3") }, MARCH))
      .toEqual({ days: null, reason: "invoiced_ttc_incomplete" })
    expect(computeDso(data, { agencies: ["Sfax"], from: "2026-02-01", to: "2026-02-28" }))
      .toEqual({ days: null, reason: "position_as_of_date_outside_period" })
    expect(computeDso(defaultDataset(), {})).toEqual({ days: null, reason: "invoiced_ttc_not_provided" })
  })
  it("measures the real invoice-to-payment delay on settled invoices only", () => {
    // F1 (settled): 571 paid after 10 days, 500 after 20 days → (5710 + 10000) / 1071 = 14.67.
    // P3 belongs to F2, still open: excluded and counted.
    expect(settlementDelay(fixture(), MARCH)).toEqual({
      days: 14.67, reason: null, payments: 2, settledInvoices: 1, amount: 1071, excludedPayments: 1,
    })
    expect(buildAnalyticsInsights(fixture(), MARCH).kpis.averageSettlementDays).toMatchObject({
      value: 14.67, unit: "j", label: "Délai réel moyen de règlement",
    })
    // April 2025: F0 (10/03/2025) paid on 09/04/2025 → 30 days.
    expect(settlementDelay(fixture(), { agencies: ["Sfax"], from: "2025-04-01", to: "2025-04-30" }).days).toBe(30)
    expect(settlementDelay({ ...fixture(), collections: undefined }, MARCH)).toMatchObject({ days: null, reason: "collections_not_provided" })
    expect(settlementDelay(fixture(), { agencies: ["Sfax"], from: "2026-01-01", to: "2026-01-31" }))
      .toMatchObject({ days: null, reason: "no_settled_invoice_payment_in_period" })
  })
})

describe("BI-14 — dormant stock and stock-outs", () => {
  it("uses the Data Science policy constant as its threshold", () => {
    expect(DORMANT_STOCK_THRESHOLD_DAYS).toBe(DS_POLICY.stock.salesRateWindowDays)
    expect(DORMANT_STOCK_THRESHOLD_DAYS).toBe(90)
  })
  it("ages a position from its last sale, receipt or opening and isolates never-sold stock", () => {
    const d = dormantStock(fixture(), { agencies: ["Sfax"] }, AS_OF)
    expect(d).toMatchObject({
      status: "observed", thresholdDays: 90, positionsInStock: 7,
      // S-ACTIVE 50 + S-RECEIVED 30 (received on 30/03) + S-NEW 40 + S-EDGE 1 (89 days).
      active: { positions: 4, value: 121 },
      // S-DORMANT: last sale on 31/12/2025, exactly 90 days.
      dormant: { positions: 1, value: 100 },
      // S-NEVER: opened on 01/01/2025, never sold — its own bucket.
      neverSold: { positions: 1, value: 200 },
      // S-UNDATED: no sale, receipt or opening date.
      undated: { positions: 1, value: 10 },
      neverSoldRecentPositions: 1, // S-NEW
      dormantValueSharePercent: 23.2, // 100 / 431
    })
    expect(d.status === "observed" && d.top).toEqual([{
      reference: "S-DORMANT", product: "Article S-DORMANT", agency: "Sfax", quantity: 4, value: 100,
      lastSale: "2025-12-31", lastReceipt: "2025-11-01", ageDays: 90,
    }])
  })
  it("a position received yesterday is not dormant", () => {
    const data = fixture()
    const received = { ...data, stockMovements: [...data.stockMovements!, { id: "M9", date: "2026-03-30", agency: "Sfax", productId: "S-DORMANT", sku: "S-DORMANT", type: "receipt" as const, quantity: 5, reference: "M9" }] }
    expect(dormantStock(received, { agencies: ["Sfax"] }, AS_OF)).toMatchObject({ dormant: { positions: 0, value: 0 }, active: { positions: 5, value: 221 } })
  })
  it("is N/D without a movement ledger", () => {
    expect(dormantStock({ ...fixture(), stockMovements: undefined }, { agencies: ["Sfax"] }, AS_OF))
      .toMatchObject({ status: "not_available", reasonCode: "stock_movements_not_provided" })
  })
  it("serves stock-outs and dormant stock in the stock module and the KPI catalogue", () => {
    const insights = buildAnalyticsInsights(fixture(), MARCH)
    expect(insights.modules.stock).toMatchObject({
      status: "observed_current_snapshot", positions: 9, totalValue: 411,
      stockOutCount: 2, zeroQuantityCount: 1, negativeQuantityCount: 1,
    })
    expect(insights.kpis.stockOutCount.value).toBe(2)
    expect(insights.kpis.dormantStockValue.value).toBe(100)
    expect(insights.kpis.dormantStockSharePercent.value).toBe(23.2)
    expect(insights.kpis.neverSoldStockValue.value).toBe(200)
  })
})

describe("BI-17 / BI-19 — explicit receivables and one applicability rule for the stock", () => {
  const principal = { id: "usr-qa", organizationId: "demo-fictive", name: "QA", role: "manager" as const, agencies: ["Sfax"] }
  const organization = { id: "demo-fictive", name: "Démo", status: "active" as const, isSynthetic: true }
  const build = (from: string, to: string) => buildAnalyticsOverview({
    principal, organization, scope: ["Sfax"], from, to, dataset: fixture(), sourceKind: "sandbox",
  })
  it("names the cohort of the period and the portfolio at the as-of date", () => {
    const bi = build("2026-03-01", "2026-03-31").bi.data
    expect(bi.receivables).toBe(595)
    expect(bi.receivablesBornInPeriod).toEqual({
      amount: 595, overdue: 0, basis: "invoices_issued_in_period_balance_as_of", asOf: AS_OF, reason: null,
      label: "Créances nées dans la période (factures émises du 01/03/2026 au 31/03/2026), solde au 31/03/2026",
      overdueLabel: "dont échu au 31/03/2026 (factures émises du 01/03/2026 au 31/03/2026)",
    })
    expect(bi.receivablesPortfolioAsOf).toEqual({
      amount: 952, overdue: 357, basis: "open_portfolio_as_of", asOf: AS_OF, reason: null,
      label: "Encours clients à la date d’arrêté (31/03/2026)",
      overdueLabel: "Encours clients échu à la date d’arrêté (31/03/2026)",
    })
    expect(bi.inventoryValue).toBe(411)
    expect(bi.inventoryValueReason).toBeNull()
  })
  it("a period before the as-of date has no stock value and no portfolio, with one reason", () => {
    const result = build("2026-02-01", "2026-02-28")
    expect(analyticsOverviewSchema.safeParse(result).success).toBe(true)
    expect(result.insights?.modules?.stock).toMatchObject({ status: "not_available", reasonCode: "position_as_of_date_outside_period" })
    expect(result.bi.data.inventoryValue).toBeNull()
    expect(result.bi.data.inventoryValueReason).toBe("position_as_of_date_outside_period")
    expect(result.bi.data.receivablesPortfolioAsOf).toMatchObject({ amount: null, overdue: null, reason: "position_as_of_date_outside_period" })
    // The cohort of February is still served: F3, 357 TND, due on 12/03/2026.
    expect(result.bi.data.receivablesBornInPeriod).toMatchObject({ amount: 357, overdue: 357, reason: null })
  })
})
