// Regression tests for the corrections of the 2026-12-30 audit on the BI 360 engine ("moteur A").
// Each test builds its own small SQLite base from the real schema and asserts literal values.
import { afterEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { ErpDatabase } from "../erp-db.js"
import {
  computeAlerts,
  computeDiagnostics,
  computeExecutiveCockpit,
  computeFinance,
  computeForecasting,
  computeInventory,
  computeProfitability,
  computePurchases,
  computeSalesIntelligence,
  generateExportReport,
  coefficientOfVariation,
  csvCell,
  holdoutError,
  isOpenPurchaseOrderStatus,
  naiveProjection,
  reorderStatus,
  xyzClassOf,
} from "./index.js"

const SCHEMA = fs.readFileSync(path.resolve("migrations/sqlite/001_erp.sql"), "utf8")
const opened: { db: ErpDatabase; file: string }[] = []

afterEach(() => {
  for (const { db, file } of opened.splice(0)) {
    db.close()
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true })
  }
})

/** A base with the real schema, two agencies, one category and one customer per agency. */
class Fixture {
  db: ErpDatabase
  private seq = 0
  constructor(asOf: string) {
    const file = path.join(os.tmpdir(), `bi-audit-${crypto.randomUUID()}.db`)
    const raw = new DatabaseSync(file)
    raw.exec(SCHEMA)
    raw.close()
    this.db = new ErpDatabase(file)
    opened.push({ db: this.db, file })
    this.db.run("INSERT INTO app_settings (key, value) VALUES ('as_of', ?)", asOf)
    this.db.run("INSERT INTO agencies (id, name, city) VALUES ('A1', 'Tunis', 'Tunis'), ('A2', 'Sfax', 'Sfax')")
    this.db.run("INSERT INTO product_categories (id, name, default_vat_rate) VALUES ('C1', 'Quincaillerie', 19)")
    this.db.run("INSERT INTO customers (id, name, agency_id) VALUES ('CU1', 'Client Un', 'A1'), ('CU2', 'Client Deux', 'A2')")
  }
  private next(prefix: string) {
    return `${prefix}${++this.seq}`
  }
  product(id: string, reorderPoint: number | null = null) {
    this.db.run(
      "INSERT INTO products (id, sku, name, category_id, reorder_point) VALUES (?, ?, ?, 'C1', ?)",
      id,
      `SKU-${id}`,
      `Article ${id}`,
      reorderPoint,
    )
    return id
  }
  supplier(id: string, city: string | null = null, terms: number | null = null) {
    this.db.run("INSERT INTO suppliers (id, name, city, payment_terms_days) VALUES (?, ?, ?, ?)", id, `Fournisseur ${id}`, city, terms)
    return id
  }
  /** A posted sales document; each line is [productId, lineHt, lineCost]. */
  sale(
    date: string,
    lines: [string, number, number | null][],
    opts: { docType?: "invoice" | "credit_note"; agency?: string; customer?: string; dueDate?: string | null } = {},
  ) {
    const id = this.next("S")
    const ht = lines.reduce((s, l) => s + l[1], 0)
    this.db.run(
      `INSERT INTO sales_invoices (id, number, doc_type, customer_id, agency_id, invoice_date, due_date, status, total_ht, total_ttc)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?)`,
      id,
      `F-${id}`,
      opts.docType ?? "invoice",
      opts.customer ?? "CU1",
      opts.agency ?? "A1",
      date,
      opts.dueDate ?? null,
      ht,
      ht,
    )
    for (const [productId, lineHt, lineCost] of lines) {
      this.db.run(
        `INSERT INTO sales_invoice_lines (id, sales_invoice_id, product_id, quantity, unit_price, line_ht, unit_cost, line_cost)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
        this.next("L"),
        id,
        productId,
        lineHt,
        lineHt,
        lineCost,
        lineCost,
      )
    }
    return id
  }
  receivable(outstanding: number, dueDate: string | null, invoiceDate = "2026-06-01") {
    const id = this.sale(invoiceDate, [], { dueDate })
    this.db.run("UPDATE sales_invoices SET total_ht = ?, total_ttc = ? WHERE id = ?", outstanding, outstanding, id)
    this.db.run(
      `INSERT INTO receivables (sales_invoice_id, customer_id, agency_id, invoice_date, due_date, total_ttc, outstanding, status)
       VALUES (?, 'CU1', 'A1', ?, ?, ?, ?, 'open')`,
      id,
      invoiceDate,
      dueDate,
      outstanding,
      outstanding,
    )
    return id
  }
  purchaseOrder(supplierId: string, status: string, totalHt: number, agency = "A1") {
    const id = this.next("PO")
    this.db.run(
      "INSERT INTO purchase_orders (id, supplier_id, agency_id, order_date, status, total_ht) VALUES (?, ?, ?, '2026-06-01', ?, ?)",
      id,
      supplierId,
      agency,
      status,
      totalHt,
    )
    return id
  }
  /** A supplier invoice with one line per [productId, unitCost, quantity]. */
  supplierInvoice(
    supplierId: string,
    date: string,
    lines: [string, number, number][],
    opts: { status?: string; agency?: string; totalTtc?: number } = {},
  ) {
    const id = this.next("SI")
    const ht = lines.reduce((s, l) => s + l[1] * l[2], 0)
    this.db.run(
      `INSERT INTO supplier_invoices (id, supplier_invoice_number, supplier_id, agency_id, invoice_date, total_ht, total_ttc, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      `FF-${id}`,
      supplierId,
      opts.agency ?? "A1",
      date,
      ht,
      opts.totalTtc ?? ht,
      opts.status ?? "posted",
    )
    for (const [productId, unitCost, quantity] of lines) {
      this.db.run(
        "INSERT INTO supplier_invoice_lines (id, supplier_invoice_id, product_id, quantity, unit_cost, line_ht) VALUES (?, ?, ?, ?, ?, ?)",
        this.next("SL"),
        id,
        productId,
        quantity,
        unitCost,
        unitCost * quantity,
      )
    }
    return id
  }
  stock(productId: string, quantity: number, reorderPoint: number | null, agency = "A1", unitCost = 2) {
    this.db.run(
      "INSERT INTO inventory (product_id, agency_id, current_quantity, unit_cost, reorder_point) VALUES (?, ?, ?, ?, ?)",
      productId,
      agency,
      quantity,
      unitCost,
      reorderPoint,
    )
  }
  /** One 'sale' stock movement per month, quantities given oldest month first. */
  monthlySales(productId: string, firstMonth: string, quantities: number[], agency = "A1") {
    let [year, month] = firstMonth.split("-").map(Number)
    for (const quantity of quantities) {
      if (quantity > 0) {
        this.db.run(
          "INSERT INTO stock_movements (id, date, product_id, agency_id, type, quantity) VALUES (?, ?, ?, ?, 'sale', ?)",
          this.next("M"),
          `${year}-${String(month).padStart(2, "0")}-15`,
          productId,
          agency,
          -quantity,
        )
      }
      if (++month > 12) {
        month = 1
        year++
      }
    }
  }
}

describe("BI 360 — empty base: no invented value (BI-01, BI-04, BI-05, BI-06)", () => {
  it("returns null with a reason instead of a default number", () => {
    const { db } = new Fixture("2026-06-30")

    const cockpit = computeExecutiveCockpit(db, "*", { period: "year" })
    expect(cockpit.kpis.salesTarget.value).toBeNull()
    expect(cockpit.kpis.salesTarget.unavailableReason).toBe("no_target_table")
    expect(cockpit.kpis.targetAchievementRate.value).toBeNull()
    expect(cockpit.kpis.targetAchievementRate.unavailableReason).toBe("no_target_table")
    expect(cockpit.kpis.supplierPayables.value).toBeNull()
    expect(cockpit.kpis.supplierPayables.unavailableReason).toBe("supplier_payments_missing")
    expect(cockpit.kpis.markupRate.value).toBeNull()
    expect(cockpit.kpis.marginRate.value).toBeNull()
    expect(cockpit.kpis.revenueHt.value).toBe(0)
    expect(cockpit.kpis.openOrdersCount.value).toBe(0)

    const finance = computeFinance(db, "*", { period: "year" })
    expect(finance.kpis.dsoDays).toBeNull()
    expect(finance.kpis.dsoDaysReason).toBe("no_sales_in_window")
    expect(finance.kpis.averagePaymentDelayDays).toBeNull()
    expect(finance.kpis.averagePaymentDelayDaysReason).toBe("no_overdue_receivables")
    expect(finance.kpis.totalSupplierPayables).toBeNull()
    expect(finance.kpis.totalSupplierPayablesReason).toBe("supplier_payments_missing")
    expect(finance.receivablesDueSchedule).toBeNull()
    expect(finance.receivablesDueScheduleReason).toBe("no_open_receivables")
    expect(finance.supplierPayablesSchedule).toBeNull()

    const inventory = computeInventory(db, "*", {})
    expect(inventory.kpis.estimatedCoverageDays).toBeNull()
    expect(inventory.kpis.estimatedCoverageDaysReason).toBe("no_cost_of_sales")
    expect(inventory.kpis.averageTurnoverRatio).toBeNull()
    expect(inventory.kpis.averageTurnoverRatioReason).toBe("no_stock")
    expect(inventory.kpis.reorderAlertCount).toBe(0)
    expect(inventory.xyzDemandAnalysis).toBeNull()
    expect(inventory.xyzDemandAnalysisReason).toBe("insufficient_history")
    expect(inventory.abcClassification.map((c) => c.sharePct)).toEqual([0, 0, 0])

    const forecasting = computeForecasting(db, "*", {})
    expect(forecasting.projection.monthlyValue).toBeNull()
    expect(forecasting.projection.reason).toBe("insufficient_history")
    expect(forecasting.accuracyMetrics.mape).toBeNull()
    expect(forecasting.accuracyMetrics.rmse).toBeNull()
    expect(forecasting.salesForecast).toEqual([])
    expect(forecasting.historicalMonthsRange).toBeNull()
    expect(forecasting.simulations.baseline).toBeNull()
    expect(forecasting.simulations.reason).toBe("no_sales_history")
    expect(forecasting.simulations.priceSensitivity).toEqual([])

    const sales = computeSalesIntelligence(db, "*", { period: "year" })
    expect(sales.kpis.averageOrderValue).toBeNull()
    expect(sales.kpis.averageOrderValueReason).toBe("no_invoices")
  })
})

describe("BI-01 — no sales objective is derived from the revenue", () => {
  it("keeps the objective null whatever the current and previous revenue", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.sale("2025-03-10", [["P1", 1000, 600]])
    f.sale("2026-03-10", [["P1", 2000, 1200]])
    const cockpit = computeExecutiveCockpit(f.db, "*", { period: "year" })
    expect(cockpit.kpis.revenueHt.value).toBe(2000)
    expect(cockpit.kpis.revenueHt.previousValue).toBe(1000)
    expect(cockpit.kpis.salesTarget.value).toBeNull()
    expect(cockpit.kpis.targetAchievementRate.value).toBeNull()
    expect(cockpit.kpis.salesTarget.subtitle).toBe("Non disponible — aucun objectif chargé")
    expect(JSON.stringify(cockpit)).not.toContain("Budget fixé")
  })
})

describe("DAT-05 / BI-18 — margin excludes lines without cost; one label per formula", () => {
  it("does not count a zero or missing cost as a 100 % margin", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.product("P2")
    f.product("P3")
    // 100 HT costing 60, 50 HT with cost 0 (missing after ingestion), 30 HT with NULL cost.
    f.sale("2026-03-10", [
      ["P1", 100, 60],
      ["P2", 50, 0],
      ["P3", 30, null],
    ])
    const cockpit = computeExecutiveCockpit(f.db, "*", { period: "year" })
    expect(cockpit.kpis.revenueHt.value).toBe(180)
    expect(cockpit.kpis.grossMargin.value).toBe(40) // not 120
    expect(cockpit.costCoverage).toEqual({ costedLines: 1, missingCostLines: 2, uncostedRevenueHt: 80 })
    // taux de marque = marge / CA HT ; taux de marge = marge / coût — on the costed lines.
    expect(cockpit.kpis.markupRate.label).toBe("Taux de marque")
    expect(cockpit.kpis.markupRate.value).toBe(40)
    expect(cockpit.kpis.marginRate.label).toBe("Taux de marge")
    expect(cockpit.kpis.marginRate.value).toBe(66.7)
    expect(cockpit.monthlyTrend.find((m) => m.month === "2026-03")).toMatchObject({ revenue: 180, margin: 40 })
    expect(cockpit.agenciesPerformance.find((a) => a.agency === "Tunis")).toMatchObject({ revenue: 180, margin: 40, markupRate: 40 })

    const profitability = computeProfitability(f.db, "*", { period: "year" })
    expect(profitability.kpis.grossMargin).toBe(40)
    expect(profitability.kpis.markupRate).toBe(40)
    expect(profitability.kpis.marginRate).toBe(66.7)
    expect(profitability.costCoverage.missingCostLines).toBe(2)
    // A line without cost is not a loss-making line either.
    expect(profitability.kpis.negativeMarginCount).toBe(0)
  })
})

