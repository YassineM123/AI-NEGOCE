import { describe, expect, it } from "vitest"
import { buildAnalyticsInsights } from "./analytics-insights.js"
import { defaultDataset, overview } from "./services.js"

describe("shared governed BI / Data Science insights", () => {
  it("reconciles monthly sales and customers with the scoped overview", () => {
    const data = defaultDataset()
    const filters = { agencies: ["Sfax"], from: "2025-01-01", to: "2025-02-28" }
    const result = buildAnalyticsInsights(data, filters)
    // Sfax, January–February 2025: FV-2501-0377 (9 100) + FV-2502-0471 (10 285.714).
    expect(result.summary.revenue).toBe(19385.714)
    expect(overview(filters, data).revenue).toBe(19385.714)
    expect(overview(filters, data).recordCount).toBe(2)
    expect(result.summary.documentCount).toBe(2)
    expect(result.summary.customerCount).toBe(2)
    expect(result.months.map((m) => m.month)).toEqual(["2025-01", "2025-02"])
    expect(result.months.reduce((n, m) => n + Math.round(m.revenue * 1000), 0))
      .toBe(Math.round(result.summary.revenue * 1000))
    expect(result.topCustomers.every((c) => c.lastPurchase <= result.referenceDate)).toBe(true)
    expect(result.coverage.costMissingRows).toBe(0)
    expect(result.coverage.modelServingVerified).toBe(false)
  })

  it("fails closed on a period without sales rather than generating a forecast", () => {
    const result = buildAnalyticsInsights(defaultDataset(), {
      agencies: ["Sfax"], from: "2026-10-01", to: "2026-12-31",
    })
    expect(result.summary.revenue).toBe(0)
    expect(result.summary.documentCount).toBe(0)
    expect(result.months).toEqual([])
    expect(result.topCustomers).toEqual([])
    expect(result.summary.monthlyChangePercent).toBeNull()
  })

  it("discloses missing extract fields and never invents receivables or costs", () => {
    const base = defaultDataset()
    const data = {
      ...base,
      metadata: { ...base.metadata, source: "IAINEG / Database/extractions" },
      sales: base.sales.map((row) => ({ ...row, agency: "Non ventilée (extraction)", cost: null })),
      receivables: [],
      inventory: [],
    }
    const result = buildAnalyticsInsights(data, { agencies: "*" })
    expect(result.coverage.costMissingRows).toBe(data.sales.length)
    expect(result.coverage.receivablesAvailable).toBe(false)
    expect(result.coverage.inventoryValuationAvailable).toBe(false)
    expect(result.coverage.agencyAttributionAvailable).toBe(false)
    // The six sales of the fixture: 7 495.798 + 10 285.714 + 6 840 + 12 400 + 9 100 + 15 800.
    expect(result.summary.revenue).toBe(61921.512)
    expect(overview({ agencies: "*" }, data).revenue).toBe(61921.512)
    // Unlinked extract: every position indicator is N/D with the same reason code.
    expect(result.modules.stock).toMatchObject({ status: "not_available", reasonCode: "source_not_linked" })
    expect(result.kpis.dsoDays).toMatchObject({ value: null, reason: "source_not_linked" })
    expect(result.kpis.markupOnCostPercent).toMatchObject({ value: null, reason: "no_known_cost" })
  })
})

describe("BI Standard portfolio and linked procurement", () => {
  it("returns full open portfolio at the current asOf, independent of invoice issue date", () => {
    const data = defaultDataset()
    const modules = buildAnalyticsInsights(data, { agencies: ["Sfax"], from: "2026-10-01", to: "2026-10-31" }).modules
    // Sfax open invoices at 2026-10-15: 10 285.714 (due 2025-03-27, 567 days late) and
    // 9 100 (due 2025-02-20, 602 days late) → 19 385.714, all in the 91+ bucket.
    // Weighted delay = (10 285.714 × 567 + 9 100 × 602) / 19 385.714 = 583.43 days.
    expect(modules.debtPortfolio).toMatchObject({
      status: "observed_current_snapshot", asOf: "2026-10-15",
      outstanding: 19385.714, overdue: 19385.714, overduePercent: 100, weightedOverdueDays: 583.43,
      documents: 2, customerCount: 2,
      buckets: [
        { key: "not_due", label: "Non échues", amount: 0, documents: 0 },
        { key: "late_1_30", label: "1–30 jours", amount: 0, documents: 0 },
        { key: "late_31_60", label: "31–60 jours", amount: 0, documents: 0 },
        { key: "late_61_90", label: "61–90 jours", amount: 0, documents: 0 },
        { key: "late_91_plus", label: "Plus de 90 jours", amount: 19385.714, documents: 2 },
      ],
      topDebtors: [
        { id: "Client Démo 01 SARL", agency: "Sfax", outstanding: 10285.714, overdue: 10285.714, documents: 1, daysOverdue: 567 },
        { id: "Client Démo 04 SARL", agency: "Sfax", outstanding: 9100, overdue: 9100, documents: 1, daysOverdue: 602 },
      ],
    })
    expect(buildAnalyticsInsights(data,{agencies:["Sfax"],to:"2025-01-01"}).modules.debtPortfolio.status).toBe("not_available")
  })
  it("uses only linked supplier invoices in the selected scope and date range", () => {
    const base = defaultDataset()
    const event = { orderId:"PO1",supplierId:"S1",supplier:"Supplier 1",agency:"Sfax",orderDate:"2026-09-01",invoiceDate:"2026-09-10",invoiceId:"SI1",lagDays:9,amountTnd:100 }
    const data = {...base,supplierDocuments:[event,{...event,invoiceId:"SI2",agency:"Tunis Centre",amountTnd:500}]}
    const filters={agencies:["Sfax"],from:"2026-09-01",to:"2026-09-30"}
    const p=buildAnalyticsInsights(data,filters).modules.purchases
    expect(p).toMatchObject({
      status: "observed", invoiceAmount: 100, invoiceCount: 1, supplierCount: 1, averageInvoice: 100,
      averageOrderToInvoiceDays: 9, orderCount: null,
      topSuppliers: [{ id: "S1", label: "Supplier 1", amount: 100, documents: 1, sharePercent: 100, averageOrderToInvoiceDays: 9 }],
    })
    expect(buildAnalyticsInsights({...data,supplierDocuments:[event,event]},filters).modules.purchases.status).toBe("not_available")
  })
})
