// BI 360 validation: real API responses vs the independent Python Decimal oracle
// (tools/qa/bi_oracle.py) over the 10,000-document synthetic dataset.
// Every numeric discrepancy is logged to bi_validation_<QA_PHASE>.json in the evidence
// directory of the run (tests/qa/support/evidence.ts).
//
// Second block (audit TST-08): the governed contract GET /api/v1/analytics/overview against the
// same oracle for credit notes, average basket, aged balances, DSO, settlement delay, stock-outs
// and dormant stock, on a Dataset shaped like the one server/erp-bi.ts loads.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import request from "supertest"
import { AUDIENCE, ISSUER, bearer, makeApp, startIssuer } from "./support/harness.js"
import { QA_PHASE as PHASE, evidenceFile } from "./support/evidence.js"
import { synthetic, toMillimes } from "./support/synthetic.js"
import type { Dataset } from "../../server/services.js"

vi.mock("../../server/data.js", async () => (await import("./support/synthetic.js")).mockDataModule())

const expected = JSON.parse(fs.readFileSync("reports/evidence/bi_expected.json", "utf8"))
type Disc = { scenario: string; metric: string; expected: unknown; actual: unknown; delta?: number }
const discrepancies: Disc[] = []
const comparisons: { scenario: string; metric: string; ok: boolean }[] = []
const MONEY = ["revenue", "cost", "grossMargin", "receivables", "overdue", "inventoryValue"] as const

function compare(scenario: string, exp: Record<string, unknown>, body: Record<string, unknown>) {
  for (const metric of MONEY) {
    const e = toMillimes(exp[metric] as string)
    const a = body[metric] === undefined ? undefined : toMillimes(body[metric] as number)
    const ok = a === e
    comparisons.push({ scenario, metric, ok })
    if (!ok) discrepancies.push({ scenario, metric, expected: exp[metric], actual: body[metric] ?? "NOT EXPOSED", delta: a == null || e == null ? undefined : (a - e) / 1000 })
  }
  const ep = exp.grossMarginPercent === null ? null : Number(exp.grossMarginPercent)
  const ap = body.grossMarginPercent as number | null | undefined
  const pctOk = ep === null ? ap === null : typeof ap === "number" && Math.abs(ap - ep) < 1e-3
  comparisons.push({ scenario, metric: "grossMarginPercent", ok: pctOk })
  if (!pctOk) discrepancies.push({ scenario, metric: "grossMarginPercent", expected: ep, actual: ap })
  const rcOk = body.recordCount === exp.recordCount
  comparisons.push({ scenario, metric: "recordCount", ok: rcOk })
  if (!rcOk) discrepancies.push({ scenario, metric: "recordCount (documents)", expected: exp.recordCount, actual: body.recordCount })
  return { ok: discrepancies.filter((d) => d.scenario === scenario).length === 0 }
}

/**
 * The canonical dataset as the governed contract receives it from the ERP loader: open balances
 * only, customer payments, the stock-movement ledger and the TTC totals of posted documents.
 */