describe("BI-05 — supplier invoices are not payables", () => {
  it("returns the cumulative invoiced amount under its own name and null payables", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.supplier("SUP1")
    f.supplierInvoice("SUP1", "2025-02-01", [["P1", 100, 1]], { totalTtc: 119 })
    f.supplierInvoice("SUP1", "2026-02-01", [["P1", 200, 1]], { totalTtc: 238 })
    f.supplierInvoice("SUP1", "2026-03-01", [["P1", 500, 1]], { totalTtc: 595, status: "cancelled" })

    const cockpit = computeExecutiveCockpit(f.db, "*", { period: "year" })
    expect(cockpit.kpis.supplierInvoicedTtc.value).toBe(357)
    expect(cockpit.kpis.supplierInvoicedTtc.label).toBe("Achats facturés cumulés (TTC)")
    expect(cockpit.kpis.supplierPayables.value).toBeNull()
    expect(cockpit.kpis.supplierPayables.subtitle).toContain("règlements fournisseurs absents du modèle")

    const finance = computeFinance(f.db, "*", { period: "year" })
    expect(finance.kpis.supplierInvoicedTtc).toBe(357)
    expect(finance.kpis.totalSupplierPayables).toBeNull()
    expect(finance.supplierPayablesScheduleReason).toBe("supplier_payments_missing")
  })
})

