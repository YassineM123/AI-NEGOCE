import { test, expect, type Page } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"

// The fixture is the sandbox response on 100 % synthetic records, with long lists shortened.
type Json = Record<string, any>
const fixture: Json = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/overview-data-science.json"), "utf8"))
const clone = (): Json => structuredClone(fixture)
const TOKEN = "test-suite-data-science"

type Recorded = { url: string; method: string; headers: Record<string, string>; body: unknown }

async function mockBackend(page: Page, overview: (query: URLSearchParams) => Json = clone) {
  const calls: Recorded[] = []
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const ok = (value: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(value) })
    calls.push({ url: request.url(), method: request.method(), headers: request.headers(), body: request.method() === "POST" ? request.postDataJSON() : null })
    if (url.pathname.endsWith("/auth/dev-session")) return ok({ token: TOKEN })
    if (url.pathname.endsWith("/platform/context"))
      return ok({
        contractVersion: "1.0",
        generatedAt: fixture.generatedAt,
        principal: { id: "admin-qa", organizationId: "demo-fictive", role: "admin", agencies: "*" },
        permissions: ["analytics.bi.read", "analytics.ds.read", "agentic.read"],
        platforms: { bi: { status: "available" }, dataScience: { status: "available", modelServingVerified: false }, agentic: { status: "available", executionMode: "read_only" } },
      })
    if (url.pathname.endsWith("/analytics/overview")) return ok(overview(url.searchParams))
    if (url.pathname.endsWith("/missions/from-data-science")) return ok({ mission: { id: "qa-ds-mission" }, created: true, erpWrites: 0 })
    // The portal drops the session context when this report fails, so the comparison test needs it.
    if (url.pathname.endsWith("/revenue-growth/opportunities"))
      return ok({
        agent: "revenue_growth", status: "ok", executionMode: "read_only",
        snapshot: {
          asOf: fixture.snapshot.asOf, source: fixture.snapshot.source, scope: "*",
          period: { from: url.searchParams.get("from"), to: url.searchParams.get("to") },
          current: { from: "2026-10-01", to: "2026-10-20" }, previous: { from: "2026-10-01", to: "2026-09-30" },
        },
        analysis: { customersAnalyzed: 0, opportunitiesFound: 0, returned: 0 }, opportunities: [], warnings: [],
      })
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Not mocked" } }) })
  })
  return calls
}

async function openDataScience(page: Page) {
  await page.goto("/suite")
  await page.getByRole("button", { name: "Data Science", exact: true }).click()
}
const connect = (page: Page) => page.getByRole("button", { name: "Connecter sandbox", exact: true }).click()
const workspace = (page: Page) => page.locator(".suite-ds")

test("Data Science shows no figure and no legacy frame before the session is connected", async ({ page }) => {
  await mockBackend(page)
  await openDataScience(page)
  await expect(workspace(page).getByRole("heading", { name: "Connectez la session centrale" })).toBeVisible()
  await expect(page.locator("iframe")).toHaveCount(0)
  await expect(workspace(page).locator(".ds-kpis")).toHaveCount(0)
})

test("the day view shows the server figures of the selected scope, with their provenance", async ({ page }) => {
  await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await expect(ds).toHaveAttribute("data-ds-view", "home")
  const analysis = fixture.dataScience.analysis
  const kpis = ds.locator(".ds-kpi")
  await expect(kpis.nth(0)).toContainText("52,70 MDT")
  await expect(kpis.nth(0)).toContainText("52 701 599,202 DT")
  await expect(kpis.nth(1).locator("strong")).toHaveText(String(analysis.portfolio.customers))
  await expect(kpis.nth(2).locator("strong")).toHaveText(String(analysis.portfolio.inactive90))
  await expect(kpis.nth(3)).toContainText("0 homologué pour la production")
  await expect(ds.locator(".ds-scope")).toContainText(fixture.snapshotId)
  await expect(ds.locator(".ds-scope")).toContainText("arrêté " + analysis.asOf)
  await expect(ds.getByText("Données fictives", { exact: true })).toBeVisible()
  // The month in progress is drawn apart from the line of closed months, next to the pilot forecast.
  const chart = ds.getByRole("img", { name: "Chiffre d'affaires hors taxes par mois" })
  await expect(chart.locator(".ds-dot-partial")).toHaveCount(1)
  await expect(chart.locator(".ds-dot-forecast")).toHaveCount(1)
  await expect(page.locator("iframe")).toHaveCount(0)
})