function governedDataset(): Dataset {
  const dir = path.resolve(process.env.QA_DATASET_DIR ?? "datasets/synthetic/v1")
  const table = (name: string): Record<string, string | number | null>[] =>
    JSON.parse(fs.readFileSync(path.join(dir, "json", `${name}.json`), "utf8"))
  const base = synthetic()
  const agencies = new Map(table("agencies").map((a) => [a.id, String(a.name)]))
  const products = new Map(table("products").map((p) => [p.id, p]))
  const docs = new Map(table("sales_invoices").map((d) => [d.id, d]))
  return {
    sales: base.sales,
    receivables: base.receivables.filter((r) => r.outstanding > 0),
    inventory: table("inventory").map((i) => ({
      reference: String(products.get(i.product_id)!.sku), product: String(products.get(i.product_id)!.name),
      agency: agencies.get(i.agency_id)!, quantity: Number(i.current_quantity), reorderPoint: Number(i.reorder_point),
      unitCost: Number(i.unit_cost), openingDate: String(i.opening_date), openingQuantity: Number(i.opening_quantity),
    })),
    collections: table("payments")
      .filter((p) => docs.get(p.sales_invoice_id)!.status === "posted" && docs.get(p.sales_invoice_id)!.doc_type === "invoice")
      .map((p) => ({
        id: String(p.id), invoiceId: String(p.sales_invoice_id), agency: agencies.get(docs.get(p.sales_invoice_id)!.agency_id)!,
        customerId: String(p.customer_id), date: String(p.payment_date), amountTnd: Number(p.amount),
      })),
    stockMovements: table("stock_movements").map((m) => ({
      id: String(m.id), date: String(m.date), agency: agencies.get(m.agency_id)!, productId: String(m.product_id),
      sku: String(products.get(m.product_id)!.sku), type: m.type as NonNullable<Dataset["stockMovements"]>[number]["type"],
      quantity: Number(m.quantity), reference: String(m.reference ?? ""),
    })),
    salesDocuments: [...docs.values()].filter((d) => d.status === "posted").map((d) => ({
      invoiceId: String(d.id), agency: agencies.get(d.agency_id)!, date: String(d.invoice_date),
      kind: d.doc_type === "credit_note" ? "credit_note" as const : "invoice" as const, totalTtcTnd: Number(d.total_ttc),
    })),
    metadata: base.datasetMetadata,
  }
}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
/** Compares the governed contract of one scenario with expected.governed; returns the failed metrics. */
function compareGoverned(scenario: string, exp: Json, body: Json) {
  const failed: string[] = []
  const check = (metric: string, expected: unknown, actual: unknown, ok: boolean) => {
    comparisons.push({ scenario, metric: `governed.${metric}`, ok })
    if (!ok) { failed.push(metric); discrepancies.push({ scenario, metric: `governed.${metric}`, expected, actual: actual ?? "NOT EXPOSED" }) }
  }
  const same = (metric: string, expected: unknown, actual: unknown) => check(metric, expected, actual, actual === expected)
  const money = (metric: string, expected: string | null, actual: unknown) =>
    check(metric, expected, actual, expected === null ? actual === null : typeof actual === "number" && toMillimes(actual) === toMillimes(expected))
  /** The API rounds a ratio to `digits` decimals; the oracle keeps 6: half a unit of the last digit is allowed. */
  const rounded = (metric: string, expected: string | null, actual: unknown, digits: number) =>
    check(metric, expected, actual, expected === null ? actual === null
      : typeof actual === "number" && Math.abs(actual - Number(expected)) <= 0.5 / 10 ** digits + 1e-9)
  const bi = body.bi.data, kpis = body.insights.kpis, modules = body.insights.modules

  same("invoiceCount", exp.invoiceCount, bi.invoiceCount)
  same("creditNoteCount", exp.creditNoteCount, bi.creditNoteCount)
  same("kpis.invoiceCount", exp.invoiceCount, kpis.invoiceCount.value)
  same("kpis.creditNoteCount", exp.creditNoteCount, kpis.creditNoteCount.value)
  money("invoicedRevenue", exp.invoicedRevenue, bi.invoicedRevenue)
  money("creditNoteAmount", exp.creditNoteAmount, bi.creditNoteAmount)
  money("averageBasket", exp.averageBasket, bi.averageBasket)
  money("kpis.averageBasket", exp.averageBasket, kpis.averageBasket.value)

  const aged = (name: string, expected: Json | null, module: Json, observed: string) => {
    same(`${name}.status`, expected ? observed : "not_available", module.status)
    if (!expected || module.status !== observed) return
    money(`${name}.outstanding`, expected.outstanding, module.outstanding)
    money(`${name}.overdue`, expected.overdue, module.overdue)
    same(`${name}.documents`, expected.documents, module.documents)
    for (const bucket of module.buckets as Json[]) {
      money(`${name}.${bucket.key}.amount`, expected.buckets[bucket.key].amount, bucket.amount)
      same(`${name}.${bucket.key}.documents`, expected.buckets[bucket.key].documents, bucket.documents)
    }
    same(`${name}.bucketCount`, Object.keys(expected.buckets).length, module.buckets.length)
  }
  aged("cohort", exp.cohort, modules.receivables, "observed")
  money("receivablesBornInPeriod.amount", exp.cohort?.outstanding ?? null, bi.receivablesBornInPeriod.amount)
  money("receivablesBornInPeriod.overdue", exp.cohort?.overdue ?? null, bi.receivablesBornInPeriod.overdue)
  aged("portfolio", exp.portfolio, modules.debtPortfolio, "observed_current_snapshot")
  money("receivablesPortfolioAsOf.amount", exp.portfolio?.outstanding ?? null, bi.receivablesPortfolioAsOf.amount)
  money("receivablesPortfolioAsOf.overdue", exp.portfolio?.overdue ?? null, bi.receivablesPortfolioAsOf.overdue)
  if (exp.portfolio && modules.debtPortfolio.status === "observed_current_snapshot")
    rounded("portfolio.weightedOverdueDays", exp.portfolio.weightedOverdueDays, modules.debtPortfolio.weightedOverdueDays, 2)
  rounded("dsoDays", exp.dsoDays, kpis.dsoDays.value, 1)
  rounded("settlementDays", exp.settlementDays, kpis.averageSettlementDays.value, 2)

  same("stock.status", exp.stock ? "observed_current_snapshot" : "not_available", modules.stock.status)
  if (!exp.stock) same("inventoryValue (BI-19)", null, bi.inventoryValue)
  else if (modules.stock.status === "observed_current_snapshot") {
    same("stock.positions", exp.stock.positions, modules.stock.positions)
    same("stock.stockOutCount", exp.stock.stockOutCount, modules.stock.stockOutCount)
    same("kpis.stockOutCount", exp.stock.stockOutCount, kpis.stockOutCount.value)
    same("stock.dormant.status", "observed", modules.stock.dormant.status)
    for (const bucket of ["active", "dormant", "neverSold", "undated"]) {
      same(`stock.dormant.${bucket}.positions`, exp.stock.dormant[bucket].positions, modules.stock.dormant[bucket]?.positions)
      money(`stock.dormant.${bucket}.value`, exp.stock.dormant[bucket].value, modules.stock.dormant[bucket]?.value)
    }
    money("kpis.dormantStockValue", exp.stock.dormant.dormant.value, kpis.dormantStockValue.value)
    money("kpis.neverSoldStockValue", exp.stock.dormant.neverSold.value, kpis.neverSoldStockValue.value)
  }
  return failed
}