describe("BI-06 — missing master data stays missing", () => {
  it("does not invent a city, payment terms or a reorder point", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.supplier("SUP1", null, null)
    f.supplierInvoice("SUP1", "2026-02-01", [["P1", 100, 1]])
    const purchases = computePurchases(f.db, "*", { period: "year" })
    expect(purchases.topSuppliers).toHaveLength(1)
    expect(purchases.topSuppliers[0].city).toBeNull()
    expect(purchases.topSuppliers[0].paymentTermsDays).toBeNull()

    // 8 units and no reorder point anywhere: the former default of 10 made it an alert.
    f.stock("P1", 8, null)
    const inventory = computeInventory(f.db, "*", {})
    expect(inventory.kpis.reorderAlertCount).toBe(0)
    expect(inventory.kpis.reorderPointMissingCount).toBe(1)
  })
})

describe("BI-07 — purchase orders in progress", () => {
  it("defines open once: neither invoiced nor cancelled", () => {
    expect(isOpenPurchaseOrderStatus("open")).toBe(true)
    expect(isOpenPurchaseOrderStatus("ordered")).toBe(true)
    expect(isOpenPurchaseOrderStatus("invoiced")).toBe(false)
    expect(isOpenPurchaseOrderStatus("cancelled")).toBe(false)

    const f = new Fixture("2026-06-30")
    f.supplier("SUP1")
    f.purchaseOrder("SUP1", "open", 100) // dataset generator vocabulary
    f.purchaseOrder("SUP1", "ordered", 250) // sandbox order entry vocabulary
    f.purchaseOrder("SUP1", "invoiced", 1000)
    f.purchaseOrder("SUP1", "cancelled", 5000)

    const cockpit = computeExecutiveCockpit(f.db, "*", { period: "year" })
    expect(cockpit.kpis.openOrdersCount.value).toBe(2)
    expect(cockpit.kpis.openOrdersCount.subtitle).toBe("350 DT en commande")
    const purchases = computePurchases(f.db, "*", { period: "year" })
    expect(purchases.kpis.openOrdersCount).toBe(2)
    expect(purchases.kpis.openOrdersValue).toBe(350)

    // Creating an order increments the counter.
    f.purchaseOrder("SUP1", "ordered", 50)
    expect(computeExecutiveCockpit(f.db, "*", { period: "year" }).kpis.openOrdersCount.value).toBe(3)
    expect(computePurchases(f.db, "*", { period: "year" }).kpis.openOrdersValue).toBe(400)
  })
})