test("each of the sixteen views renders, and capabilities without data say so", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  // Agent endpoints are not mocked here; their 503 is a network message, not a rendering fault.
  page.on("console", (message) => message.type() === "error" && !message.text().startsWith("Failed to load resource") && errors.push(message.text()))
  await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await expect(ds.locator(".ds-kpis")).toBeVisible()
  const seen: string[] = []
  for (const group of ["Vue du jour & clients", "Prévisions & risques", "Opérations & simulations", "Contrôle & modèles"]) {
    await page.locator("aside").getByRole("button", { name: group, exact: true }).click()
    const tabs = ds.getByRole("navigation", { name: "Analyses Data Science" }).getByRole("button")
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click()
      await expect(tabs.nth(i)).toHaveAttribute("aria-current", "page")
      const view = (await ds.getAttribute("data-ds-view"))!
      seen.push(view)
      await expect(ds.locator(".ds-panel").first()).toBeVisible()
      if (view === "production" || view === "impact") {
        await expect(ds.getByRole("heading", { name: /non disponible$/ })).toBeVisible()
        await expect(ds.locator(".ds-kpis")).toHaveCount(0)
      }
    }
  }
  expect(seen).toEqual(["home", "clients", "tasks", "forecast", "churn", "affinity", "cash", "inventory", "suppliers", "production", "optim", "quality", "impact", "models", "assistant", "data"])
  expect(errors).toEqual([])
})

test("the model registry counts admitted pilots and never reports a certified model", async ({ page }) => {
  await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Contrôle & modèles", exact: true }).click()
  const ds = workspace(page)
  await ds.getByRole("button", { name: "Modèles & validation", exact: true }).click()
  const analysis = fixture.dataScience.analysis
  const statuses: string[] = [
    analysis.forecast.status,
    ...analysis.decisionForecasts.rows.map((r: Json) => r.status),
    ...analysis.skuDemand.results.map((r: Json) => r.status),
    analysis.advancedModels.inactivity.status,
    analysis.advancedModels.collections.status,
    ...analysis.advancedModels.suppliers.results.map((r: Json) => r.status),
  ]
  const kpis = ds.locator(".ds-kpi strong")
  await expect(kpis.nth(0)).toHaveText(String(statuses.length))
  await expect(kpis.nth(1)).toHaveText(String(statuses.filter((s) => s === "backtested_pilot").length))
  await expect(kpis.nth(3)).toHaveText("0")
  await expect(ds.locator('[data-ds-table="registre-modeles"] tbody tr')).toHaveCount(Math.min(15, statuses.length))
})

test("creating a mission sends only a selector, with the token kept out of the URL", async ({ page }) => {
  const calls = await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await ds.getByRole("button", { name: "Clients 360° & RFM", exact: true }).click()
  const customer = fixture.dataScience.analysis.decisionIntelligence.customers.rows[0]
  const row = ds.locator('[data-ds-table="clients-rfm"] tbody tr').filter({ hasText: customer.customer })
  page.once("dialog", (dialog) => dialog.accept())
  await row.getByRole("button", { name: "Créer mission", exact: true }).click()
  await expect(row.getByRole("button", { name: "Mission créée", exact: true })).toBeDisabled()
  const handoff = calls.find((c) => c.url.includes("/missions/from-data-science"))!
  expect(handoff.method).toBe("POST")
  expect(handoff.headers.authorization).toBe("Bearer " + TOKEN)
  expect(handoff.body).toEqual({
    snapshotId: fixture.snapshotId,
    viewAgency: "all",
    from: "2026-10-01",
    to: "2026-12-31",
    selection: { kind: "customer", agency: customer.agency, keys: [customer.customerId] },
  })
  for (const call of calls) expect(call.url).not.toContain(TOKEN)
})

test("declining the confirmation creates nothing", async ({ page }) => {
  const calls = await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await ds.getByRole("button", { name: "Clients 360° & RFM", exact: true }).click()
  page.once("dialog", (dialog) => dialog.dismiss())
  await ds.locator('[data-ds-table="clients-rfm"] tbody tr').first().getByRole("button", { name: "Créer mission", exact: true }).click()
  await expect(ds.locator('[data-ds-table="clients-rfm"] tbody tr').first().getByRole("button", { name: "Créer mission", exact: true })).toBeEnabled()
  expect(calls.filter((c) => c.url.includes("/missions/from-data-science"))).toHaveLength(0)
})

