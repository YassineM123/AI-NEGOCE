import { test, expect, type Page } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { analyticsOverviewSchema } from "../../../shared/contracts/analytics-platform"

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
    // Lightweight probe the shell reads the data cut-off from, before it requests any period.
    if (url.pathname.endsWith("/bi/overview")) return ok({ metadata: { asOf: fixture.snapshot.asOf } })
    if (url.pathname.endsWith("/api/v1/me"))
      return ok({ id: "admin-qa", name: "Admin QA", role: "admin", agencies: "*", organizationId: "demo-fictive", organization: { id: "demo-fictive", name: "Organisation de test", isSynthetic: true } })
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
const french = (value: number) => new Intl.NumberFormat("fr-FR").format(value)
const overviewQueries = (calls: Recorded[]) => calls.filter((c) => c.url.includes("/analytics/overview")).map((c) => new URL(c.url).searchParams)
const moduleButton = (page: Page, name: string) => page.locator(".suite-header").getByRole("button", { name, exact: true })
// The agency and the period of the header band, as opposed to the fields of the comparison form.
const headerPeriod = (page: Page) => page.locator("header.topbar").getByRole("combobox", { name: "Période", exact: true })
const headerAgency = (page: Page) => page.locator("header.topbar").getByRole("combobox", { name: "Agence", exact: true })
const api = (suffix: string) => (url: URL) => url.pathname.endsWith(suffix)

test("the recorded fixture still satisfies the analytics contract the application validates", () => {
  const parsed = analyticsOverviewSchema.safeParse(fixture)
  expect(parsed.success ? [] : parsed.error.issues.slice(0, 10)).toEqual([])
})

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
  await expect(kpis.nth(0)).toContainText("52,70 M TND")
  await expect(kpis.nth(0)).toContainText("52 701 599,202 TND")
  await expect(kpis.nth(1).locator("strong")).toHaveText(String(analysis.portfolio.customers))
  await expect(kpis.nth(2).locator("strong")).toHaveText(String(analysis.portfolio.inactive90))
  // Admitted pilots over every evaluated series, as counted by the server: the lists it returns
  // (3 article pairs out of 6 533, 7 forecasts out of 72) are not the denominator.
  expect([analysis.skuDemand.backtested, analysis.skuDemand.evaluated, analysis.skuDemand.results.length]).toEqual([10, 6533, 3])
  await expect(kpis.nth(3).locator("strong")).toHaveText("69 / 6 613")
  await expect(kpis.nth(3)).toContainText("demande par article : 10 / 6 533")
  await expect(kpis.nth(3)).toContainText("0 homologué pour la production")
  // The band of the forecast is the largest error of the test, not a mean.
  await expect(ds.getByText("± erreur maximale observée sur le test")).toBeVisible()
  await expect(ds.getByText("erreur moyenne")).toHaveCount(0)
  await expect(ds.locator(".ds-scope")).toContainText(fixture.snapshotId)
  await expect(ds.locator(".ds-scope")).toContainText("arrêté " + analysis.asOf)
  await expect(ds.getByText("Données fictives", { exact: true })).toBeVisible()
  // The month in progress is drawn apart from the line of closed months, next to the pilot forecast.
  const chart = ds.getByRole("img", { name: "Chiffre d'affaires hors taxes par mois" })
  await expect(chart.locator(".ds-dot-partial")).toHaveCount(1)
  await expect(chart.locator(".ds-dot-forecast")).toHaveCount(1)
  await expect(page.locator("iframe")).toHaveCount(0)
})

test("each view offered in the menu renders, and the views without a data source are not offered", async ({ page }) => {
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
      // No entry leads to a permanently empty page, and no English token of the contract is displayed.
      await expect(ds.getByRole("heading", { name: /non disponible$/ })).toHaveCount(0)
      await expect(ds).not.toContainText(/insufficient_history|backtested_pilot|rejected_backtest|not_available|observed_receivables|pilot_not_certified/)
    }
    await expect(tabs.filter({ hasText: /^(Production|Impact des actions)$/ })).toHaveCount(0)
  }
  expect(seen).toEqual(["home", "clients", "tasks", "forecast", "churn", "affinity", "cash", "inventory", "suppliers", "optim", "quality", "models", "assistant", "data"])
  expect(errors).toEqual([])
})