describe("BI-08 — one reorder rule, stock-outs included, counted before truncation", () => {
  it("classifies a position with a single rule", () => {
    expect(reorderStatus(0, 5)).toBe("stockout")
    expect(reorderStatus(-2, null)).toBe("stockout")
    expect(reorderStatus(5, 5)).toBe("below_reorder_point")
    expect(reorderStatus(6, 5)).toBe("ok")
    expect(reorderStatus(10, null)).toBe("no_reorder_point")
  })

  it("returns the same count from the inventory screen and the alert centre", () => {
    const f = new Fixture("2026-06-30")
    const position = (id: string, quantity: number, reorderPoint: number | null) => {
      f.product(id)
      f.stock(id, quantity, reorderPoint)
    }
    position("OUT1", 0, 5) // stock-out
    position("OUT2", -2, null) // stock-out without reorder point
    position("LOW1", 3, 5)
    position("LOW2", 5, 5) // exactly at the reorder point
    position("OK1", 6, 5)
    position("NORP", 10, null)
    for (let i = 0; i < 25; i++) position(`BULK${String(i).padStart(2, "0")}`, 4, 5)

    const inventory = computeInventory(f.db, "*", {})
    expect(inventory.kpis.reorderAlertCount).toBe(29)
    expect(inventory.kpis.stockoutCount).toBe(2)
    expect(inventory.kpis.reorderPointMissingCount).toBe(1)
    expect(inventory.reorderRecommendations).toHaveLength(20)
    expect(inventory.reorderRecommendationsLimit).toBe(20)
    // Stock-outs, the most urgent cases, come first.
    expect(inventory.reorderRecommendations.slice(0, 2).map((r) => r.stockoutRisk)).toEqual(["stockout", "stockout"])
    expect(inventory.reorderRecommendations.slice(0, 2).map((r) => r.productId).sort()).toEqual(["OUT1", "OUT2"])
    expect(inventory.reorderRecommendations.find((r) => r.productId === "OUT2")!.suggestedReorderQuantity).toBeNull()
    expect(inventory.reorderRecommendations.find((r) => r.productId === "OUT1")!.suggestedReorderQuantity).toBe(10)

    const alerts = computeAlerts(f.db, "*", true)
    expect(alerts.reorderAlertCount).toBe(29)
    const stockAlerts = alerts.alerts.filter((a) => a.id.startsWith("alert_stock_"))
    expect(stockAlerts).toHaveLength(10)
    expect(stockAlerts.filter((a) => a.title === "Rupture de stock")).toHaveLength(2)

    // Agency scope applies to the shared rule.
    expect(computeInventory(f.db, ["Sfax"], {}).kpis.reorderAlertCount).toBe(0)
  })
})

describe("BI-09 — negative-margin KPIs are aggregated before the list is cut", () => {
  it("counts 30 loss-making lines as 30", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    for (let i = 0; i < 30; i++) f.sale("2026-03-10", [["P1", 10, 11]])
    const res = computeProfitability(f.db, "*", { period: "year" })
    expect(res.kpis.negativeMarginCount).toBe(30)
    expect(res.kpis.negativeMarginLoss).toBe(30)
    expect(res.negativeMarginSales).toHaveLength(25)
    expect(res.negativeMarginListLimit).toBe(25)
  })
})

