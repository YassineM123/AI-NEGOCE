import { describe, expect, it } from "vitest"
import request from "supertest"
import { analyticsOverviewSchema, platformContextSchema } from "../shared/contracts/analytics-platform.js"
import { bearer, makeApp } from "../tests/qa/support/harness.js"
import { hasPermission, permissionsForRole } from "./permissions.js"

describe("shared analytics permissions", () => {
  it.each([
    ["admin", ["analytics.bi.read", "analytics.ds.read", "agentic.read"]],
    ["manager", ["analytics.bi.read", "analytics.ds.read", "agentic.read"]],
    ["accountant", ["analytics.bi.read", "analytics.ds.read"]],
    ["commercial", ["analytics.bi.read", "agentic.read"]],
  ] as const)("grants least-privilege analytics access to %s", (role, expected) => {
    const actual = permissionsForRole(role).filter((permission) =>
      permission.startsWith("analytics.") || permission === "agentic.read",
    )
    expect(actual).toEqual(expected)
    for (const permission of expected) expect(hasPermission(role, permission)).toBe(true)
  })
})

describe("analytics platform API", () => {
  it("requires authentication", async () => {
    const { app } = makeApp()
    expect((await request(app).get("/api/v1/platform/context")).status).toBe(401)
    expect((await request(app).get("/api/v1/analytics/overview")).status).toBe(401)
  })

  it("exposes a truthful, contract-valid platform context", async () => {
    const { app } = makeApp()
    const response = await request(app).get("/api/v1/platform/context").set(bearer("dev-manager-sfax"))
    expect(response.status).toBe(200)
    expect(response.headers["cache-control"]).toBe("no-store")
    expect(platformContextSchema.safeParse(response.body).success).toBe(true)
    expect(response.body.principal.agencies).toEqual(["Sfax"])
    expect(response.body.platforms.dataScience).toEqual({
      status: "available",
      modelServingVerified: false,
    })
  })

  it("returns one scoped snapshot without claiming model serving", async () => {
    const { app, store } = makeApp()
    const first = await request(app)
      .get("/api/v1/analytics/overview?agency=Sfax")
      .set(bearer("dev-manager-sfax"))
    const second = await request(app)
      .get("/api/v1/analytics/overview?agency=Sfax")
      .set(bearer("dev-manager-sfax"))
    expect(first.status).toBe(200)
    expect(first.headers["cache-control"]).toBe("no-store")
    expect(analyticsOverviewSchema.safeParse(first.body).success).toBe(true)
    expect(first.body.scope).toEqual(["Sfax"])
    expect(first.body.snapshot).toMatchObject({
      sourceKind: "sandbox",
      isSynthetic: true,
    })
    expect(first.body.warnings).toContain(
      "DEMONSTRATION : donnees entierement fictives. Aucune connexion, lecture ou ecriture ERP.",
    )
    expect(first.body.snapshotId).toBe(second.body.snapshotId)
    // Sfax in the local fixture: FV-2502-0471 (10 285.714) + FV-2501-0377 (9 100), two invoices.
    expect(first.body.bi.data.revenue).toBe(19385.714)
    expect(first.body.bi.data.recordCount).toBe(2)
    expect(first.body.insights.summary.revenue).toBe(19385.714)
    expect(first.body.insights.summary.documentCount).toBe(2)
    expect(first.body.insights.currency).toBe("TND")
    expect(first.body.insights.coverage.modelServingVerified).toBe(false)
    expect(first.body.dataScience.status).toBe("available")
    expect(first.body.dataScience.modelServingVerified).toBe(false)
    expect(first.body.dataScience.predictions).toEqual([])
    expect(first.body.dataScience.analysis.version).toBe("ds-scoped-v1")
    expect(first.body.dataScience.analysis.scenarios.basisRevenueTnd).toBe(first.body.bi.data.revenue)
    expect(first.body.dataScience.analysis.portfolio.customers).toBe(first.body.insights.summary.customerCount)
    expect(first.body.dataScience.analysis.forecast.verifiedProduction).toBe(false)
    expect(store.audits.some((event) => event.action === "analytics.overview.viewed")).toBe(true)
  })

  it("serves detailed BI modules that reconcile with the scoped KPI snapshot", async () => {
    const { app } = makeApp()
    const res = await request(app).get("/api/v1/analytics/overview?agency=Sfax").set(bearer("dev-manager-sfax"))
    expect(res.status).toBe(200)
    expect(analyticsOverviewSchema.safeParse(res.body).success).toBe(true)
    const bi = res.body.bi.data, modules = res.body.insights.modules
    const millimes = (n: number) => Math.round(n * 1000)
    // Hand-computed on the Sfax rows of the local fixture (as-of 2026-10-15, no period):
    //   sales   FV-2502-0471 10 285.714 (cost 8 230) · FV-2501-0377 9 100 (cost 7 020)
    //   debts   10 285.714 due 2025-03-27 · 9 100 due 2025-02-20, both overdue
    //   stock   SIE-ERGO-PRO 4 × 685
    expect(modules.receivables.status).toBe("observed")
    expect(modules.receivables.outstanding).toBe(19385.714)
    expect(modules.receivables.overdue).toBe(19385.714)
    expect(bi.receivables).toBe(19385.714)
    expect(bi.overdue).toBe(19385.714)
    expect(modules.margin.status).toBe("observed")
    expect(modules.margin.byFamily).toEqual([
      { family: "Sièges Bureau", revenue: 10285.714, margin: 2055.714, marginPercent: 19.99, missingCostRows: 0 },
      { family: "Bureaux", revenue: 9100, margin: 2080, marginPercent: 22.86, missingCostRows: 0 },
    ])
    expect(millimes(bi.grossMargin)).toBe(4135714)
    expect(modules.stock.status).toBe("observed_current_snapshot")
    expect(modules.stock.totalValue).toBe(2740)
    expect(bi.inventoryValue).toBe(2740)
    expect(modules.stock.topByValue.map((r: { agency: string; reference: string }) => [r.agency, r.reference]))
      .toEqual([["Sfax", "SIE-ERGO-PRO"]])
    expect(modules.articles.status).toBe("observed")
    expect(modules.articles.topProducts.map((p: { label: string }) => p.label)).toEqual(["Siège Ergo Pro", "Bureau Atlas"])
    // The fixture carries no payment history: the module says so, it does not answer zero.
    expect(modules.cash).toEqual({
      status: "not_available", reasonCode: "collections_not_provided",
      reason: "Historique des encaissements clients non fourni par la source.",
    })
  })

  it("serves invoices, credit notes, basket and comparison periods computed by the server (BI-16, BI-26, BI-10)", async () => {
    const { app } = makeApp()
    const res = await request(app).get("/api/v1/analytics/overview")
      .query({ agency: "Sfax", from: "2025-01-01", to: "2025-02-28" }).set(bearer("dev-manager-sfax"))
    expect(res.status).toBe(200)
    expect(analyticsOverviewSchema.safeParse(res.body).success).toBe(true)
    const bi = res.body.bi.data, kpis = res.body.insights.kpis
    expect(bi.invoiceCount).toBe(2)
    expect(bi.creditNoteCount).toBe(0)
    expect(bi.creditNoteAmount).toBe(0)
    expect(bi.invoicedRevenue).toBe(19385.714)
    expect(bi.averageBasket).toBe(9692.857) // 19 385.714 / 2
    expect(kpis.averageBasket).toMatchObject({ value: 9692.857, unit: "TND", label: "Panier moyen HT", reason: null })
    expect(kpis.averageRevenuePerCustomer.value).toBe(9692.857) // two customers
    expect(kpis.costCoveragePercent.value).toBe(100)
    expect(kpis.markupOnCostPercent.value).toBe(27.12) // 4 135.714 / 15 250
    expect(kpis.creditNoteRatePercent.value).toBe(0)
    expect(kpis.discountAmount).toMatchObject({ value: null, reason: "line_gross_amount_not_in_dataset" })
    expect(kpis.dsoDays).toMatchObject({ value: null, reason: "position_as_of_date_outside_period" })
    expect(kpis.averageSettlementDays).toMatchObject({ value: null, reason: "collections_not_provided" })
    // 59 days (January + February 2025); the previous period ends the day before it starts.
    expect(res.body.insights.comparison.current).toMatchObject({ from: "2025-01-01", to: "2025-02-28", days: 59, revenue: 19385.714 })
    expect(res.body.insights.comparison.previousPeriod).toMatchObject({
      from: "2024-11-03", to: "2024-12-31", days: 59,
      label: "Période précédente de même durée (59 jours) : du 03/11/2024 au 31/12/2024",
      revenue: null, revenueChangePercent: null, revenueReason: "no_sales_in_reference_period",
    })
    expect(res.body.insights.comparison.previousYear).toMatchObject({ from: "2024-01-01", to: "2024-02-29", revenue: null })
    expect(res.body.insights.salesByRepresentative.rows).toEqual([
      { representative: "Yassine Khelifi", revenue: 19385.714, invoices: 2, sharePercent: 100 },
    ])
  })

  it("applies one applicability rule to the stock value and the stock module (BI-19)", async () => {
    const { app } = makeApp()
    const get = (from: string, to: string) => request(app).get("/api/v1/analytics/overview")
      .query({ agency: "Sfax", from, to }).set(bearer("dev-manager-sfax"))
    // Third quarter while the source is closed on 2026-10-15 (fourth quarter): N/D everywhere.
    const q3 = await get("2026-07-01", "2026-09-30")
    expect(q3.status).toBe(200)
    expect(analyticsOverviewSchema.safeParse(q3.body).success).toBe(true)
    expect(q3.body.insights.modules.stock).toMatchObject({ status: "not_available", reasonCode: "position_as_of_date_outside_period" })
    expect(q3.body.bi.data.inventoryValue).toBeNull()
    expect(q3.body.bi.data.inventoryValueReason).toBe("position_as_of_date_outside_period")
    expect(q3.body.insights.kpis.stockOutCount).toMatchObject({ value: null, reason: "position_as_of_date_outside_period" })
    expect(q3.body.bi.data.receivablesPortfolioAsOf).toMatchObject({ amount: null, overdue: null, reason: "position_as_of_date_outside_period" })
    // Fourth quarter, which contains the as-of date: the same value in both places.
    const q4 = await get("2026-10-01", "2026-12-31")
    expect(q4.body.insights.modules.stock).toMatchObject({ status: "observed_current_snapshot", totalValue: 2740, stockOutCount: 0 })
    expect(q4.body.bi.data.inventoryValue).toBe(2740)
    expect(q4.body.bi.data.inventoryValueReason).toBeNull()
    // BI-17: no invoice was issued in the quarter, the portfolio at the as-of date is 19 385.714.
    expect(q4.body.bi.data.receivablesBornInPeriod).toMatchObject({ amount: null, reason: "no_open_receivable_for_period_invoices" })
    expect(q4.body.bi.data.receivablesPortfolioAsOf).toMatchObject({
      amount: 19385.714, overdue: 19385.714, reason: null, label: "Encours clients à la date d’arrêté (15/10/2026)",
    })
  })

  it("never presents a past-period stock as observed", async () => {
    const { app } = makeApp()
    const res = await request(app).get("/api/v1/analytics/overview?from=2020-01-01&to=2020-01-31").set(bearer("dev-admin"))
    expect(res.status).toBe(200)
    expect(res.body.insights.modules.stock.status).toBe("not_available")
  })

  it("fails closed for another agency and another tenant", async () => {
    const { app } = makeApp()
    const agency = await request(app)
      .get("/api/v1/analytics/overview?agency=Tunis%20Centre")
      .set(bearer("dev-manager-sfax"))
    expect(agency.status).toBe(403)
    expect(agency.body.error.code).toBe("AGENCY_FORBIDDEN")

    const tenant = await request(app)
      .get("/api/v1/analytics/overview")
      .set(bearer("dev-admin-org-b"))
    expect(tenant.status).toBe(403)
    expect(tenant.body.error.code).toBe("ERP_SOURCE_UNAVAILABLE")
  })


  it("keeps agency and period snapshots consistent with the governed BI calculator", async () => {
    const { app } = makeApp()
    // Expected values are literals computed by hand on the Sfax rows of the local fixture
    // (sales and open invoices dated 2025-01-21 and 2025-02-25 only).
    const cases = [
      { from: "2026-07-01", to: "2026-09-30", revenue: 0, receivables: 0, documents: 0, basis: null },
      { from: "2026-10-01", to: "2026-12-31", revenue: 0, receivables: 0, documents: 0, basis: null },
      { from: "2025-01-01", to: "2025-02-28", revenue: 19385.714, receivables: 19385.714, documents: 2, basis: 19385.714 },
      { from: "2025-02-01", to: "2025-02-28", revenue: 10285.714, receivables: 10285.714, documents: 1, basis: 10285.714 },
    ]
    const periods = cases.map(({ from, to }) => ({ from, to }))
    const snapshots: string[] = []
    for (const { revenue, receivables, documents, basis, ...period } of cases) {
      const response = await request(app).get("/api/v1/analytics/overview")
        .query({ agency: "Sfax", ...period })
        .set(bearer("dev-manager-sfax"))
      expect(response.status).toBe(200)
      expect(analyticsOverviewSchema.safeParse(response.body).success).toBe(true)
      expect(response.body.scope).toEqual(["Sfax"])
      expect(response.body.bi.data.filters.from).toBe(period.from)
      expect(response.body.bi.data.filters.to).toBe(period.to)
      expect(response.body.bi.data.revenue).toBe(revenue)
      expect(response.body.bi.data.receivables).toBe(receivables)
      expect(response.body.bi.data.recordCount).toBe(documents)
      expect(response.body.dataScience.modelServingVerified).toBe(false)
      expect(response.body.dataScience.analysis.scenarios.basisRevenueTnd).toBe(basis)
      expect(response.body.dataScience.analysis.trend.months).toEqual(response.body.insights.months)
      expect(response.body.agentic.availableAgents).toHaveLength(4)
      snapshots.push(response.body.snapshotId)
    }
    expect(new Set(snapshots).size).toBe(cases.length)
    const denied = await request(app).get("/api/v1/analytics/overview")
      .query({ agency: "Tunis Centre", ...periods[0] })
      .set(bearer("dev-manager-sfax"))
    expect(denied.status).toBe(403)
    const commercial=await request(app).get("/api/v1/analytics/overview?agency=Tunis%20Centre")
      .set(bearer("dev-commercial-tunis"))
    expect(commercial.status).toBe(200)
    expect(commercial.body.dataScience.status).toBe("forbidden")
    expect(commercial.body.dataScience.analysis).toBeUndefined()
  })

  it("returns identical BI revenue and DS/Agentic forecast from one agency-period dataset",async()=>{
    const {app}=makeApp()
    const filters={agency:"Sfax",from:"2025-01-01",to:"2025-12-31"}
    const overview=await request(app).get("/api/v1/analytics/overview")
      .query(filters).set(bearer("dev-manager-sfax"))
    const agentic=await request(app).get("/api/v1/agentic/workspace/predictions")
      .query(filters).set(bearer("dev-manager-sfax"))
    expect(overview.status).toBe(200)
    expect(agentic.status).toBe(200)
    const ds=overview.body.dataScience.analysis
    expect(ds.source).toBe(overview.body.snapshot.source)
    expect(ds.scenarios.basisRevenueTnd).toBe(overview.body.bi.data.revenue)
    expect(ds.trend.months).toEqual(overview.body.insights.months)
    expect(ds.forecast.status).toBe(agentic.body.status)
    expect(ds.forecast.predictions).toEqual(agentic.body.predictions)
    expect(ds.forecast.modelVersion).toBe(agentic.body.model.version)
    expect(overview.body.dataScience.modelServingVerified).toBe(false)
  })

  it("rejects invalid periods", async () => {
    const { app } = makeApp()
    const response = await request(app)
      .get("/api/v1/analytics/overview?from=2026-12-31&to=2026-01-01")
      .set(bearer("dev-admin"))
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe("INVALID_REQUEST")
  })
})