let issuer: Awaited<ReturnType<typeof startIssuer>>
let app: ReturnType<typeof makeApp>["app"]
let governedApp: ReturnType<typeof makeApp>["app"]
beforeAll(async () => {
  issuer = await startIssuer()
  const env = { OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: issuer.jwksUrl }
  app = makeApp({ env }).app
  governedApp = makeApp({ env, data: governedDataset() }).app
})
afterAll(async () => {
  await issuer.close()
  fs.writeFileSync(evidenceFile(`bi_validation_${PHASE}.json`), JSON.stringify({ phase: PHASE, executedAt: new Date().toISOString(), comparisons: comparisons.length, failedComparisons: comparisons.filter((c) => !c.ok).length, discrepancies }, null, 2))
})

describe("BI 360 vs independent oracle (synthetic dataset)", () => {
  for (const sc of expected.scenarios as { id: string; agencies?: string[]; from?: string; to?: string; expected: Record<string, unknown> }[]) {
    it(`scenario ${sc.id}`, async () => {
      let req
      if (sc.agencies && sc.agencies.length > 1) {
        const token = await issuer.sign({ sub: "qa-multi", role: "manager", agencies: sc.agencies })
        req = request(app).get("/api/v1/bi/overview").query({ agency: "all" }).set(bearer(token))
      } else {
        const q: Record<string, string> = { agency: sc.agencies?.[0] ?? "all" }
        if (sc.from) q.from = sc.from
        if (sc.to) q.to = sc.to
        req = request(app).get("/api/v1/bi/overview").query(q).set(bearer("dev-admin"))
      }
      const r = await req
      expect(r.status).toBe(200)
      expect(compare(sc.id, sc.expected, r.body).ok).toBe(true)
    })
  }
})