describe("BI-12 / BI-03 — aged balance and due-date schedule of the open receivables", () => {
  const seed = () => {
    const f = new Fixture("2026-06-30")
    const first = f.receivable(100, "2026-07-10") // due in 10 days
    f.receivable(50, "2026-06-30") // due today: not overdue
    f.receivable(10, "2026-06-29") // 1 day late
    f.receivable(20, "2026-05-31") // 30 days late
    f.receivable(30, "2026-05-30") // 31 days late
    f.receivable(40, "2026-04-01") // 90 days late
    f.receivable(60, "2026-03-31") // 91 days late
    f.receivable(70, "2026-03-02") // 120 days late
    f.receivable(80, "2026-03-01") // 121 days late
    f.receivable(5, null) // no due date
    f.receivable(7, "2026-07-20") // due in 20 days
    f.receivable(8, "2026-08-15") // due in 46 days
    f.receivable(9, "2026-10-01") // due in 93 days
    return { f, first }
  }

  it("splits not due / 1-30 / 31-60 / 61-90 / 91-120 / >120 / no due date", () => {
    const { f } = seed()
    const finance = computeFinance(f.db, "*", { period: "year" })
    expect(finance.agingBuckets.map((b) => [b.bucket, b.amount, b.invoicesCount])).toEqual([
      ["not_due", 174, 5],
      ["1-30", 30, 2],
      ["31-60", 30, 1],
      ["61-90", 40, 1],
      ["91-120", 130, 2],
      ["120+", 80, 1],
      ["no_due_date", 5, 1],
    ])
    expect(finance.kpis.totalReceivables).toBe(489)
    expect(finance.kpis.overdueReceivables).toBe(310)
    // Sum of the overdue buckets = overdue ; sum of all buckets = outstanding.
    expect(finance.agingBuckets.filter((b) => b.overdue).reduce((s, b) => s + b.amount, 0)).toBe(310)
    expect(finance.agingBuckets.reduce((s, b) => s + b.amount, 0)).toBe(489)
    // Same overdue amount on the cockpit.
    expect(computeExecutiveCockpit(f.db, "*", { period: "year" }).kpis.receivablesOverdue.value).toBe(310)
    // Mean days late of the 7 overdue receivables: (1 + 30 + 31 + 90 + 91 + 120 + 121) / 7 = 69.1.
    expect(finance.kpis.averagePaymentDelayDays).toBe(69)
    // 489 outstanding against 489 TTC invoiced over the last 90 days.
    expect(finance.kpis.dsoDays).toBe(90)
  })

  it("schedules by real due date, overdue apart, and reconciles with the outstanding amount", () => {
    const { f, first } = seed()
    const schedule = computeFinance(f.db, "*", { period: "year" }).receivablesDueSchedule!
    expect(schedule.overdue).toEqual({ amount: 310, invoicesCount: 7 })
    expect(schedule.buckets.map((b) => [b.bucket, b.amount])).toEqual([
      ["due_0_15", 150],
      ["due_16_30", 7],
      ["due_31_60", 8],
      ["due_over_60", 9],
      ["no_due_date", 5],
    ])
    expect(schedule.overdue.amount + schedule.buckets.reduce((s, b) => s + b.amount, 0)).toBe(schedule.outstanding)
    expect(schedule.outstanding).toBe(489)

    // Moving one due date moves the amount from one bucket to another.
    f.db.run("UPDATE receivables SET due_date = '2026-07-25' WHERE sales_invoice_id = ?", first)
    const moved = computeFinance(f.db, "*", { period: "year" }).receivablesDueSchedule!
    expect(moved.buckets.map((b) => [b.bucket, b.amount]).slice(0, 2)).toEqual([
      ["due_0_15", 50],
      ["due_16_30", 107],
    ])
    expect(moved.outstanding).toBe(489)
  })

  it("returns null with a reason when no open receivable carries a due date", () => {
    const f = new Fixture("2026-06-30")
    f.receivable(100, null)
    const finance = computeFinance(f.db, "*", { period: "year" })
    expect(finance.receivablesDueSchedule).toBeNull()
    expect(finance.receivablesDueScheduleReason).toBe("due_dates_missing")
    expect(finance.agingBuckets.find((b) => b.bucket === "no_due_date")!.amount).toBe(100)
    expect(finance.agingBuckets.find((b) => b.bucket === "120+")!.amount).toBe(0)
  })
})

describe("BI-16 — invoices and credit notes are counted separately", () => {
  it("computes the average basket on invoices only", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.sale("2026-03-05", [["P1", 100, 50]])
    f.sale("2026-03-10", [["P1", 200, 100]])
    f.sale("2026-03-15", [["P1", 300, 150]])
    f.sale("2026-03-20", [["P1", 60, 30]], { docType: "credit_note" })
    const sales = computeSalesIntelligence(f.db, "*", { period: "year" })
    expect(sales.kpis.totalInvoices).toBe(3)
    expect(sales.kpis.totalCreditNotes).toBe(1)
    expect(sales.kpis.invoicedHt).toBe(600)
    expect(sales.kpis.creditNotesHt).toBe(60)
    expect(sales.kpis.totalSalesHt).toBe(540)
    expect(sales.kpis.averageOrderValue).toBe(200) // not 540 / 4 = 135
    expect(sales.monthlyTrend).toEqual([
      { month: "2026-03", revenue: 540, ordersCount: 3, creditNotesCount: 1, averageBasket: 200 },
    ])
    expect(sales.topCustomers[0].invoicesCount).toBe(3)
    expect(computeExecutiveCockpit(f.db, "*", { period: "year" }).kpis.revenueHt.subtitle).toBe(
      "3 facture(s) · 1 avoir(s) déduit(s)",
    )
  })
})