test("the model registry shows the server totals, says how many lines are listed, and never reports a certified model", async ({ page }) => {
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
  const single = [analysis.forecast.status, analysis.advancedModels.inactivity.status, analysis.advancedModels.collections.status]
  const evaluated = single.length + analysis.decisionForecasts.evaluated + analysis.skuDemand.evaluated + analysis.advancedModels.suppliers.eligibleGroups
  const admitted = single.filter((s) => s === "backtested_pilot").length + analysis.decisionForecasts.admitted + analysis.skuDemand.backtested + analysis.advancedModels.suppliers.backtested
  expect([evaluated, admitted, statuses.length]).toEqual([6613, 69, 16])
  const kpis = ds.locator(".ds-kpi strong")
  await expect(kpis.nth(0)).toHaveText(french(evaluated))
  await expect(kpis.nth(1)).toHaveText(french(admitted))
  await expect(kpis.nth(2)).toHaveText(french(evaluated - admitted))
  await expect(kpis.nth(3)).toHaveText("0")
  await expect(ds.getByText(`liste ${statuses.length} ligne(s) sur ${french(evaluated)} série(s) évaluée(s)`)).toBeVisible()
  // An admitted line whose retained model is the naive reference itself is named as such.
  const naive = ["last_observation", "last_month", "global_prevalence", "historical_mean"]
  const retained: Json[] = [...analysis.decisionForecasts.rows, ...analysis.skuDemand.results, analysis.advancedModels.inactivity, analysis.advancedModels.collections, ...analysis.advancedModels.suppliers.results]
  const naiveAdmitted = retained.filter((r) => r.status === "backtested_pilot" && naive.includes(r.model)).length
  expect(naiveAdmitted).toBeGreaterThan(0)
  await expect(ds.getByText(`${naiveAdmitted} pilote(s) admis retiennent la référence naïve`)).toBeVisible()
  await expect(ds.locator('[data-ds-table="registre-modeles"]')).not.toContainText(/last_month|historical_mean|seasonal_12|rolling_mean_6/)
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
    // Default period: the twelve closed months before the cut-off of 20 October, up to that date.
    from: "2025-10-01",
    to: "2026-10-20",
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
  await expect(page.locator(".suite-provenance")).toBeVisible()
  await expect(notice).toHaveCount(0)
  // The period chosen in the header becomes scope A: fourth quarter (cut-off on 20 October), B = the 92 days before it.
  await headerPeriod(page).selectOption("T4 2026")
  await expect(page.getByLabel("Début A")).toHaveValue("2026-10-01")
  await expect(page.getByLabel("Fin A")).toHaveValue("2026-12-31")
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
  await expect(page.locator("[data-session-issue]")).toHaveCount(0)
  await expect(page.getByText("Vérification des droits d’accès…")).toHaveCount(0)
})