describe("Governed analytics contract vs independent oracle (TST-08)", () => {
  for (const sc of expected.scenarios as { id: string; agencies?: string[]; from?: string; to?: string; expected: { governed: Json } }[]) {
    it(`scenario ${sc.id}`, async () => {
      const query: Record<string, string> = { agency: sc.agencies?.length === 1 ? sc.agencies[0] : "all" }
      if (sc.from) query.from = sc.from
      if (sc.to) query.to = sc.to
      const auth = sc.agencies && sc.agencies.length > 1
        ? bearer(await issuer.sign({ sub: "qa-multi", role: "manager", agencies: sc.agencies }))
        : bearer("dev-admin")
      const r = await request(governedApp).get("/api/v1/analytics/overview").query(query).set(auth)
      expect(r.status).toBe(200)
      expect(compareGoverned(sc.id, sc.expected.governed, r.body)).toEqual([])
    })
  }
  it("the oracle covers computed values, not only N/D", () => {
    const all = (expected.scenarios as { id: string; expected: { governed: Json } }[]).find((s) => s.id === "all")!.expected.governed
    // Literals read in reports/evidence/bi_expected.json, produced by tools/qa/bi_oracle.py.
    expect(all.invoiceCount).toBe(9492)
    expect(all.creditNoteCount).toBe(300)
    expect(all.averageBasket).toBe("5625.255")
    expect(all.dsoDays).toBe("134.733569")
    expect(all.settlementDays).toBe("47.051849")
    expect(all.stock.stockOutCount).toBe(316)
    expect(all.stock.dormant.dormant.positions).toBe(3945)
    expect(all.stock.dormant.neverSold.positions).toBe(992)
  })
})

describe("BI reconciliation properties (API only)", () => {
  it("agency revenues sum to the company revenue (exact to the millime)", async () => {
    const all = (await request(app).get("/api/v1/bi/overview?agency=all").set(bearer("dev-admin"))).body
    let sum = 0
    for (const a of ["Tunis Centre", "Sfax", "Sousse", "Bizerte", "Nabeul"])
      sum += toMillimes((await request(app).get("/api/v1/bi/overview").query({ agency: a }).set(bearer("dev-admin"))).body.revenue)!
    expect(sum).toBe(toMillimes(all.revenue))
  })
  it("customer drill-down (copilot table) reconciles with the dashboard revenue", async () => {
    const all = (await request(app).get("/api/v1/bi/overview?agency=Sfax").set(bearer("dev-admin"))).body
    const t = (await request(app).post("/api/v1/copilot/query").set(bearer("dev-admin")).send({ question: "Quel client a le plus gros chiffre d'affaires ?", filters: { agency: "Sfax" } })).body
    const sum = (t.table as { revenue: number }[]).reduce((s, r) => s + toMillimes(r.revenue)!, 0)
    expect(sum).toBe(toMillimes(all.revenue))
  })
  it("an unknown agency is an explicit error, never a 200 full of zeros (BI-30)", async () => {
    const r = await request(app).get("/api/v1/bi/overview?agency=Atlantis").set(bearer("dev-admin"))
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe("AGENCY_NOT_FOUND")
    expect(r.body.revenue).toBeUndefined()
  })
})