describe("BI-02 — XYZ classes come from the coefficient of variation of monthly demand", () => {
  it("computes the coefficient and applies the documented thresholds", () => {
    expect(coefficientOfVariation([10, 10, 10])).toBe(0)
    expect(coefficientOfVariation([4, 16])).toBeCloseTo(0.6, 10)
    expect(coefficientOfVariation([0, 0, 0])).toBeNull()
    expect(xyzClassOf(0.5)).toBe("X")
    expect(xyzClassOf(0.51)).toBe("Y")
    expect(xyzClassOf(1)).toBe("Y")
    expect(xyzClassOf(1.01)).toBe("Z")
  })

  const counts = (f: Fixture) => computeInventory(f.db, "*", {}).xyzDemandAnalysis!.map((x) => x.itemsCount)
  const twelve = (pattern: (i: number) => number) => Array.from({ length: 12 }, (_, i) => pattern(i))

  it("gives different distributions to two datasets of different variability", () => {
    // asOf is the last day of June: July 2025 -> June 2026 are 12 complete months.
    const varied = new Fixture("2026-06-30")
    for (const id of ["PX", "PY", "PZ", "PN"]) {
      varied.product(id)
      varied.stock(id, 50, 5)
    }
    varied.monthlySales("PX", "2025-07", twelve(() => 10)) // CV 0
    varied.monthlySales("PY", "2025-07", twelve((i) => (i % 2 === 0 ? 4 : 16))) // CV 0.6
    varied.monthlySales("PZ", "2025-07", twelve((i) => (i === 3 ? 120 : 0))) // CV 3.3
    const inventory = computeInventory(varied.db, "*", {})
    expect(inventory.xyzDemandAnalysis!.map((x) => [x.variability, x.itemsCount])).toEqual([
      ["X", 1],
      ["Y", 1],
      ["Z", 1],
    ])
    expect(inventory.xyzMethod).toEqual({
      windowMonths: 12,
      from: "2025-07",
      to: "2026-06",
      xMaxCv: 0.5,
      yMaxCv: 1,
      classifiedCount: 3,
      noDemandCount: 1, // PN is in stock and never sold: not classified
    })

    const regular = new Fixture("2026-06-30")
    for (const id of ["PX", "PY", "PZ"]) {
      regular.product(id)
      regular.stock(id, 50, 5)
      regular.monthlySales(id, "2025-07", twelve(() => 10))
    }
    expect(counts(regular)).toEqual([3, 0, 0])
    expect(counts(varied)).not.toEqual(counts(regular))
  })

  it("excludes the partial current month and refuses to classify on a short history", () => {
    // Cut-off mid-June: June is partial, the window ends in May.
    const f = new Fixture("2026-06-20")
    f.product("PX")
    f.stock("PX", 50, 5)
    f.monthlySales("PX", "2025-12", [10, 10, 10, 10, 10, 10, 500]) // Dec -> May regular, June partial
    const inventory = computeInventory(f.db, "*", {})
    expect(inventory.xyzMethod).toMatchObject({ windowMonths: 6, from: "2025-12", to: "2026-05" })
    expect(inventory.xyzDemandAnalysis!.map((x) => x.itemsCount)).toEqual([1, 0, 0])

    const short = new Fixture("2026-06-20")
    short.product("PX")
    short.stock("PX", 50, 5)
    short.monthlySales("PX", "2026-01", [10, 10, 10, 10, 10]) // 5 complete months only
    const res = computeInventory(short.db, "*", {})
    expect(res.xyzDemandAnalysis).toBeNull()
    expect(res.xyzMethod).toBeNull()
    expect(res.xyzDemandAnalysisReason).toBe("insufficient_history")
  })
})

