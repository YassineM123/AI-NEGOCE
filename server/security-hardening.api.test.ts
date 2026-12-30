// API tests of the 2026-12-30 audit corrections (docs/audit/AUDIT_COMPLET_2026-12-30.md):
// UX-02, BI-30, BI-24, SEC-02, SEC-03, SEC-04, SEC-05, SEC-07, SEC-12, SEC-13.
// Financial-rule double approval (SEC-03) is covered in tests/qa/financial.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import request from "supertest"
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { SignJWT } from "jose"
import { createApp } from "./app.js"
import { DEV_ORGANIZATIONS, hostnameOfHostHeader, isLoopbackHost } from "./auth.js"
import { loadConfig } from "./config.js"
import { MemoryStore } from "./store.js"
import { DisabledOcrProvider } from "./ocr.js"
import { TestErpAdapter } from "./erp.js"
import { ErpDatabase } from "./erp-db.js"
import { AUDIENCE, ISSUER, PDF, StubOcr, TEST_DEV_KEY, bearer, makeApp, startIssuer } from "../tests/qa/support/harness.js"

const csvDir = path.resolve(process.env.QA_DATASET_DIR ?? "datasets/synthetic/v1", "csv")
const hasDataset = fs.existsSync(csvDir)
const tmpDb = (label: string) => path.join(os.tmpdir(), `ai-negoce-${label}-${crypto.randomUUID()}.db`)
const seed = (file: string, ...flags: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", "scripts/db-seed.ts", ...flags, csvDir, file], { stdio: "ignore" })
const removeDb = (file: string) => {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true })
}
/** App on a given ERP sandbox file, with the development organizations known to the store. */
const appOn = (erpDb: ErpDatabase | null, env: Record<string, string> = {}) => {
  const store = new MemoryStore()
  for (const o of DEV_ORGANIZATIONS) store.organizations.set(o.id, { ...o })
  const config = loadConfig({ NODE_ENV: "test", AUTH_MODE: "local-dev", AUTH_DEV_SIGNING_KEY: TEST_DEV_KEY, FRONTEND_ORIGIN: "http://localhost:8443", ...env })
  return { app: createApp({ config, store, ocr: new DisabledOcrProvider(), erp: new TestErpAdapter(), erpDb }), store }
}

const ROLES = {
  admin: bearer("dev-admin"),
  manager: bearer("dev-manager-sfax"),
  accountant: bearer("dev-accountant"),
  commercial: bearer("dev-commercial-tunis"),
}
type Role = keyof typeof ROLES
const raw = (token: string) => ({ Authorization: `Bearer ${token}` })
const upload = (app: ReturnType<typeof createApp>, who: Record<string, string>, agency = "Tunis Centre") =>
  request(app).post("/api/v1/documents").set(who).field("agency", agency)
    .attach("file", Buffer.concat([PDF, Buffer.from(crypto.randomUUID())]), { filename: "f.pdf", contentType: "application/pdf" })

