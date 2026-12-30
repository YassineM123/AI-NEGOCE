import { beforeAll, describe, expect, it } from "vitest"
import { ErpDatabase } from "../erp-db.js"
import {
  computeExecutiveCockpit,
  computeSalesIntelligence,
  computeProfitability,
  computePurchases,
  computeInventory,
  computeFinance,
  computeDiagnostics,
  computeAlerts,
  acknowledgeAlert,
  computeForecasting,
  generateExportReport,
} from "./index.js"

describe("BI 360 Enterprise Modules A-J (ERP Sandbox Verification)", () => {
  let db: ErpDatabase | null

  beforeAll(() => {
    db = ErpDatabase.open()
  })

  it("opens the local ERP database", () => {
    expect(db).not.toBeNull()
    expect(db!.asOf()).toBeDefined()
  })

  it("Module A - Executive Cockpit computes its KPIs and agency breakdown", () => {
    const res = computeExecutiveCockpit(db!, "*", { period: "year" })
    expect(res).toBeDefined()
    expect(res.kpis.revenueHt.value).toBeGreaterThan(0)
    expect(res.kpis.grossMargin.value).toBeGreaterThan(0)
    expect(res.kpis.markupRate.value).toBeGreaterThan(0)
    expect(res.kpis.marginRate.value).toBeGreaterThan(0)
    expect(res.kpis.purchasesHt.value).toBeGreaterThan(0)
    expect(res.kpis.receivablesTotal.value).toBeGreaterThan(0)
    expect(res.kpis.inventoryValuation.value).toBeGreaterThan(0)
    // No objective table and no supplier payments in the model: never a derived number.
    expect(res.kpis.salesTarget.value).toBeNull()
    expect(res.kpis.targetAchievementRate.value).toBeNull()
    expect(res.kpis.supplierPayables.value).toBeNull()
    expect(res.kpis.supplierInvoicedTtc.value).toBeGreaterThan(0)
    expect(res.agenciesPerformance.length).toBeGreaterThan(0)
    expect(res.monthlyTrend.length).toBe(12)
  })

  it("Module B - Sales Intelligence computes customer Pareto and product rankings", () => {
    const res = computeSalesIntelligence(db!, "*", { period: "year" })
    expect(res.kpis.totalSalesHt).toBeGreaterThan(0)
    expect(res.topCustomers.length).toBeGreaterThan(0)
    expect(res.paretoCustomers.length).toBeGreaterThan(0)
    expect(res.topProducts.length).toBeGreaterThan(0)
    expect(res.salesByRep.length).toBeGreaterThan(0)
    expect(res.customerSegments.length).toBeGreaterThan(0)
  })

  it("Module C - Profitability Intelligence computes 4-factor margin waterfall", () => {
    const res = computeProfitability(db!, "*", { period: "year" })
    expect(res.kpis.grossMargin).toBeGreaterThan(0)
    expect(res.waterfallBridge.factors.length).toBe(4)
    expect(res.marginByCategory.length).toBeGreaterThan(0)
    expect(res.marginByCustomer.length).toBeGreaterThan(0)
  })

  it("Module D - Purchases & Suppliers computes supplier concentration and PO stats", () => {
    const res = computePurchases(db!, "*", { period: "year" })
    expect(res.kpis.totalPurchasesHt).toBeGreaterThan(0)
    expect(res.topSuppliers.length).toBeGreaterThan(0)
    expect(res.supplierConcentrationPareto.length).toBeGreaterThan(0)
  })

  it("Module E - Inventory Intelligence computes ABC and XYZ classification", () => {
    const res = computeInventory(db!, "*", {})
    expect(res.kpis.totalValuation).toBeGreaterThan(0)
    expect(res.abcClassification.length).toBe(3)
    expect(res.xyzDemandAnalysis).not.toBeNull()
    expect(res.xyzDemandAnalysis!.length).toBe(3)
    // Every position in stock is either classified or reported as without demand.
    const stocked = res.valuationByAgency.reduce((sum, a) => sum + a.itemsCount, 0)
    expect(res.xyzMethod!.classifiedCount + res.xyzMethod!.noDemandCount).toBe(stocked)
    expect(res.xyzDemandAnalysis!.reduce((sum, x) => sum + x.itemsCount, 0)).toBe(res.xyzMethod!.classifiedCount)
    // Reorder alerts are counted before the list is cut, and include stock-outs.
    expect(res.kpis.reorderAlertCount).toBeGreaterThanOrEqual(res.reorderRecommendations.length)
    expect(res.kpis.reorderAlertCount).toBe(computeAlerts(db!, "*", true).reorderAlertCount)
    expect(res.valuationByAgency.length).toBeGreaterThan(0)
  })

  it("Module F - Finance & Receivables computes a reconciled aged balance and due-date schedule", () => {
    const res = computeFinance(db!, "*", { period: "year" })
    expect(res.kpis.totalReceivables).toBeGreaterThan(0)
    expect(res.agingBuckets.map((b) => b.bucket)).toEqual(["not_due", "1-30", "31-60", "61-90", "91-120", "120+", "no_due_date"])
    const millimes = (amounts: number[]) => amounts.reduce((sum, a) => sum + Math.round(a * 1000), 0)
    expect(millimes(res.agingBuckets.map((b) => b.amount))).toBe(Math.round(res.kpis.totalReceivables * 1000))
    expect(millimes(res.agingBuckets.filter((b) => b.overdue).map((b) => b.amount))).toBe(
      Math.round(res.kpis.overdueReceivables * 1000),
    )
    const schedule = res.receivablesDueSchedule!
    expect(millimes([schedule.overdue.amount, ...schedule.buckets.map((b) => b.amount)])).toBe(
      Math.round(schedule.outstanding * 1000),
    )
    expect(res.kpis.totalSupplierPayables).toBeNull()
    expect(res.topDebtorCustomers.length).toBeGreaterThan(0)
  })

  it("Module G - Advanced Diagnostics provides deterministic root-cause decomposition", () => {
    const res = computeDiagnostics(db!, "*", { period: "year" })
    expect(res.diagnostics.length).toBe(3)
    expect(res.diagnostics[0].confidence).toBe("deterministic")
  })

  it("Module H - Business Alert Center detects alerts and supports acknowledgment", () => {
    const res = computeAlerts(db!, "*", true)
    expect(res.alerts.length).toBeGreaterThan(0)
    const firstAlert = res.alerts[0]
    expect(acknowledgeAlert(firstAlert.id)).toBe(true)

    // Unacknowledged should not include it
    const active = computeAlerts(db!, "*", false)
    expect(active.alerts.some((a) => a.id === firstAlert.id)).toBe(false)
  })

  it("Module I - Forecasting returns history, a labelled naive projection and an out-of-sample error", () => {
    const res = computeForecasting(db!, "*", {})
    expect(res.salesForecast.length).toBeGreaterThan(12)
    expect(res.projection.method).toBe("naive_mean_last_complete_months")
    expect(res.projection.methodLabel).toContain("non validée")
    expect(res.projection.monthlyValue).toBeGreaterThan(0)
    expect(res.accuracyMetrics.sample).toBe("out_of_sample_holdout")
    expect(res.accuracyMetrics.mape).not.toBeNull()
    expect(res.salesForecast.filter((p) => p.forecastValue !== null)).toHaveLength(res.forecastHorizonMonths)
    expect(res.simulations.priceSensitivity.length).toBe(4)
    expect(res.simulations.costInflationSensitivity.length).toBe(4)
  })

  it("Module J - Reporting exports multi-section corporate CSV report", () => {
    const csv = generateExportReport(db!, "*", { period: "year" }, { format: "csv" })
    expect(typeof csv).toBe("string")
    expect(csv).toContain("AI-NÉGOCE / NEXORA")
    expect(csv).toContain("VUE EXÉCUTIVE")
    expect(csv).toContain("PERFORMANCE PAR AGENCE")
  })

  it("respects agency scope restriction (e.g. Sfax only)", () => {
    const all = computeExecutiveCockpit(db!, "*", { period: "year" })
    const sfax = computeExecutiveCockpit(db!, ["Sfax"], { period: "year" })
    expect(sfax.kpis.revenueHt.value!).toBeLessThan(all.kpis.revenueHt.value!)
  })
})