describe("BI-04 — naive projection with an out-of-sample error", () => {
  it("projects the mean of the last complete months", () => {
    expect(naiveProjection([100, 200, 300, 400])).toBe(300)
    expect(naiveProjection([100, 200])).toBeNull()
    // Training [100, 100, 100] projects 100 ; the 3 withheld months are 200.
    expect(holdoutError([100, 100, 100, 200, 200, 200])).toEqual({ mape: 50, rmse: 100 })
    expect(holdoutError([100, 100, 200, 200, 200])).toBeNull()
  })

  it("excludes the partial month, measures the error on a hold-out and labels the method", () => {
    const f = new Fixture("2026-06-20")
    f.product("P1")
    const months: [string, number][] = [
      ["2025-12", 100],
      ["2026-01", 100],
      ["2026-02", 100],
      ["2026-03", 200],
      ["2026-04", 200],
      ["2026-05", 200],
      ["2026-06", 50], // partial: 20 days
    ]
    for (const [month, ht] of months) f.sale(`${month}-10`, [["P1", ht, ht / 2]])
    const res = computeForecasting(f.db, "*", {})
    expect(res.projection).toEqual({
      method: "naive_mean_last_complete_months",
      methodLabel: "Projection naïve — moyenne des 3 derniers mois complets (non validée)",
      windowMonths: 3,
      completeMonthsCount: 6,
      partialMonthExcluded: "2026-06",
      monthlyValue: 200, // mean of March, April, May — June's 50 is ignored
      reason: null,
    })
    expect(res.accuracyMetrics).toMatchObject({
      sample: "out_of_sample_holdout",
      holdoutMonths: 3,
      mape: 50,
      rmse: 100,
      backtestWindow: "2026-03 au 2026-05",
      reason: null,
    })
    expect(res.forecastHorizonMonths).toBe(3)
    expect(res.salesForecast.filter((p) => p.forecastValue !== null)).toEqual([
      { month: "2026-07", historicalActual: null, isPartialMonth: false, forecastValue: 200 },
      { month: "2026-08", historicalActual: null, isPartialMonth: false, forecastValue: 200 },
      { month: "2026-09", historicalActual: null, isPartialMonth: false, forecastValue: 200 },
    ])
    expect(res.salesForecast.find((p) => p.month === "2026-06")).toEqual({
      month: "2026-06",
      historicalActual: 50,
      isPartialMonth: true,
      forecastValue: null,
    })
    // What-if on the real last 12 months: 950 HT, 475 cost.
    expect(res.simulations.baseline).toMatchObject({ revenue: 950, cost: 475, grossMargin: 475 })
    expect(res.simulations.priceSensitivity.find((s) => s.priceAdjustmentPct === 10)).toEqual({
      priceAdjustmentPct: 10,
      simulatedRevenue: 1045,
      simulatedGrossMargin: 570,
      deltaMarginDt: 95,
    })
  })

  it("gives a projection but no error when the history cannot spare a hold-out", () => {
    const f = new Fixture("2026-06-20")
    f.product("P1")
    for (const month of ["2026-02", "2026-03", "2026-04", "2026-05"]) f.sale(`${month}-10`, [["P1", 300, 100]])
    const res = computeForecasting(f.db, "*", {})
    expect(res.projection.monthlyValue).toBe(300)
    expect(res.accuracyMetrics.mape).toBeNull()
    expect(res.accuracyMetrics.reason).toBe("insufficient_history_for_holdout")
  })

  it("holds no sine seasonality, no numeric fallback and no unfounded label", () => {
    const source = fs.readFileSync(path.resolve("server/bi/forecasting.ts"), "utf8")
    expect(source).not.toContain("Math.sin")
    expect(source).not.toMatch(/\b(4\.8|500000|350000|5000)\b/)
    expect(source).not.toMatch(/\|\|\s*\d/) // no "|| <number>" fallback
    expect(source).not.toMatch(/\?\?\s*\d/) // no "?? <number>" fallback
    const view = fs.readFileSync(path.resolve("src/features/bi-360/ForecastingView.tsx"), "utf8")
    for (const label of ["multivariée", "Excellente robustesse", "Intervalle de confiance"]) {
      expect(view).not.toContain(label)
    }
    expect(view).toContain("Projection naïve — non validée")
  })
})

describe("BI-11 — filters apply to the trend and the category margins like to the cards", () => {
  it("makes the monthly trend add up to the revenue card under a customer filter", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.sale("2026-03-10", [["P1", 100, 60]], { customer: "CU1" })
    f.sale("2026-04-12", [["P1", 900, 500]], { customer: "CU2", agency: "A2" })
    const filters = { period: "year" as const, customerId: "CU1" }
    const cockpit = computeExecutiveCockpit(f.db, "*", filters)
    expect(cockpit.kpis.revenueHt.value).toBe(100)
    expect(cockpit.monthlyTrend.reduce((sum, m) => sum + m.revenue, 0)).toBe(100)
    expect(cockpit.monthlyTrend.map((m) => m.month)).toEqual(["2026-03"])
    const profitability = computeProfitability(f.db, "*", filters)
    expect(profitability.marginByCategory.map((c) => [c.revenue, c.margin])).toEqual([[100, 40]])
    expect(profitability.kpis.grossMargin).toBe(40)
    // Without filter both customers are back.
    expect(computeExecutiveCockpit(f.db, "*", { period: "year" }).monthlyTrend.reduce((s, m) => s + m.revenue, 0)).toBe(1000)
  })
})