test("on first load the period follows the data cut-off: no scope runs past it and no unequal-duration warning is shown", async ({ page }) => {
  const calls = await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toContainText("arrêté 2026-10-20")
  await expect(headerPeriod(page)).toHaveValue("12 mois clos à l'arrêté")
  // Cut-off 20 October 2026: twelve closed months (October 2025 to September 2026), then October up to the 20th.
  await expect(page.getByLabel("Début A")).toHaveValue("2025-10-01")
  await expect(page.getByLabel("Fin A")).toHaveValue("2026-10-20")
  await expect(page.getByLabel("Début B")).toHaveValue("2024-09-11")
  await expect(page.getByLabel("Fin B")).toHaveValue("2025-09-30")
  await expect(page.locator(".suite-cutoff")).toHaveCount(0)
  await expect(page.getByText("Durées observées différentes")).toHaveCount(0)
  // The cut-off is read first, with the session token in a header; no request uses a clock-based period.
  const probe = calls.findIndex((c) => c.url.endsWith("/api/v1/bi/overview"))
  const firstOverview = calls.findIndex((c) => c.url.includes("/analytics/overview"))
  expect(probe).toBeGreaterThanOrEqual(0)
  expect(probe).toBeLessThan(firstOverview)
  expect(calls[probe].headers.authorization).toBe("Bearer " + TOKEN)
  const queries = overviewQueries(calls)
  expect(queries.some((q) => q.get("from") === "2025-10-01" && q.get("to") === "2026-10-20")).toBe(true)
  for (const q of queries) expect(q.get("to")! <= "2026-10-20", q.toString()).toBe(true)
  // The recorded history starts in January 2025: scope B, which starts earlier, says so instead of passing for a full period.
  await expect(page.locator('[data-suite-history="B"]')).toContainText("aucune vente enregistrée avant 01/2025")
  await expect(page.locator('[data-suite-history="A"]')).toHaveCount(0)
  // Data Science reads the same default period and its models have enough history.
  await moduleButton(page, "Data Science").click()
  await expect(workspace(page).locator(".ds-scope")).toContainText("2025-10-01 → 2026-10-20")
  await expect(workspace(page).getByText("moins de dix mois clos")).toHaveCount(0)
})

test("without a published cut-off the first analytics response supplies it", async ({ page }) => {
  const calls = await mockBackend(page)
  await page.route(api("/api/v1/bi/overview"), (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }))
  await page.goto("/suite")
  await connect(page)
  await expect(page.getByLabel("Fin A")).toHaveValue("2026-10-20")
  await expect(page.getByLabel("Début A")).toHaveValue("2025-10-01")
  await expect(page.locator(".suite-cutoff")).toHaveCount(0)
  expect(overviewQueries(calls).some((q) => q.get("from") === "2025-10-01" && q.get("to") === "2026-10-20")).toBe(true)
})

test("the agency and the period of the header are scope A of the comparison", async ({ page }) => {
  const calls = await mockBackend(page, (query) => {
    const data = clone()
    if (query.get("agency") === "Sfax") data.bi.data.revenue = query.get("from") === "2026-07-01" ? 3000 : 1000
    return data
  })
  await page.goto("/suite")
  await connect(page)
  const revenue = page.locator('[data-suite-kpi="revenue"]')
  await expect(revenue.locator(".suite-value-a strong")).toHaveText("52,70 M TND")
  await headerAgency(page).selectOption("Sfax")
  await expect(page.getByLabel("Agence A")).toHaveValue("Sfax")
  await expect(page.getByLabel("Agence B")).toHaveValue("Sfax")
  await expect(revenue.locator(".suite-value-a strong")).toHaveText("1 000 TND")
  await expect(page.locator(".suite-provenance")).toContainText("A : Sfax · 2025-10-01 → 2026-10-20")
  await headerPeriod(page).selectOption("T3 2026")
  await expect(page.getByLabel("Début A")).toHaveValue("2026-07-01")
  await expect(page.getByLabel("Fin A")).toHaveValue("2026-09-30")
  // B is the period of equal length (92 days) just before A.
  await expect(page.getByLabel("Début B")).toHaveValue("2026-03-31")
  await expect(page.getByLabel("Fin B")).toHaveValue("2026-06-30")
  await expect(revenue.locator(".suite-value-a strong")).toHaveText("3 000 TND")
  const queries = overviewQueries(calls)
  expect(queries.some((q) => q.get("agency") === "Sfax" && q.get("from") === "2026-07-01" && q.get("to") === "2026-09-30")).toBe(true)
  expect(queries.some((q) => q.get("agency") === "Sfax" && q.get("from") === "2026-03-31" && q.get("to") === "2026-06-30")).toBe(true)
  // A manual adjustment of the form holds until the header changes again.
  await page.getByLabel("Agence B").selectOption("all")
  await page.getByRole("button", { name: "Comparer", exact: true }).click()
  await expect(page.locator(".suite-provenance")).toContainText("B : Toutes les agences autorisées · 2026-03-31 → 2026-06-30")
  await headerAgency(page).selectOption("all")
  await expect(page.getByLabel("Agence A")).toHaveValue("all")
})