test("a short period explains the abstention and offers the full history", async ({ page }) => {
  const short = () => {
    const data = clone()
    const analysis = data.dataScience.analysis
    analysis.trend.months = analysis.trend.months.slice(-2)
    analysis.forecast = { ...analysis.forecast, status: "insufficient_history", trainedThrough: null, trainingMonths: 1, predictions: [], backtest: { holdoutMonths: 0, wape: null, bias: null, thresholdWape: 0.35 } }
    return data
  }
  const calls = await mockBackend(page, (query) => (query.get("from") === "2025-01-01" ? clone() : short()))
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await expect(ds.getByText("moins de dix mois clos")).toBeVisible()
  await expect(ds.locator(".ds-dot-forecast")).toHaveCount(0)
  await ds.getByRole("button", { name: "Analyser l'historique 2025–2026", exact: true }).click()
  await expect(page.getByLabel("Période")).toHaveValue("Historique 2025–2026")
  await expect(ds.getByText("moins de dix mois clos")).toHaveCount(0)
  await expect(ds.locator(".ds-dot-forecast")).toHaveCount(1)
  expect(calls.some((c) => c.url.includes("from=2025-01-01"))).toBe(true)
})

test("a profile without the Data Science permission sees an explanation, not numbers", async ({ page }) => {
  await mockBackend(page, () => {
    const data = clone()
    data.dataScience = { status: "forbidden", modelServingVerified: false, predictions: [] }
    return data
  })
  await openDataScience(page)
  await connect(page)
  await expect(workspace(page).getByText("n'a pas la permission")).toBeVisible()
  await expect(workspace(page).locator(".ds-kpis")).toHaveCount(0)
})

test("a table filters, sorts with missing values last, and pages", async ({ page }) => {
  await mockBackend(page, () => {
    const data = clone()
    const stock = data.dataScience.analysis.decisionIntelligence.stock
    const base = stock.rows[0]
    stock.rows = Array.from({ length: 14 }, (_, i) => ({ ...base, reference: "REF-" + String(i).padStart(2, "0"), product: "Article " + String(i).padStart(2, "0"), coverageDays: i === 0 ? null : 100 - i }))
    return data
  })
  await openDataScience(page)
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Opérations & simulations", exact: true }).click()
  const table = workspace(page).locator('[data-ds-table="stock"]')
  await expect(table.locator("tbody tr")).toHaveCount(10)
  await expect(table.getByText("Page 1 / 2")).toBeVisible()
  const coverage = table.getByRole("button", { name: /^Couverture/ })
  await coverage.click()
  await expect(table.locator("tbody tr").first()).toContainText("Article 13")
  await coverage.click()
  await expect(table.locator("tbody tr").first()).toContainText("Article 01")
  await table.getByRole("button", { name: "Suivant", exact: true }).click()
  // The row without coverage is last in both directions: an absent figure is not the smallest.
  await expect(table.locator("tbody tr").last()).toContainText("Article 00")
  await table.getByLabel("Filtrer le tableau").fill("REF-07")
  await expect(table.locator("tbody tr")).toHaveCount(1)
  await expect(table.locator("tbody tr")).toContainText("Article 07")
})

test("the launcher link signs in to the sandbox and leaves a clean address", async ({ page }) => {
  const calls = await mockBackend(page)
  await page.goto("/suite?connect=sandbox")
  await expect(page.getByRole("button", { name: "Déconnecter", exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/suite$/)
  expect(calls.filter((c) => c.url.endsWith("/auth/dev-session"))).toHaveLength(1)
  for (const call of calls) expect(call.url).not.toContain(TOKEN)
})

test("the comparison warns when a scope runs past the data cut-off and can align both to equal length", async ({ page }) => {
  const calls = await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  const notice = page.locator(".suite-cutoff")
  // Default scopes: A = fourth quarter (cut-off on 20 October), B = the 92 days before it.
  await expect(notice).toContainText("Les données s’arrêtent au 20/10/2026")
  await expect(notice).toContainText("Périmètre A : 20 jours observés sur 92")
  await expect(notice).toContainText("Périmètre B : 92 jours observés sur 92")
  await notice.getByRole("button", { name: "Comparer à durée égale" }).click()
  await expect(notice).toHaveCount(0)
  await expect(page.getByLabel("Fin A")).toHaveValue("2026-10-20")
  await expect(page.getByLabel("Début B")).toHaveValue("2026-09-11")
  await expect(page.getByLabel("Fin B")).toHaveValue("2026-09-30")
  const overviews = calls.filter((c) => c.url.includes("/analytics/overview")).map((c) => new URL(c.url).searchParams)
  expect(overviews.some((q) => q.get("from") === "2026-10-01" && q.get("to") === "2026-10-20")).toBe(true)
  expect(overviews.some((q) => q.get("from") === "2026-09-11" && q.get("to") === "2026-09-30")).toBe(true)
})

test("the comparison still works when the Revenue Growth report is unavailable", async ({ page }) => {
  await mockBackend(page)
  // Registered last, so it takes precedence over the general mock.
  await page.route("**/api/v1/agentic/revenue-growth/opportunities**", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Indisponible" } }) }))
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toContainText("arrêté 2026-10-20")
  await expect(page.getByText("Vérification des droits BI ou accès indisponible.")).toHaveCount(0)
})