describe("BI-15 — supplier price alerts follow the chronology and the agency scope", () => {
  it("raises no alert when the purchase cost decreases", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.supplier("SUP1")
    f.supplierInvoice("SUP1", "2026-01-10", [["P1", 10, 5]])
    f.supplierInvoice("SUP1", "2026-03-10", [["P1", 8, 5]])
    expect(computePurchases(f.db, "*", { period: "year" }).priceEvolutionAlerts).toEqual([])
    const diagnostic = computeDiagnostics(f.db, "*", { period: "year" }).diagnostics.find(
      (d) => d.id === "diag_supplier_inflation",
    )!
    expect(diagnostic.contributors).toEqual([])
    expect(diagnostic.finalValue).toBe(0)
  })

  it("reports first and last price by date, without reading another agency", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.supplier("SUP1")
    f.supplierInvoice("SUP1", "2026-01-10", [["P1", 10, 5]])
    f.supplierInvoice("SUP1", "2026-03-10", [["P1", 12, 5]])
    // Sfax bought the same article cheaper, earlier: out of the Tunis scope.
    f.supplierInvoice("SUP1", "2026-01-05", [["P1", 6, 5]], { agency: "A2" })

    const tunis = computePurchases(f.db, ["Tunis"], { period: "year" }).priceEvolutionAlerts
    expect(tunis).toHaveLength(1)
    expect(tunis[0]).toMatchObject({ initialUnitCost: 10, latestUnitCost: 12, inflationPct: 20, impactDt: 10 })
    const diagnostic = computeDiagnostics(f.db, ["Tunis"], { period: "year" }).diagnostics.find(
      (d) => d.id === "diag_supplier_inflation",
    )!
    expect(diagnostic.contributors).toHaveLength(1)
    expect(diagnostic.contributors[0].contribution).toBe(10)
    expect(diagnostic.contributors[0].explanation).toContain("10 DT (2026-01-10) à 12 DT (2026-03-10)")
  })
})

describe("BI-24 — CSV export", () => {
  /** Minimal RFC 4180 reader, semicolon-delimited. */
  const parseCsv = (csv: string) => {
    const rows: string[][] = []
    let row: string[] = []
    let cell = ""
    let quoted = false
    for (let i = 0; i < csv.length; i++) {
      const ch = csv[i]
      if (quoted) {
        if (ch === '"' && csv[i + 1] === '"') {
          cell += '"'
          i++
        } else if (ch === '"') quoted = false
        else cell += ch
      } else if (ch === '"') quoted = true
      else if (ch === ";") {
        row.push(cell)
        cell = ""
      } else if (ch === "\r" && csv[i + 1] === "\n") {
        row.push(cell)
        rows.push(row)
        row = []
        cell = ""
        i++
      } else cell += ch
    }
    row.push(cell)
    rows.push(row)
    return rows
  }

  it("quotes, escapes and neutralises formula cells", () => {
    expect(csvCell('=1+1"x')).toBe('"\'=1+1""x"')
    expect(csvCell("+33 71 000 000")).toBe('"\'+33 71 000 000"')
    expect(csvCell("-5")).toBe('"\'-5"')
    expect(csvCell("@SUM(A1)")).toBe('"\'@SUM(A1)"')
    expect(csvCell("  =HYPERLINK(1)")).toBe('"\'  =HYPERLINK(1)"')
    expect(csvCell("a;b\r\nc")).toBe('"a;b\r\nc"')
    expect(csvCell(-5.25)).toBe('"-5.25"') // a number stays a number
    expect(csvCell(null)).toBe('""')
    expect(csvCell(undefined)).toBe('""')
    expect(csvCell(Number.NaN)).toBe('""')
  })

  it("keeps a hostile customer name inside a single, prefixed field", () => {
    const f = new Fixture("2026-06-30")
    f.product("P1")
    f.db.run(`UPDATE customers SET name = '=1+1"x;y' WHERE id = 'CU1'`)
    f.sale("2026-03-10", [["P1", 100, 60]])
    const csv = generateExportReport(f.db, "*", { period: "year" }, { format: "csv" }) as string
    expect(csv).not.toContain("undefined")
    expect(csv).not.toContain("null")
    const rows = parseCsv(csv)
    const header = rows.findIndex((r) => r[0] === "Client")
    expect(rows[header]).toHaveLength(7)
    expect(rows[header + 1]).toHaveLength(7)
    expect(rows[header + 1][0]).toBe(`'=1+1"x;y`)
    // No row starts a field with a formula character.
    for (const r of rows) for (const c of r) expect(/^\s*[=+@]/.test(c)).toBe(false)
    // Unavailable KPIs are exported empty with their reason, not as 0.
    const target = rows.find((r) => r[0] === "Objectif commercial")!
    expect(target[1]).toBe("")
    expect(target[5]).toBe("aucun objectif chargé")
    const revenue = rows.find((r) => r[0] === "Chiffre d’affaires HT")!
    expect(revenue[1]).toBe("100")
  })
})

describe("BI-28 / BI-04 / BI-01 — no hard-coded reassurance in the legacy views", () => {
  it("contains none of the removed badges and labels", () => {
    const dir = path.resolve("src/features/bi-360")
    const sources = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
      .join("\n")
    for (const label of [
      "Certifié",
      "100% vérifiée",
      "Maîtrisé",
      "Toutes agences",
      "Budget fixé",
      "multivariée",
      "Excellente robustesse",
      "Intervalle de confiance",
      "Taux de marge (Achat)",
      "Taux de marque (Commercial)",
    ]) {
      expect(sources, label).not.toContain(label)
    }
  })
})