test("an expired session, a refused access and an unavailable source each have their own message and remedy", async ({ page }) => {
  const calls = await mockBackend(page)
  let mode: "expired" | "forbidden" | "unavailable" | "ok" = "expired"
  let sessions = 0
  await page.route(api("/auth/dev-session"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ token: TOKEN + "-" + ++sessions }) }))
  await page.route(api("/analytics/overview"), (route) => {
    if (mode === "ok") return route.fallback()
    return route.fulfill({ status: mode === "expired" ? 401 : mode === "forbidden" ? 403 : 503, contentType: "application/json", body: JSON.stringify({ error: { message: "x" } }) })
  })
  await page.goto("/suite")
  await connect(page)
  const issue = page.locator("[data-session-issue]")

  // 401: the session has expired, the remedy is to sign in again.
  await expect(issue).toHaveAttribute("data-session-issue", "expired")
  await expect(issue).toContainText("Session expirée : reconnectez-vous pour continuer.")
  mode = "forbidden"
  await issue.getByRole("button", { name: "Se reconnecter", exact: true }).click()
  await expect.poll(() => sessions).toBe(2)

  // 403: the profile may not read this, the remedy is another profile.
  await expect(issue).toHaveAttribute("data-session-issue", "forbidden")
  await expect(issue).toContainText("Accès refusé : votre profil n'est pas autorisé")
  await expect(issue.getByRole("button", { name: "Changer de profil", exact: true })).toBeVisible()
  await expect(issue).not.toContainText("Session expirée")

  // 503: the source is down, the remedy is to retry; the same message appears in Data Science.
  mode = "unavailable"
  await headerPeriod(page).selectOption("T3 2026")
  await expect(issue).toHaveAttribute("data-session-issue", "unavailable")
  await expect(issue).toContainText("Source indisponible")
  await moduleButton(page, "Data Science").click()
  const dsIssue = workspace(page).locator("[data-session-issue]")
  await expect(dsIssue).toHaveAttribute("data-session-issue", "unavailable")
  await expect(workspace(page).locator(".ds-kpis")).toHaveCount(0)
  mode = "ok"
  await dsIssue.getByRole("button", { name: "Réessayer", exact: true }).click()
  await expect(workspace(page).locator(".ds-kpis")).toBeVisible()
  await expect(page.locator("[data-session-issue]")).toHaveCount(0)

  // Changing profile closes the session and offers the identities again.
  mode = "forbidden"
  await moduleButton(page, "Data Analytics").click()
  await issue.getByRole("button", { name: "Changer de profil", exact: true }).click()
  await expect(page.getByRole("button", { name: "Connecter sandbox", exact: true })).toBeVisible()
  await expect(page.getByLabel("Identité sandbox V1")).toBeVisible()
  for (const call of calls) expect(call.url).not.toContain(TOKEN)
})

test("an expired session on the rights of the profile asks to sign in again", async ({ page }) => {
  await mockBackend(page)
  let expired = true
  await page.route(api("/platform/context"), (route) => (expired ? route.fulfill({ status: 401, contentType: "application/json", body: "{}" }) : route.fallback()))
  await page.goto("/suite")
  await connect(page)
  const issue = page.locator("[data-session-issue]")
  await expect(issue).toHaveAttribute("data-session-issue", "expired")
  await expect(page.locator(".suite-provenance")).toHaveCount(0)
  expired = false
  await issue.getByRole("button", { name: "Se reconnecter", exact: true }).click()
  await expect(page.locator(".suite-provenance")).toContainText("arrêté 2026-10-20")
  await expect(page.locator("[data-session-issue]")).toHaveCount(0)
})