describe.skipIf(!hasDataset)("BI 360 on the seeded sandbox", () => {
  const dbFile = tmpDb("hardening")
  let erpDb: ErpDatabase
  let app: ReturnType<typeof createApp>
  let store: MemoryStore
  const get = (role: Role, url: string) => request(app).get(`/api/v1${url}`).set(ROLES[role])

  beforeAll(() => {
    seed(dbFile)
    erpDb = new ErpDatabase(dbFile)
    ;({ app, store } = appOn(erpDb, { RATE_LIMIT_PER_MINUTE: "100000" }))
  }, 120_000)
  afterAll(() => {
    erpDb?.close()
    removeDb(dbFile)
  })

  // SEC-02: one permission per business domain. Rows = routes, columns = roles.
  const matrix: { route: string; admin: number; manager: number; accountant: number; commercial: number }[] = [
    { route: "/bi/360", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/cockpit", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/sales", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/inventory", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/profitability", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/purchases", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/finance", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/diagnostics", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/forecasting", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/alerts", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/export?module=sales&format=json", admin: 200, manager: 200, accountant: 200, commercial: 200 },
    { route: "/bi/360/export?module=finance&format=json", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/export?module=profitability&format=json", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/export?module=purchases&format=json", admin: 200, manager: 200, accountant: 200, commercial: 403 },
    { route: "/bi/360/export?module=all&format=json", admin: 200, manager: 200, accountant: 200, commercial: 403 },
  ]
  for (const row of matrix)
    for (const role of Object.keys(ROLES) as Role[])
      it(`SEC-02 ${role} -> ${row.route} = ${row[role]}`, async () => {
        const res = await get(role, row.route)
        expect(res.status).toBe(row[role])
        if (row[role] === 403) expect(res.body.error.code).toBe("FORBIDDEN")
      }, 60_000)

  it("SEC-02 an unauthenticated caller and another tenant are still refused before any permission", async () => {
    expect((await request(app).get("/api/v1/bi/360/sales")).status).toBe(401)
    const other = await request(app).get("/api/v1/bi/360/sales").set(bearer("dev-admin-org-b"))
    expect(other.status).toBe(403)
    expect(other.body.error.code).toBe("ERP_SOURCE_UNAVAILABLE")
  })
  it("SEC-02 a refused export names the modules and writes no export audit", async () => {
    const before = store.audits.filter((a) => a.action === "bi.export.generated").length
    const res = await get("commercial", "/bi/360/export?module=all")
    expect(res.status).toBe(403)
    expect(res.body.error.details.modules.sort()).toEqual(["finance", "profitability", "purchases"])
    expect(store.audits.filter((a) => a.action === "bi.export.generated")).toHaveLength(before)
  })
  it("SEC-02 alerts list only the domains the role may read", async () => {
    const commercial = (await get("commercial", "/bi/360/alerts?includeAcknowledged=true")).body
    const forbidden = new Set(["margin", "receivables", "purchases"])
    expect(commercial.alerts.every((a: { category: string }) => !forbidden.has(a.category))).toBe(true)
    expect(commercial.totalCount).toBe(commercial.alerts.length)
  })
  it("SEC-02 an alert outside the caller's domains or unknown cannot be acknowledged", async () => {
    const all = (await get("admin", "/bi/360/alerts?includeAcknowledged=true")).body.alerts as { id: string; category: string }[]
    const financial = all.find((a) => ["margin", "receivables", "purchases"].includes(a.category))
    expect(financial).toBeDefined()
    const ack = (role: Role, id: string) => request(app).post(`/api/v1/bi/360/alerts/${encodeURIComponent(id)}/acknowledge`).set(ROLES[role])
    const before = store.audits.filter((a) => a.action === "bi.alert.acknowledged").length
    const refused = await ack("commercial", financial!.id)
    expect(refused.status).toBe(404)
    expect(refused.body.error.code).toBe("ALERT_NOT_FOUND")
    expect((await ack("admin", "no-such-alert")).status).toBe(404)
    expect(store.audits.filter((a) => a.action === "bi.alert.acknowledged")).toHaveLength(before)
    expect((await ack("admin", financial!.id)).status).toBe(200)
    expect(store.audits.filter((a) => a.action === "bi.alert.acknowledged")).toHaveLength(before + 1)
  })

  it("BI-30 an unknown agency is a 404, never a page of zeros", async () => {
    for (const url of ["/bi/360/sales?agency=Atlantis", "/bi/360/cockpit?agency=Atlantis", "/bi/360?agency=Atlantis",
      "/bi/360/export?module=sales&agency=Atlantis", "/analytics/overview?agency=Atlantis", "/bi/overview?agency=Atlantis",
      "/dashboard?agency=Atlantis", "/erp/pages/sales?agency=Atlantis"]) {
      const res = await get("admin", url)
      expect(res.status, url).toBe(404)
      expect(res.body.error.code, url).toBe("AGENCY_NOT_FOUND")
    }
    // a known agency still answers
    expect((await get("admin", "/bi/360/sales?agency=Sfax")).status).toBe(200)
  }, 60_000)
  it("BI-30 an agency outside the caller's scope is a 403, known or not (no probing)", async () => {
    for (const agency of ["Tunis Centre", "Atlantis"]) {
      const res = await get("manager", `/bi/360/sales?agency=${encodeURIComponent(agency)}`)
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe("AGENCY_FORBIDDEN")
    }
    expect((await get("manager", "/bi/360/sales?agency=Sfax")).status).toBe(200)
  })
  it("BI-30 one period contract: inverted, incomplete or impossible ranges are a 400", async () => {
    const bad = [
      "/bi/360/sales?period=custom&from=2026-06-30&to=2026-01-01",
      "/bi/360/sales?period=custom",
      "/bi/360/sales?period=custom&from=2026-01-01",
      "/bi/360/finance?from=2026-02-30&to=2026-03-01",
      "/bi/360/export?module=sales&from=2026-06-30&to=2026-01-01",
      "/analytics/overview?from=2026-06-30&to=2026-01-01",
      "/bi/overview?from=2026-06-30&to=2026-01-01",
      "/analytics/overview?from=2026-13-01",
    ]
    for (const url of bad) {
      const res = await get("admin", url)
      expect(res.status, url).toBe(400)
      expect(res.body.error.code, url).toBe("INVALID_REQUEST")
    }
    expect((await get("admin", "/bi/360/sales?period=custom&from=2026-01-01&to=2026-06-30")).status).toBe(200)
    expect((await get("admin", "/analytics/overview?from=2026-01-01&to=2026-06-30")).status).toBe(200)
  }, 60_000)

  it("BI-24 the export module and format are enumerations", async () => {
    for (const url of ["/bi/360/export?module=diagnostics", "/bi/360/export?module=../../etc", "/bi/360/export?module=sales&format=xml"]) {
      const res = await get("admin", url)
      expect(res.status, url).toBe(400)
      expect(res.body.error.details.modules).toContain("sales")
    }
  })
  it("BI-24 every export is audited and never cached", async () => {
    const before = store.audits.length
    const res = await get("manager", "/bi/360/export?module=sales&period=custom&from=2026-01-01&to=2026-06-30")
    expect(res.status).toBe(200)
    expect(res.headers["content-type"]).toMatch(/text\/csv/)
    expect(res.headers["cache-control"]).toBe("no-store")
    const event = store.audits.slice(before).find((a) => a.action === "bi.export.generated")
    expect(event).toMatchObject({
      actorId: "usr-sfax",
      organizationId: "demo-fictive",
      resourceType: "bi_export",
      resourceId: "sales",
      metadata: { format: "csv", scope: ["Sfax"], period: "custom", from: "2026-01-01", to: "2026-06-30" },
    })
  })

  it("SEC-02 /me lists the permissions of the role so a screen can hide what would be refused", async () => {
    const commercial = (await get("commercial", "/me")).body.permissions as string[]
    expect(commercial).toContain("bi.sales.read")
    expect(commercial).not.toContain("bi.finance.read")
    expect((await get("admin", "/me")).body.permissions).toContain("bi.finance.read")
  })

  it("UX-02 refusals are readable French, without mojibake", async () => {
    const res = await get("manager", "/analytics/overview?agency=Tunis%20Centre")
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe("Agence hors périmètre")
    const sources = fs.readdirSync("server", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    expect(sources.length).toBeGreaterThan(20)
    // UTF-8 text decoded as Latin-1 then saved again ("Ã©", "Ã¨", "â€™"...), or a byte that is
    // not valid UTF-8 at all (read back as U+FFFD), as a script writing in a legacy code page leaves.
    const mojibake = /Ã[\u00A0-\u00BF]|â€|\uFFFD/
    expect(sources.filter((f) => mojibake.test(fs.readFileSync(path.join("server", f), "utf8")))).toEqual([])
  })
})

describe.skipIf(!hasDataset)("SEC-04 ERP sandbox writes", () => {
  const dbFile = tmpDb("hardening-empty")
  const today = new Date().toISOString().slice(0, 10)
  let erpDb: ErpDatabase
  let app: ReturnType<typeof createApp>
  let store: MemoryStore
  let productId: string
  const admin = ROLES.admin
  const invoices = () => erpDb.one<{ n: number }>("SELECT COUNT(*) n FROM sales_invoices").n

  beforeAll(async () => {
    seed(dbFile, "--empty")
    erpDb = new ErpDatabase(dbFile)
    ;({ app, store } = appOn(erpDb))
    // One article in stock at Sfax, bought 100 TND.
    const po = await request(app).post("/api/v1/erp/purchase-orders").set(admin).send({
      agency: "Sfax", supplierName: "Fournisseur Test", date: today,
      lines: [{ productName: "Chaise test", categoryId: "CAT02", quantity: 50, unitCost: 100 }],
    })
    expect(po.status).toBe(201)
    expect((await request(app).post(`/api/v1/erp/purchase-orders/${po.body.id}/receive`).set(admin).send({ date: today })).status).toBe(201)
    productId = (await request(app).get("/api/v1/erp/lookups").set(admin)).body.products[0].id
  }, 120_000)
  afterAll(() => {
    erpDb?.close()
    removeDb(dbFile)
  })
  const invoice = (key: string | undefined, quantity = 2, who = admin) => {
    const req = request(app).post("/api/v1/erp/sales-invoices").set(who)
    if (key !== undefined) req.set("Idempotency-Key", key)
    return req.send({ agency: "Sfax", customerName: "Client Test", date: today, lines: [{ productId, quantity, unitPrice: 150, discountPct: 0 }] })
  }

  it("honours Idempotency-Key: a repeated request writes once and replays the first answer", async () => {
    const key = `inv-${crypto.randomUUID()}`
    const before = invoices()
    const audits = () => store.audits.filter((a) => a.action === "erp.sales_invoice.created").length
    const auditsBefore = audits()
    const first = await invoice(key)
    expect(first.status).toBe(201)
    expect(first.headers["idempotency-replayed"]).toBeUndefined()
    const second = await invoice(key)
    expect(second.status).toBe(200)
    expect(second.headers["idempotency-replayed"]).toBe("true")
    expect(second.body).toEqual(first.body)
    expect(invoices()).toBe(before + 1)
    expect(audits()).toBe(auditsBefore + 1)
    // without a key, the same payload is a new invoice (unchanged behaviour)
    expect((await invoice(undefined)).status).toBe(201)
    expect(invoices()).toBe(before + 2)
  })
  it("refuses a key reused for another payload, and keys are private to each user", async () => {
    const key = `inv-${crypto.randomUUID()}`
    const before = invoices()
    expect((await invoice(key, 1)).status).toBe(201)
    const other = await invoice(key, 3)
    expect(other.status).toBe(422)
    expect(other.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED")
    expect(invoices()).toBe(before + 1)
    // another user's identical key is another request, not a replay of the first user's answer
    const manager = await invoice(key, 1, ROLES.manager)
    expect(manager.status).toBe(201)
    expect(manager.headers["idempotency-replayed"]).toBeUndefined()
    expect(invoices()).toBe(before + 2)
  })
  it("refuses a malformed Idempotency-Key", async () => {
    const before = invoices()
    for (const key of ["short", "has space 12345", "x".repeat(129)]) {
      const res = await invoice(key)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe("INVALID_IDEMPOTENCY_KEY")
    }
    expect(invoices()).toBe(before)
  })
  it("takes the cost of sale from the server, not from the request", async () => {
    const res = await request(app).post("/api/v1/erp/sales-invoices").set(admin).send({
      agency: "Sfax", customerName: "Client Test", date: today,
      lines: [{ productId, quantity: 2, unitPrice: 150, discountPct: 0, unitCost: 0.001 }],
    })
    expect(res.status).toBe(201)
    const line = erpDb.one<{ unit_cost: number; line_cost: number }>("SELECT unit_cost, line_cost FROM sales_invoice_lines WHERE sales_invoice_id = ?", res.body.id)
    expect(line.unit_cost).toBe(100)
    expect(line.line_cost).toBe(200)
    expect(erpDb.one<{ total_cost: number }>("SELECT total_cost FROM sales_invoices WHERE id = ?", res.body.id).total_cost).toBe(200)
  })
  it("refuses a date that is not a calendar day", async () => {
    const res = await request(app).post("/api/v1/erp/sales-invoices").set(admin).send({
      agency: "Sfax", customerName: "Client Test", date: "2026-02-30", lines: [{ productId, quantity: 1, unitPrice: 150 }],
    })
    expect(res.status).toBe(400)
  })
})

describe("SEC-04 the SQLite sandbox is never served in production", () => {
  let issuer: Awaited<ReturnType<typeof startIssuer>>
  beforeAll(async () => { issuer = await startIssuer() })
  afterAll(() => issuer.close())
  it.skipIf(!hasDataset)("erpGuard answers 403 ERP_SANDBOX_DISABLED even with a sandbox file and a sandbox-tenant token", async () => {
    const dbFile = tmpDb("hardening-prod")
    seed(dbFile, "--empty")
    const erpDb = new ErpDatabase(dbFile)
    try {
      const { app } = appOn(erpDb, {
        NODE_ENV: "production", AUTH_MODE: "oidc", HOST: "0.0.0.0", DATABASE_URL: "postgres://unused",
        OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: issuer.jwksUrl,
        ERP_BASE_URL: "https://erp.invalid", ERP_API_TOKEN: "x".repeat(20),
      })
      const admin = raw(await issuer.sign({ sub: "u-prod", role: "admin", agencies: ["*"] }))
      expect((await request(app).get("/api/v1/me").set(admin)).status).toBe(200)
      const today = new Date().toISOString().slice(0, 10)
      const calls = [
        request(app).get("/api/v1/erp/pages/sales").set(admin),
        request(app).get("/api/v1/erp/lookups").set(admin),
        request(app).post("/api/v1/erp/sales-invoices").set(admin).send({ agency: "Sfax", customerName: "X Y", date: today, lines: [{ productName: "Article", categoryId: "CAT01", quantity: 1, unitPrice: 1 }] }),
        request(app).post("/api/v1/erp/payments").set(admin).send({}),
      ]
      for (const call of calls) {
        const res = await call
        expect(res.status).toBe(403)
        expect(res.body.error.code).toBe("ERP_SANDBOX_DISABLED")
      }
      // analytical routes stay behind the source-availability guard
      expect((await request(app).get("/api/v1/bi/360/sales").set(admin)).status).toBe(503)
      expect(erpDb.one<{ n: number }>("SELECT COUNT(*) n FROM sales_invoices").n).toBe(0)
    } finally {
      erpDb.close()
      removeDb(dbFile)
    }
  }, 120_000)
})

describe("SEC-03 maker/checker on OCR documents", () => {
  it("the uploader cannot approve their own document; a second reviewer can", async () => {
    const { app, store } = makeApp({ ocr: new StubOcr("complete") })
    const up = await upload(app, ROLES.admin)
    expect(up.status).toBe(201)
    const own = await request(app).get(`/api/v1/documents/${up.body.id}`).set(ROLES.admin)
    expect(own.body.status).toBe("needs_review")
    expect(own.body.capabilities.canApprove).toBe(false)
    const self = await request(app).post(`/api/v1/documents/${up.body.id}/approve`).set(ROLES.admin)
    expect(self.status).toBe(403)
    expect(self.body.error.code).toBe("SELF_APPROVAL_FORBIDDEN")
    expect(store.documents.get(up.body.id)?.status).toBe("needs_review")
    expect(store.approvalEvents.filter((e) => e.documentId === up.body.id && e.decision === "approved")).toHaveLength(0)

    const second = await request(app).get(`/api/v1/documents/${up.body.id}`).set(ROLES.accountant)
    expect(second.body.capabilities.canApprove).toBe(true)
    const ok = await request(app).post(`/api/v1/documents/${up.body.id}/approve`).set(ROLES.accountant)
    expect(ok.status).toBe(200)
    expect(store.approvalEvents.find((e) => e.documentId === up.body.id && e.decision === "approved")?.actorId).toBe("usr-comptable")
  })
  it("the refusal does not depend on the document state", async () => {
    const { app } = makeApp({ ocr: new StubOcr("incomplete") })
    const up = await upload(app, ROLES.accountant)
    const self = await request(app).post(`/api/v1/documents/${up.body.id}/approve`).set(ROLES.accountant)
    expect(self.status).toBe(403)
    expect(self.body.error.code).toBe("SELF_APPROVAL_FORBIDDEN")
  })
})

describe("UX-07 manual correction of an extraction", () => {
  const correct = (app: ReturnType<typeof createApp>, who: Record<string, string>, id: string, body: object) =>
    request(app).post(`/api/v1/documents/${id}/corrections`).set(who).send(body)
  const missing = {
    expectedCorrections: 0, reason: "Champs illisibles sur le scan",
    corrections: [
      { field: "invoiceNumber", value: "F001-2026-0041" }, { field: "invoiceDate", value: "2026-03-12" }, { field: "currency", value: "tnd" },
      { field: "totals.ht", value: "475,000" }, { field: "totals.vat", value: "33.250" }, { field: "totals.stamp", value: "1.000" }, { field: "totals.ttc", value: "509.250" },
      { field: "lines.0.description", value: "Ramette A4" }, { field: "lines.0.quantity", value: "50" }, { field: "lines.0.unitPrice", value: "9.500" },
      { field: "lines.0.vatRate", value: "7" }, { field: "lines.0.lineHt", value: "475.000" }, { field: "lines.0.lineVat", value: "33.250" },
    ],
  }
  it("fills the unread fields, keeps the history, and needs another person to approve", async () => {
    const { app, store } = makeApp({ ocr: new StubOcr("incomplete") })
    const { id } = (await upload(app, ROLES.manager, "Sfax")).body
    const done = await correct(app, ROLES.accountant, id, missing)
    expect(done.status).toBe(200)
    expect(done.body.extraction.missingFields).toEqual([])
    expect(done.body.extraction.fields.totals).toEqual({ ht: "475.000", vat: "33.250", stamp: "1.000", ttc: "509.250" })
    expect(done.body.extraction.fields.currency).toBe("TND")
    expect(done.body.extraction.corrections[0]).toMatchObject({ previousValue: null, correctedBy: "usr-comptable" })
    expect(store.documents.get(id)?.status).toBe("needs_review")
    expect(store.audits.filter((a) => a.action === "document.corrected")).toHaveLength(1)

    const self = await request(app).post(`/api/v1/documents/${id}/approve`).set(ROLES.accountant)
    expect([self.status, self.body.error.code]).toEqual([403, "SELF_APPROVAL_FORBIDDEN"])
    expect((await request(app).get(`/api/v1/documents/${id}`).set(ROLES.accountant)).body.capabilities.canApprove).toBe(false)
    expect((await request(app).post(`/api/v1/documents/${id}/approve`).set(ROLES.admin)).status).toBe(200)
    expect((await correct(app, ROLES.accountant, id, { ...missing, expectedCorrections: 13 })).body.error.code).toBe("INVALID_STATE")
  })
  it("refuses invalid values, stale screens and roles without the permission, and changes nothing", async () => {
    const { app, store } = makeApp({ ocr: new StubOcr("incomplete") })
    const { id } = (await upload(app, ROLES.manager, "Sfax")).body
    const one = (field: string, value: string, expectedCorrections = 0) => ({ expectedCorrections, reason: "Relecture", corrections: [{ field, value }] })
    for (const [field, value] of [["invoiceDate", "2026-02-30"], ["totals.ht", "-5"], ["totals.ht", "abc"], ["lines.4.quantity", "1"], ["lines.0.quantity", "0"], ["ownerId", "x"], ["lines.0.vatRate", "190"]])
      expect((await correct(app, ROLES.accountant, id, one(field, value))).status, `${field}=${value}`).toBe(400)
    expect((await correct(app, ROLES.accountant, id, one("invoiceNumber", "F-1", 2))).body.error.code).toBe("STATE_CONFLICT")
    expect((await correct(app, ROLES.commercial, id, one("invoiceNumber", "F-1"))).status).toBe(403)
    expect(store.documents.get(id)?.status).toBe("needs_review")
    expect(store.audits.filter((a) => a.action === "document.corrected")).toHaveLength(0)
    // A line typed by hand stays blocked until every amount of it is known.
    const partial = await correct(app, ROLES.accountant, id, one("lines.0.description", "Ramette"))
    expect(partial.body.extraction.missingFields).toContain("lines.0.vatRate")
    expect(partial.body.extraction.missingFields).toContain("totals")
  })
})

describe("SEC-05 rate limiting by identity", () => {
  const me = (app: ReturnType<typeof createApp>, who: Record<string, string>) => request(app).get("/api/v1/me").set(who)
  it("two tokens behind the same address have independent counters", async () => {
    const { app } = makeApp({ env: { RATE_LIMIT_PER_MINUTE: "5" } })
    for (let i = 0; i < 5; i++) expect((await me(app, ROLES.admin)).status).toBe(200)
    const limited = await me(app, ROLES.admin)
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe("RATE_LIMITED")
    // same socket address (supertest), another identity: its own budget
    for (let i = 0; i < 5; i++) expect((await me(app, ROLES.manager)).status).toBe(200)
    expect((await me(app, ROLES.manager)).status).toBe(429)
    expect((await me(app, ROLES.accountant)).status).toBe(200)
  })
  it("requests without a valid token share the budget of their address", async () => {
    const { app } = makeApp({ env: { RATE_LIMIT_PER_MINUTE: "5" } })
    for (let i = 0; i < 5; i++) expect((await request(app).get("/api/v1/me").set(raw("not-a-token"))).status).toBe(401)
    expect((await request(app).get("/api/v1/me").set(raw("not-a-token"))).status).toBe(429)
    expect((await request(app).get("/api/v1/me")).status).toBe(429)
  })
  it("uploads have their own stricter budget per identity", async () => {
    const { app } = makeApp({ env: { RATE_LIMIT_UPLOAD_PER_MINUTE: "2" } })
    expect((await upload(app, ROLES.admin)).status).toBe(201)
    expect((await upload(app, ROLES.admin)).status).toBe(201)
    const third = await upload(app, ROLES.admin)
    expect(third.status).toBe(429)
    expect(third.body.error.code).toBe("RATE_LIMITED")
    expect((await me(app, ROLES.admin)).status).toBe(200)
    expect((await upload(app, ROLES.accountant)).status).toBe(201)
  })
  it("Copilot questions have their own stricter budget per identity", async () => {
    const { app } = makeApp({ env: { RATE_LIMIT_COPILOT_PER_MINUTE: "2" } })
    const ask = (who: Record<string, string>) => request(app).post("/api/v1/copilot/query").set(who).send({ question: "Quel est le chiffre d'affaires ?" })
    expect((await ask(ROLES.admin)).status).toBe(200)
    expect((await ask(ROLES.admin)).status).toBe(200)
    expect((await ask(ROLES.admin)).status).toBe(429)
    expect((await request(app).post("/api/v1/copilot/query/stream").set(ROLES.admin).send({ question: "Quel est le chiffre d'affaires ?" })).status).toBe(429)
    expect((await ask(ROLES.manager)).status).toBe(200)
    expect((await me(app, ROLES.admin)).status).toBe(200)
  }, 60_000)
  it("the defaults keep the general budget and are stricter on uploads and Copilot", () => {
    const config = loadConfig({ NODE_ENV: "test", AUTH_MODE: "local-dev" })
    expect(config.RATE_LIMIT_PER_MINUTE).toBe(120)
    expect(config.RATE_LIMIT_UPLOAD_PER_MINUTE).toBeLessThan(config.RATE_LIMIT_PER_MINUTE)
    expect(config.RATE_LIMIT_COPILOT_PER_MINUTE).toBeLessThan(config.RATE_LIMIT_PER_MINUTE)
    expect(config.TRUST_PROXY).toBe(0)
  })
  describe("trust proxy", () => {
    let issuer: Awaited<ReturnType<typeof startIssuer>>
    beforeAll(async () => { issuer = await startIssuer() })
    afterAll(() => issuer.close())
    const oidc = (extra: Record<string, string> = {}) =>
      makeApp({ env: { AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: issuer.jwksUrl, RATE_LIMIT_PER_MINUTE: "3", ...extra } }).app
    const anonymous = (app: ReturnType<typeof createApp>, forwardedFor: string) => request(app).get("/api/v1/me").set("X-Forwarded-For", forwardedFor)
    it("is off by default: X-Forwarded-For cannot be used to escape the address budget", async () => {
      const app = oidc()
      for (let i = 0; i < 3; i++) expect((await anonymous(app, `203.0.113.${i + 1}`)).status).toBe(401)
      expect((await anonymous(app, "203.0.113.99")).status).toBe(429)
    })
    it("TRUST_PROXY=1 counts the client address announced by the declared proxy", async () => {
      const app = oidc({ TRUST_PROXY: "1" })
      for (let i = 0; i < 3; i++) expect((await anonymous(app, "203.0.113.1")).status).toBe(401)
      expect((await anonymous(app, "203.0.113.1")).status).toBe(429)
      expect((await anonymous(app, "203.0.113.2")).status).toBe(401)
    })
    it("TRUST_PROXY is refused with development identities and outside 0..10", () => {
      const base = { NODE_ENV: "test", AUTH_MODE: "local-dev" }
      expect(() => loadConfig({ ...base, TRUST_PROXY: "1" })).toThrow(/TRUST_PROXY/)
      expect(() => loadConfig({ ...base, AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: issuer.jwksUrl, TRUST_PROXY: "true" })).toThrow()
      expect(() => loadConfig({ ...base, AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: issuer.jwksUrl, TRUST_PROXY: "11" })).toThrow()
    })
  })
})

describe("SEC-07 OIDC token verification", () => {
  let issuer: Awaited<ReturnType<typeof startIssuer>>
  let rs384: Awaited<ReturnType<typeof startIssuer>>
  beforeAll(async () => {
    issuer = await startIssuer()
    rs384 = await startIssuer("RS384")
  })
  afterAll(async () => {
    await issuer.close()
    await rs384.close()
  })
  const oidcEnv = (from = issuer, extra: Record<string, string> = {}) =>
    ({ AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: from.jwksUrl, ...extra })
  const me = (app: ReturnType<typeof createApp>, token: string) => request(app).get("/api/v1/me").set(raw(token))
  const claims = { sub: "u1", role: "accountant", agencies: ["Sfax"] }

  it("rejects a correctly signed token without exp", async () => {
    const { app } = makeApp({ env: oidcEnv() })
    expect((await me(app, await issuer.sign(claims))).status).toBe(200)
    const eternal = await issuer.sign(claims, { expiresIn: null })
    expect(JSON.parse(Buffer.from(eternal.split(".")[1], "base64url").toString()).exp).toBeUndefined()
    const res = await me(app, eternal)
    expect(res.status).toBe(401)
  })
  it("rejects a token without sub and an expired token", async () => {
    const { app } = makeApp({ env: oidcEnv() })
    expect((await me(app, await issuer.sign({ role: "admin", agencies: ["*"] }))).status).toBe(401)
    expect((await me(app, await issuer.sign(claims, { expiresIn: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(401)
  })
  it("rejects an algorithm outside the allow-list, even with a valid signature from the JWKS", async () => {
    const token = await rs384.sign(claims)
    expect(JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()).alg).toBe("RS384")
    // default list: RS256, PS256, ES256, EdDSA
    expect((await me(makeApp({ env: oidcEnv(rs384) }).app, token)).status).toBe(401)
    // the same token is valid once the deployment lists its algorithm: the list is what refused it
    expect((await me(makeApp({ env: oidcEnv(rs384, { OIDC_ALGORITHMS: "RS384" }) }).app, token)).status).toBe(200)
  })
  it("rejects symmetric and unsigned tokens", async () => {
    const { app } = makeApp({ env: oidcEnv() })
    const body = { ...claims, org_id: "demo-fictive" }
    const hs256 = await new SignJWT(body).setProtectedHeader({ alg: "HS256", kid: "qa-key" })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode(TEST_DEV_KEY))
    expect((await me(app, hs256)).status).toBe(401)
    const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const none = `${b64({ alg: "none", typ: "JWT" })}.${b64({ ...body, iss: ISSUER, aud: AUDIENCE, exp: Math.floor(Date.now() / 1000) + 300 })}.`
    expect((await me(app, none)).status).toBe(401)
  })
  it("refuses a configuration that lists a symmetric or unknown algorithm", () => {
    const base = { NODE_ENV: "test", ...oidcEnv() }
    expect(loadConfig(base).OIDC_ALGORITHMS).toEqual(["RS256", "PS256", "ES256", "EdDSA"])
    expect(loadConfig({ ...base, OIDC_ALGORITHMS: "ES256, RS256" }).OIDC_ALGORITHMS).toEqual(["ES256", "RS256"])
    for (const value of ["HS256", "RS256,HS512", "none", ""]) expect(() => loadConfig({ ...base, OIDC_ALGORITHMS: value }), value).toThrow()
  })
  it("reads role and agencies from configurable claims, with the historical names by default", async () => {
    const custom = makeApp({ env: oidcEnv(issuer, { OIDC_ROLE_CLAIM: "app_role", OIDC_AGENCIES_CLAIM: "app_agencies" }) }).app
    const token = await issuer.sign({ sub: "u2", app_role: "manager", app_agencies: ["Sfax"] })
    const res = await me(custom, token)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ role: "manager", agencies: ["Sfax"] })
    // default names: the same token carries no usable role
    expect((await me(makeApp({ env: oidcEnv() }).app, token)).status).not.toBe(200)
    // and a default-named token is not read by the custom deployment
    expect((await me(custom, await issuer.sign(claims))).status).not.toBe(200)
  })
})

describe("SEC-07 local-dev identities answer only to a loopback Host", () => {
  it("parses the Host header strictly", () => {
    expect(hostnameOfHostHeader("localhost:8787")).toBe("localhost")
    expect(hostnameOfHostHeader("LOCALHOST")).toBe("localhost")
    expect(hostnameOfHostHeader("[::1]:8787")).toBe("::1")
    expect(hostnameOfHostHeader("127.0.0.1")).toBe("127.0.0.1")
    for (const bad of [undefined, "", "[::1", "[::1]x", "a b", "host:port", "http://localhost"]) expect(hostnameOfHostHeader(bad)).toBeUndefined()
    for (const ok of ["localhost", "localhost:8443", "127.0.0.1:8787", "[::1]:8787"]) expect(isLoopbackHost(ok), ok).toBe(true)
    for (const no of ["evil.example", "192.168.1.20:8787", "localhost.evil.example", "127.0.0.1.evil.example", "0.0.0.0", undefined]) expect(isLoopbackHost(no), String(no)).toBe(false)
  })
  it("refuses a request addressed to another name (DNS rebinding, LAN relay)", async () => {
    const { app } = makeApp()
    for (const host of ["evil.example", "192.168.1.20:8787", "localhost.evil.example"]) {
      const res = await request(app).get("/api/v1/me").set(ROLES.admin).set("Host", host)
      expect(res.status, host).toBe(403)
      expect(res.body.error.code).toBe("LOCAL_DEV_ONLY")
      expect((await request(app).post("/api/v1/auth/dev-session").set("Host", host).send({ identity: "admin" })).status).toBe(403)
    }
    for (const host of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"])
      expect((await request(app).get("/api/v1/me").set(ROLES.admin).set("Host", host)).status, host).toBe(200)
  })
})

describe("SEC-13 Copilot persistence", () => {
  it("a conversation reads back in the order it was written", async () => {
    const { app } = makeApp()
    const admin = ROLES.admin
    const created = await request(app).post("/api/v1/conversations").set(admin).send({ title: "Ordre des messages" })
    const questions = Array.from({ length: 10 }, (_, i) => `Question ${i + 1} : quel est le chiffre d'affaires ?`)
    for (const question of questions)
      expect((await request(app).post("/api/v1/copilot/query").set(admin).send({ question, conversationId: created.body.id })).status).toBe(200)
    const read = await request(app).get(`/api/v1/conversations/${created.body.id}`).set(admin)
    const messages = read.body.messages as { role: string; content: string; createdAt: string }[]
    expect(messages).toHaveLength(20)
    expect(messages.map((m) => m.role)).toEqual(questions.flatMap(() => ["user", "assistant"]))
    expect(messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(questions)
    const times = messages.map((m) => Date.parse(m.createdAt))
    // strictly increasing: sorting by date alone gives the same order in any store
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1])
  }, 60_000)
  it("search reports how many conversations match", async () => {
    const { app } = makeApp()
    const admin = ROLES.admin
    for (const title of ["Budget alpha 1", "Budget alpha 2", "Budget alpha 3", "Autre sujet"])
      expect((await request(app).post("/api/v1/conversations").set(admin).send({ title })).status).toBe(201)
    const all = await request(app).get("/api/v1/conversations?q=alpha").set(admin)
    expect(all.body.total).toBe(3)
    expect(all.body.conversations).toHaveLength(3)
    const limited = await request(app).get("/api/v1/conversations?q=alpha&limit=1").set(admin)
    expect(limited.body.conversations).toHaveLength(1)
    expect(limited.body.total).toBe(3)
    expect((await request(app).get("/api/v1/conversations?q=introuvable-xyz").set(admin)).body).toEqual({ conversations: [], total: 0 })
    // another user's conversations are not counted
    expect((await request(app).get("/api/v1/conversations?q=alpha").set(ROLES.manager)).body.total).toBe(0)
  })
  it("a preference without a value is a 400, not a 500", async () => {
    const { app } = makeApp()
    const put = (body: unknown) => request(app).put("/api/v1/copilot/preferences").set(ROLES.admin).send(body as object)
    for (const body of [{ key: "theme" }, { value: "dark" }, { key: "", value: "dark" }, { key: "big", value: "x".repeat(9000) }]) {
      const res = await put(body)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe("INVALID_REQUEST")
    }
    expect((await put({ key: "theme", value: "dark" })).status).toBe(200)
    expect((await put({ key: "pinned", value: null })).status).toBe(200)
    expect((await put({ key: "layout", value: { dense: true, columns: [1, 2] } })).status).toBe(200)
    const read = await request(app).get("/api/v1/copilot/preferences").set(ROLES.admin)
    expect(read.body.preferences).toMatchObject({ theme: "dark", pinned: null, layout: { dense: true, columns: [1, 2] } })
  })
})

describe("SEC-12 the API process stops on an error nobody handled", () => {
  const tsxLoader = "tsx"
  // Injected once server/index.ts has installed its handlers (no fixed delay, no race).
  const inject = (kind: "unhandledRejection" | "uncaughtException", statement: string) =>
    `data:text/javascript,const t=setInterval(()=>{if(process.listenerCount(${JSON.stringify(kind)})){clearInterval(t);${statement}}},25)`
  const run = (preload: string) =>
    new Promise<{ code: number | null; output: string }>((resolve) => {
      const env = {
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AUTH_|OIDC_|HOST$|NODE_ENV$|DATABASE_URL$|API_PORT$|VITE_|TRUST_PROXY$|ERP_)/.test(k))),
        LOG_LEVEL: "silent",
        AUTH_MODE: "local-dev",
        API_PORT: String(40000 + Math.floor(Math.random() * 20000)),
        ERP_DB_FILE: path.join(os.tmpdir(), `ai-negoce-absent-${crypto.randomUUID()}.db`),
      }
      const child = spawn(process.execPath, ["--import", tsxLoader, "--import", preload, "server/index.ts"], { env })
      let output = ""
      child.stdout.on("data", (d: Buffer) => { output += d.toString() })
      child.stderr.on("data", (d: Buffer) => { output += d.toString() })
      const timer = setTimeout(() => child.kill(), 40_000)
      child.on("exit", (code) => {
        clearTimeout(timer)
        resolve({ code, output })
      })
    })
  it("logs an unhandled rejection and exits with a failure code", async () => {
    const r = await run(inject("unhandledRejection", "Promise.reject(new Error('qa-injected-rejection'))"))
    expect(r.output).toMatch(/\[fatal\] unhandledRejection: Error: qa-injected-rejection/)
    expect(r.code).toBe(1)
  }, 60_000)
  it("logs an uncaught exception and exits with a failure code", async () => {
    const r = await run(inject("uncaughtException", "throw new Error('qa-injected-exception')"))
    expect(r.output).toMatch(/\[fatal\] uncaughtException: Error: qa-injected-exception/)
    expect(r.code).toBe(1)
  }, 60_000)
})