test("the identity, the organisation and the agencies shown are those of the signed-in profile", async ({ page }) => {
  await mockBackend(page)
  await page.route(api("/platform/context"), (route) =>
    route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        contractVersion: "1.0", generatedAt: fixture.generatedAt,
        principal: { id: "manager-sfax", organizationId: "demo-fictive", role: "manager", agencies: ["Sfax"] },
        permissions: ["analytics.bi.read", "analytics.ds.read", "agentic.read"],
        platforms: { bi: { status: "available" }, dataScience: { status: "available", modelServingVerified: false }, agentic: { status: "available", executionMode: "read_only" } },
      }),
    }))
  let identityAvailable = true
  await page.route(api("/api/v1/me"), (route) =>
    identityAvailable
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "manager-sfax", name: "Responsable Sfax (développement)", role: "manager", agencies: ["Sfax"], organizationId: "demo-fictive", organization: { id: "demo-fictive", name: "Négoce Démo SARL", isSynthetic: true } }) })
      : route.fulfill({ status: 503, contentType: "application/json", body: "{}" }))
  await page.goto("/suite")
  const user = page.locator("[data-session-user]")
  // Before the session nothing pretends to be an administrator.
  await expect(user).toContainText("Non connecté")
  await expect(page.getByText("Environnement démo")).toHaveCount(0)
  await page.getByLabel("Identité sandbox V1").selectOption("manager-sfax")
  await connect(page)
  await expect(user).toContainText("Responsable Sfax (développement)")
  await expect(user).toContainText("Manager · Sfax")
  await expect(user).not.toContainText("Administrateur")
  await expect(page.locator("[data-session-organization]")).toHaveText("Négoce Démo SARL")
  await expect(page.locator("[data-suite-tenant]")).toContainText("Négoce Démo SARL")
  await expect(page.getByText("AI-NÉGOCE Distribution")).toHaveCount(0)
  // Only the agency of the profile can be chosen, in the header and in the comparison.
  await expect(headerAgency(page).locator("option")).toHaveText(["Toutes mes agences", "Sfax"])
  await expect(page.getByLabel("Agence A").locator("option")).toHaveText(["Toutes autorisées", "Sfax"])
  await expect(page.locator(".suite-provenance")).toBeVisible()

  // Without the display name the identifier of the platform context is shown, never a literal.
  await page.getByRole("button", { name: "Déconnecter", exact: true }).click()
  identityAvailable = false
  await connect(page)
  await expect(user).toContainText("manager-sfax")
  await expect(user).toContainText("Manager · Sfax")
  await expect(page.locator("[data-session-organization]")).toHaveText("demo-fictive")
})

test("opening a common tool keeps the module of the header; only a module click or an agent link changes it", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toBeVisible()
  const pressed = async (name: string) => {
    for (const module of ["Data Analytics", "Data Science", "Agentic AI"])
      await expect(moduleButton(page, module)).toHaveAttribute("aria-pressed", String(module === name))
  }
  const aside = page.locator("aside")
  await pressed("Data Analytics")
  for (const tool of ["Connexions BI / Data Science", "Paramètres", "Historique & audit"]) {
    await aside.getByRole("button", { name: tool, exact: true }).click()
    await expect(page.getByRole("heading", { level: 1, name: tool, exact: true })).toBeVisible()
    await expect(aside.getByRole("button", { name: tool, exact: true })).toHaveClass(/active/)
    await pressed("Data Analytics")
  }
  await page.getByRole("button", { name: "Notifications", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Notifications automatiques" })).toBeVisible()
  await pressed("Data Analytics")
  // Back to the analysis of the module.
  await aside.getByRole("button", { name: "Activité & finances", exact: true }).click()
  await expect(page.locator(".suite-provenance")).toBeVisible()
  await pressed("Data Analytics")

  await moduleButton(page, "Data Science").click()
  await pressed("Data Science")
  await aside.getByRole("button", { name: "Paramètres", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Paramètres" })).toBeVisible()
  await pressed("Data Science")
  await aside.getByRole("button", { name: "Vue du jour & clients", exact: true }).click()
  await expect(workspace(page).locator(".ds-kpis")).toBeVisible()
  // A link that names the agent to open is an explicit request to go to the Agentic module.
  await workspace(page).getByRole("button", { name: "Clients 360° & RFM", exact: true }).click()
  await workspace(page).getByRole("button", { name: "Examiner avec Revenue Growth", exact: true }).click()
  await pressed("Agentic AI")
  await expect(page.getByRole("heading", { level: 1, name: "Revenue Growth Agent", exact: true })).toBeVisible()
  await expect(workspace(page)).toHaveCount(0)
})

test("the strip of the detailed analyses shows the receivables portfolio of the Créances view, and names the cohort for what it is", async ({ page }) => {
  await mockBackend(page, () => {
    const data = clone()
    // Two different measures: the cohort of the invoices issued in the period, and the portfolio open at the cut-off.
    data.bi.data.receivables = 111.111
    data.insights.modules.debtPortfolio.outstanding = 222.222
    return data
  })
  await page.goto("/suite")
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Activité & finances", exact: true }).click()
  await page.getByRole("navigation", { name: "Analyses du domaine" }).getByRole("button", { name: "Créances", exact: true }).click()
  const debt = page.locator('[data-suite-kpi="debt"]')
  await expect(debt).toContainText("Encours au jour d’arrêté")
  await expect(debt.locator(".suite-value-a strong")).toHaveText("222 TND")
  await expect(debt).toHaveAttribute("title", /A : 222,222 TND/)
  await page.locator("aside").getByRole("button", { name: "Analyses détaillées BI", exact: true }).click()
  const strip = page.locator('[data-ux-kpi="receivables-portfolio"]')
  await expect(strip).toContainText("Encours clients · TND")
  await expect(strip.locator("strong")).toHaveText("222,222")
  await expect(strip).toContainText("Portefeuille ouvert à l'arrêté du 2026-10-20")
  await expect(strip).not.toContainText("111,111")
  const shared = page.locator('[data-shared-kpi="receivables"]')
  await expect(shared).toHaveText("111,111")
  await expect(shared.locator("xpath=..")).toContainText("Créances nées sur la période · TND")
  // In the suite the detailed analyses do not offer the legacy Data Science prototype.
  await expect(page.getByRole("tab", { name: "Data Science · Studio" })).toHaveCount(0)
})

test("margin over revenue is named taux de marque everywhere, and coverage is written in French", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toContainText("Couverture des coûts — A : complète · B : complète")
  await expect(page.locator(".suite-provenance")).not.toContainText(/complete|partial/)
  await page.getByRole("navigation", { name: "Analyses du domaine" }).getByRole("button", { name: "Rentabilité", exact: true }).click()
  await page.getByRole("button", { name: "Tous les KPI", exact: true }).click()
  const all = page.locator("section.suite-panel", { hasText: "Tous les indicateurs" })
  // 19,08 % is gross margin over revenue (10 057 331 / 52 701 599): a taux de marque.
  await expect(all.locator("tr", { hasText: "Taux de marque sur coûts connus" })).toContainText("19,1 %")
  await expect(all.locator("tr", { hasText: "Taux de marge sur coûts connus" })).toContainText("23,6 %")
  await moduleButton(page, "Data Science").click()
  await page.locator("aside").getByRole("button", { name: "Opérations & simulations", exact: true }).click()
  await workspace(page).getByRole("button", { name: "Rentabilité & scénarios", exact: true }).click()
  const table = workspace(page).locator('[data-ds-table="rentabilite-clients"]')
  await expect(table.getByRole("button", { name: /^Taux de marque/ })).toBeVisible()
  await expect(table.getByRole("button", { name: /^Taux de marge/ })).toHaveCount(0)
  await expect(table.getByRole("button", { name: /^Marge si prix \+3 % \(volume constant\)/ })).toBeVisible()
})

test("the mock-up is linked from the development server only", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  // This suite runs on the development server; the production build has neither the link nor the files.
  const link = page.locator("aside").getByRole("link", { name: "Maquette interactive" })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute("href", "/platform/suite-preview/")
})
