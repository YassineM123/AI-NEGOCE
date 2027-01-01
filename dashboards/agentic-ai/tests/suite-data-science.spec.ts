import { test, expect, type Page } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { analyticsOverviewSchema } from "../../../shared/contracts/analytics-platform"

// The fixture is the sandbox response on 100 % synthetic records, with long lists shortened.
// On these records the server admits no forecasting model: every series keeps its naive reference,
// is rejected or lacks history. The cases a real payload does not contain are written explicitly.
type Json = Record<string, any>
const fixture: Json = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/overview-data-science.json"), "utf8"))
const clone = (): Json => structuredClone(fixture)
/** What the server sends when the revenue candidate beats the naive reference by more than the required gain. */
const withAdmittedRevenueModel = (): Json => {
  const data = clone()
  const forecast = data.dataScience.analysis.forecast
  forecast.status = "backtested_pilot"
  forecast.backtest = { ...forecast.backtest, wape: 0.012, relativeGain: 0.25 }
  forecast.admission = { ...forecast.admission, decision: "model_admitted", modelWape: 0.012, relativeGain: 0.25, displayedMethod: "linear_trend", displayedRole: "candidate", reason: "Modèle admis : gain de 25,0 % en test." }
  forecast.predictions = [{ month: "2026-10", revenueTnd: 2512345.678, lowerTnd: 2400000, upperTnd: 2600000 }]
  forecast.referenceForecast = null
  return data
}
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
  // The hand-written variant with an admitted model is a valid response too.
  const admitted = analyticsOverviewSchema.safeParse(withAdmittedRevenueModel())
  expect(admitted.success ? [] : admitted.error.issues.slice(0, 10)).toEqual([])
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
  expect([analysis.skuDemand.totals.admitted, analysis.skuDemand.totals.evaluated, analysis.skuDemand.results.length]).toEqual([0, 6533, 3])
  // 5 = the five supplier groups; no sales, demand or payments series has an admitted model.
  await expect(kpis.nth(3).locator("strong")).toHaveText("5 / 6 613")
  await expect(kpis.nth(3)).toContainText("demande par article : 0 / 6 533")
  await expect(kpis.nth(3)).toContainText("0 homologué pour la production")
  // No model is admitted for the revenue of this scope: the decision is named and no model figure is shown.
  expect(analysis.forecast.admission.decision).toBe("naive_reference_retained")
  const watch = ds.locator(".ds-watch li", { hasText: "Prévision de CA" })
  await expect(watch).toContainText("Aucun chiffre de modèle publié")
  await expect(watch).toContainText("Référence naïve retenue")
  await expect(ds.getByText("prévision pilote")).toHaveCount(0)
  await expect(ds.locator(".ds-scope")).toContainText(fixture.snapshotId)
  await expect(ds.locator(".ds-scope")).toContainText("arrêté " + analysis.asOf)
  await expect(ds.getByText("Données fictives", { exact: true })).toBeVisible()
  // The month in progress is drawn apart from the line of closed months; the naive reference is never plotted.
  const chart = ds.getByRole("img", { name: "Chiffre d'affaires hors taxes par mois" })
  await expect(chart.locator(".ds-dot-partial")).toHaveCount(1)
  await expect(chart.locator(".ds-dot-forecast")).toHaveCount(0)
  await expect(page.locator("iframe")).toHaveCount(0)
})

test("an admitted model is drawn as a forecast, with a band described as empirical quantiles", async ({ page }) => {
  await mockBackend(page, withAdmittedRevenueModel)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  const chart = ds.getByRole("img", { name: "Chiffre d'affaires hors taxes par mois" })
  await expect(chart.locator(".ds-dot-forecast")).toHaveCount(1)
  const watch = ds.locator(".ds-watch li", { hasText: "Prévision de CA" })
  await expect(watch).toContainText("2,51 M TND")
  await expect(watch).toContainText("Modèle admis")
  // The band is what the server computes: quantiles of past errors, neither a mean nor a maximum.
  await expect(ds.getByText("bande : quantiles empiriques des erreurs du test (descriptive, non calibrée)")).toBeVisible()
  await expect(ds.getByText(/erreur moyenne|erreur maximale/)).toHaveCount(0)
})

test("a forecast without an admitted model shows the naive reference, labelled as such and never as a model forecast", async ({ page }) => {
  await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Prévisions & risques", exact: true }).click()
  const ds = workspace(page)
  await expect(ds).toHaveAttribute("data-ds-view", "forecast")
  const admission = fixture.dataScience.analysis.forecast.admission
  expect([admission.decision, admission.referenceName, admission.referenceWape, admission.modelWape, admission.relativeGain, admission.requiredRelativeGain, admission.origins, admission.selectionOrigins, admission.testOrigins])
    .toEqual(["naive_reference_retained", "historical_mean", 0.016, 0.023, -0.484, 0.1, 12, 6, 6])
  // The four tiles are the admission block: decision, candidate error, gain against the required gain, origins.
  const kpis = ds.locator(".ds-kpi")
  await expect(kpis.nth(0)).toContainText("Prévision de CA")
  await expect(kpis.nth(0).locator("strong")).toHaveText("Référence naïve retenue")
  await expect(kpis.nth(1)).toContainText("Erreur du candidat (WAPE)")
  await expect(kpis.nth(1).locator("strong")).toHaveText("2,3 %")
  await expect(kpis.nth(1)).toContainText("Référence « Moyenne historique » : 1,6 %")
  await expect(kpis.nth(2).locator("strong")).toHaveText("-48,4 %")
  await expect(kpis.nth(2)).toContainText("Gain exigé pour l'admission : 10,0 %")
  await expect(kpis.nth(3).locator("strong")).toHaveText("12")
  await expect(kpis.nth(3)).toContainText("6 de sélection · 6 de test")
  const panel = ds.locator('[data-ds-panel="revenue-forecast"]')
  // The sentence comparing with the naive reference is written from those fields.
  const sentence = panel.locator("[data-ds-admission]")
  await expect(sentence).toHaveAttribute("data-ds-admission", "naive_reference_retained")
  await expect(sentence).toContainText("Moyenne historique")
  await expect(sentence).toContainText("1,6 %")
  await expect(sentence).toContainText("2,3 %")
  await expect(sentence).toContainText("-48,4 %")
  await expect(sentence).toContainText("10,0 %")
  await expect(sentence).toContainText("12 origine")
  // The value of the reference is shown under its own caption, with the band the contract gives.
  const reference = panel.locator('[data-ds-reference="revenue"]')
  await expect(reference.getByRole("heading")).toHaveText("Référence naïve — pas un modèle validé")
  await expect(reference).toContainText("Référence naïve : moyenne de l'historique")
  await expect(reference).toContainText("2 439 926,767 TND")
  await expect(reference).toContainText("2 285 659,657 TND → 2 495 411,970 TND")
  // Nothing is drawn as a forecast, and no row offers a model figure or a mission.
  await expect(panel.locator(".ds-dot-forecast")).toHaveCount(0)
  await expect(panel.getByRole("img", { name: "Chiffre d'affaires mensuel observé", exact: true })).toBeVisible()
  const table = ds.locator('[data-ds-table="previsions"]')
  await expect(table.getByRole("button", { name: /^Référence naïve — pas un modèle validé/ })).toBeVisible()
  const rows = table.locator("tbody tr")
  await expect(rows).toHaveCount(8)
  for (let i = 0; i < 8; i++) {
    await expect(rows.nth(i)).toContainText("Aucune")
    await expect(rows.nth(i).getByRole("button", { name: "Créer mission", exact: true })).toHaveCount(0)
  }
  // One chip per decision the server took: reference retained, rejected, insufficient history.
  const bizerte = rows.filter({ hasText: "Encaissements" }).filter({ hasText: "Bizerte" })
  await expect(bizerte).toContainText("Référence naïve retenue")
  await expect(bizerte).toContainText("+10,8 %")
  await expect(bizerte).toContainText("270 398,605 TND")
  await expect(rows.filter({ hasText: "Bureaux · Sousse" })).toContainText("Rejeté")
  await expect(rows.filter({ hasText: "Papeterie · Nabeul" })).toContainText("Historique insuffisant")
  await expect(ds.locator('[data-ds-total="forecasts"]')).toHaveText("0 modèle(s) admis sur 72 · 46 référence(s) naïve(s) retenue(s) · 23 rejetée(s) · 3 sans historique")
  await expect(ds.locator('[data-ds-total="sku"]')).toHaveText("0 modèle(s) admis sur 6 533 couples évalués · 6 référence(s) naïve(s) retenue(s) · 120 rejeté(s) · 6 407 sans historique · 10 ligne(s) renvoyée(s)")
  // The policy that sets the thresholds is named, with its validation state.
  const policy = panel.locator("[data-ds-policy]")
  await expect(policy).toHaveAttribute("data-ds-policy", "ds-policy-2026-12-30.1")
  await expect(policy).toContainText("Paramètres non validés par le métier")
  // No positive claim of validation is made anywhere on the page.
  await expect(ds).not.toContainText(/fiable|modèle validé par|homologué pour la production : [1-9]/i)
})

test("an admitted model shows its forecast and its gain, and the naive reference block disappears", async ({ page }) => {
  await mockBackend(page, withAdmittedRevenueModel)
  await openDataScience(page)
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Prévisions & risques", exact: true }).click()
  const ds = workspace(page)
  const kpis = ds.locator(".ds-kpi")
  await expect(kpis.nth(0).locator("strong")).toHaveText("Modèle admis")
  await expect(kpis.nth(1).locator("strong")).toHaveText("1,2 %")
  await expect(kpis.nth(2).locator("strong")).toHaveText("+25,0 %")
  const panel = ds.locator('[data-ds-panel="revenue-forecast"]')
  await expect(panel.locator("[data-ds-admission]")).toHaveAttribute("data-ds-admission", "model_admitted")
  await expect(panel.locator(".ds-dot-forecast")).toHaveCount(1)
  await expect(panel.locator("[data-ds-reference]")).toHaveCount(0)
  await expect(panel.getByRole("img", { name: "Chiffre d'affaires mensuel observé et prévision du modèle admis" })).toBeVisible()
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
    const tabs = ds.getByRole("tablist", { name: "Analyses Data Science" }).getByRole("tab")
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
  await ds.getByRole("tab", { name: "Modèles & validation", exact: true }).click()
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
  const evaluated = single.length + analysis.decisionForecasts.totals.evaluated + analysis.skuDemand.totals.evaluated + analysis.advancedModels.suppliers.eligibleGroups
  const admitted = single.filter((s) => s === "backtested_pilot").length + analysis.decisionForecasts.totals.admitted + analysis.skuDemand.totals.admitted + analysis.advancedModels.suppliers.backtested
  expect([evaluated, admitted, statuses.length]).toEqual([6613, 5, 17])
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
  // One supplier group is admitted with the historical mean, whose error equals the reference (5,874 days).
  expect(naiveAdmitted).toBe(1)
  await expect(ds.getByText(`${naiveAdmitted} pilote(s) admis retiennent la référence naïve`)).toBeVisible()
  // The payments evaluation goes through the admission rule of the forecasts: rejected here, no figure published.
  const payments = ds.locator('[data-ds-table="registre-modeles"] tbody tr').filter({ hasText: "Paiements documentés mensuels" }).filter({ hasText: "Périmètre sélectionné" })
  expect([analysis.advancedModels.collections.status, analysis.advancedModels.collections.forecast]).toEqual(["rejected_backtest", null])
  // The same series is listed twice: by the forecasts, with its admission block, and by this evaluation,
  // which publishes only a legacy status. Neither line shows a model figure.
  await expect(payments).toHaveCount(2)
  await expect(payments.first()).toContainText("Référence naïve retenue")
  await expect(payments.last()).toContainText("Backtest rejeté")
  await expect(payments.last()).toContainText("N/D")
  await expect(ds.locator('[data-ds-table="registre-modeles"]')).not.toContainText(/last_month|historical_mean|seasonal_12|rolling_mean_6/)
  await expect(ds.locator('[data-ds-table="registre-modeles"] tbody tr')).toHaveCount(Math.min(15, statuses.length))
})

test("the registry breaks every evaluated series down by decision, from the totals of the server", async ({ page }) => {
  await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Contrôle & modèles", exact: true }).click()
  const ds = workspace(page)
  await ds.getByRole("tab", { name: "Modèles & validation", exact: true }).click()
  const analysis = fixture.dataScience.analysis
  expect(analysis.decisionForecasts.totals).toEqual({ evaluated: 72, admitted: 0, naiveReferenceRetained: 46, rejected: 23, insufficientHistory: 3, returned: 72 })
  expect(analysis.skuDemand.totals).toEqual({ evaluated: 6533, admitted: 0, naiveReferenceRetained: 6, rejected: 120, insufficientHistory: 6407, returned: 10 })
  const panel = ds.locator('[data-ds-panel="registry-breakdown"]')
  await expect(panel.locator("thead th")).toHaveText(["Famille", "Évaluées", "Modèle admis", "Référence naïve retenue", "Rejetées", "Historique insuffisant", "Lignes renvoyées"])
  const cells = (id: string) => panel.locator(`[data-ds-breakdown="${id}"] td.ds-num`)
  // evaluated = admitted + reference retained + rejected + insufficient history, on both lines.
  await expect(cells("forecasts")).toHaveText(["72", "0", "46", "23", "3", "72"])
  await expect(cells("sku")).toHaveText(["6 533", "0", "6", "120", "6 407", "10"])
  // The fixture lists 3 of the 10 returned article lines: the breakdown does not count the rows on screen.
  expect(analysis.skuDemand.results.length).toBe(3)
  // The admission rule is the sentence generated from the admission block of the revenue forecast.
  const rule = ds.locator('[data-ds-panel="admission-rule"]')
  const sentence = rule.locator("[data-ds-admission]")
  await expect(sentence).toHaveAttribute("data-ds-admission", "naive_reference_retained")
  await expect(sentence).toContainText("Moyenne historique")
  await expect(sentence).toContainText("-48,4 %")
  await expect(rule.locator("[data-ds-policy]")).toContainText("Paramètres non validés par le métier · politique ds-policy-2026-12-30.1")
  // The registry line of the revenue forecast carries the same decision and figures.
  const revenueLine = ds.locator('[data-ds-table="registre-modeles"] tbody tr').first()
  await expect(revenueLine).toContainText("Référence naïve retenue")
  await expect(revenueLine).toContainText("Tendance linéaire")
  await expect(revenueLine).toContainText("-48,4 %")
})

test("creating a mission sends only a selector, with the token kept out of the URL", async ({ page }) => {
  const calls = await mockBackend(page)
  await openDataScience(page)
  await connect(page)
  const ds = workspace(page)
  await ds.getByRole("tab", { name: "Clients 360° & RFM", exact: true }).click()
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
  await ds.getByRole("tab", { name: "Clients 360° & RFM", exact: true }).click()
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
  const calls = await mockBackend(page, (query) => (query.get("from") === "2025-01-01" ? withAdmittedRevenueModel() : short()))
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
  await workspace(page).getByRole("tab", { name: "Clients 360° & RFM", exact: true }).click()
  await workspace(page).getByRole("button", { name: "Examiner avec Revenue Growth", exact: true }).click()
  await pressed("Agentic AI")
  await expect(page.getByRole("heading", { level: 1, name: "Assistant métier", exact: true })).toBeVisible()
  await expect(page.locator("main").getByRole("tab", { name: "Revenue Growth", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(workspace(page)).toHaveCount(0)
})

test("the strip of the detailed analyses shows the receivables portfolio of the Créances view, and names the cohort for what it is", async ({ page }) => {
  await mockBackend(page, () => {
    const data = clone()
    // Two different measures: the cohort of the invoices issued in the period, and the portfolio open at the cut-off.
    data.bi.data.receivables = 111.111
    data.bi.data.receivablesBornInPeriod.amount = 111.111
    data.insights.modules.debtPortfolio.outstanding = 999.999
    data.bi.data.receivablesPortfolioAsOf.amount = 222.222
    data.bi.data.receivablesPortfolioAsOf.overdue = 77.5
    return data
  })
  await page.goto("/suite")
  await connect(page)
  await page.locator("aside").getByRole("button", { name: "Activité & finances", exact: true }).click()
  await page.getByRole("tablist", { name: "Analyses du domaine" }).getByRole("tab", { name: "Créances", exact: true }).click()
  const debt = page.locator('[data-suite-kpi="debt"]')
  // The label is the one the server writes for the portfolio, and the amount is its `receivablesPortfolioAsOf`,
  // not the figure of the module (999,999).
  await expect(debt).toContainText(fixture.bi.data.receivablesPortfolioAsOf.label)
  expect(fixture.bi.data.receivablesPortfolioAsOf.label).toBe("Encours clients à la date d’arrêté (20/10/2026)")
  await expect(debt.locator(".suite-value-a strong")).toHaveText("222 TND")
  await expect(debt).toHaveAttribute("title", /A : 222,222 TND/)
  await page.locator("aside").getByRole("button", { name: "Analyses détaillées BI", exact: true }).click()
  const strip = page.locator('[data-ux-kpi="receivables-portfolio"]')
  await expect(strip).toContainText("Encours clients à la date d’arrêté (20/10/2026) · TND")
  await expect(strip.locator("strong")).toHaveText("222,222")
  await expect(strip).toContainText("Encours clients échu à la date d’arrêté (20/10/2026) : 77,500 TND")
  await expect(strip).not.toContainText("111,111")
  await expect(strip).not.toContainText("999,999")
  const shared = page.locator('[data-shared-kpi="receivables"]')
  await expect(shared).toHaveText("111,111")
  await expect(page.locator('[data-shared-kpi-label="receivables"]')).toHaveText(fixture.bi.data.receivablesBornInPeriod.label + " · TND")
  expect(fixture.bi.data.receivablesBornInPeriod.label).toBe("Créances nées dans la période (factures émises du 01/01/2025 au 20/10/2026), solde au 20/10/2026")
  // In the suite the detailed analyses do not offer the legacy Data Science prototype.
  await expect(page.getByRole("tab", { name: "Data Science · Studio" })).toHaveCount(0)
})

test("governed indicators are the values, labels and formulas of the server; one without source is listed as unavailable", async ({ page }) => {
  await mockBackend(page, () => {
    const data = clone()
    // No quotient of the neighbouring fields gives these figures: only a read of the served value does.
    // (CA / factures = 5 552 TND, lignes à coût connu / lignes = 100 %, encaissements / règlements = 5 572 TND.)
    data.insights.kpis.averageBasket.value = 432.5
    data.insights.kpis.costCoveragePercent.value = 87.4
    data.insights.kpis.averageCollection.value = 654.25
    return data
  })
  await page.goto("/suite")
  await connect(page)
  const kpis = fixture.insights.kpis
  const aside = page.locator("aside")
  const tabs = page.getByRole("tablist", { name: "Analyses du domaine" })
  const line = (id: string) => page.locator(`[data-suite-governed] [data-suite-governed-kpi="${id}"]`)
  const cells = (id: string) => line(id).locator("td")

  // Ventes: invoices, credit notes, credit-note rate and basket, each under the label of the server.
  await aside.getByRole("button", { name: "Ventes & clients", exact: true }).click()
  await expect(tabs.getByRole("tab", { name: "Ventes & CA", exact: true })).toHaveAttribute("aria-selected", "true")
  const basket = page.locator('[data-suite-kpi="basket"]')
  await expect(basket.locator("span").first()).toHaveText("Panier moyen HT")
  await expect(basket.locator(".suite-value-a strong")).toHaveText("433 TND")
  // The tooltip of the tile is the formula published with the value.
  expect(await basket.getAttribute("title")).toBe(kpis.averageBasket.formula + " — A : 432,500 TND · B : 432,500 TND")
  await expect(cells("basket")).toHaveText(["Panier moyen HT", "432,500 TND", "432,500 TND", "0,000 TND", kpis.averageBasket.formula])
  await expect(cells("invoices").nth(0)).toHaveText("Nombre de factures")
  await expect(cells("invoices").nth(1)).toHaveText("9 492")
  await expect(cells("invoices").nth(4)).toHaveText(kpis.invoiceCount.formula)
  await expect(cells("creditNotes").nth(1)).toHaveText("300")
  await expect(cells("creditNoteRate").nth(0)).toHaveText("Part des avoirs dans le CA facturé")
  await expect(cells("creditNoteRate").nth(1)).toHaveText("1,3 %")
  await expect(cells("creditNoteAmount").nth(1)).toHaveText("693 319,653 TND")
  // Discounts have no source in the dataset: one explicit line each, and no tile or table row pretending to a value.
  for (const [id, kpi] of [["discount", kpis.discountAmount], ["discountRate", kpis.discountRatePercent]] as const) {
    expect([kpi.value, kpi.reason]).toEqual([null, "line_gross_amount_not_in_dataset"])
    await expect(page.locator(`[data-suite-unavailable="${id}"]`)).toHaveText(`Non disponible : ${kpi.label} — le montant brut avant remise des lignes n'est pas dans le jeu de données.`)
    await expect(line(id)).toHaveCount(0)
    await expect(page.locator(`[data-suite-kpi="${id}"]`)).toHaveCount(0)
  }
  // Sales by representative: the rows and the label of the server, for scope A.
  const representatives = page.locator("[data-suite-representatives]")
  await expect(representatives.getByRole("heading")).toHaveText("Chiffre d'affaires HT par commercial · périmètre A")
  await expect(representatives.locator("thead th")).toHaveText(["Commercial", "CA HT", "Factures", "Part du CA"])
  await expect(representatives.locator("tbody tr")).toHaveCount(fixture.insights.salesByRepresentative.rows.length)
  await expect(representatives.locator("tbody tr").first().locator("td")).toHaveText(["Amel Hammami", "6 055 740,401 TND", "1 083", "11,5 %"])
  await expect(representatives).toContainText("22 commercial(aux) sur le périmètre")
  // Reference comparisons: periods, labels and absences are those of the server.
  const references = page.locator("[data-suite-references]")
  await expect(references.locator('[data-suite-reference="previousPeriod"] td')).toHaveText(["vs période précédente (du 15/03/2023 au 31/12/2024)", "N/D — aucune vente sur la période de référence", "N/D"])
  await expect(references.locator('[data-suite-reference="previousYear"] td').nth(1)).toHaveText("N/D — la période affichée dépasse un an")

  // Rentabilité: negative-margin lines, their loss, and the cost coverage served by the server.
  await aside.getByRole("button", { name: "Activité & finances", exact: true }).click()
  await tabs.getByRole("tab", { name: "Rentabilité", exact: true }).click()
  await expect(cells("costCoverage").nth(0)).toHaveText("Couverture des coûts")
  await expect(cells("costCoverage").nth(1)).toHaveText("87,4 %")
  await expect(cells("negativeMarginLines").nth(0)).toHaveText("Lignes vendues à marge négative")
  await expect(cells("negativeMarginLines").nth(1)).toHaveText("34")
  await expect(cells("negativeMarginLoss").nth(1)).toHaveText("3 756,773 TND")
  await expect(cells("markup").nth(1)).toHaveText("23,6 %")

  // Créances: DSO by exhaustion, real settlement delay, share overdue for more than 90 days.
  await tabs.getByRole("tab", { name: "Créances", exact: true }).click()
  await expect(cells("dso").nth(0)).toHaveText("DSO (méthode par épuisement)")
  await expect(cells("dso").nth(1)).toHaveText("157,9 j")
  await expect(cells("settlementDays").nth(0)).toHaveText("Délai réel moyen de règlement")
  await expect(cells("settlementDays").nth(1)).toHaveText("48,3 j")
  await expect(cells("debtOldRate").nth(0)).toHaveText("Part de l'encours échu depuis plus de 90 jours")
  await expect(cells("debtOldRate").nth(1)).toHaveText("62,4 %")
  await tabs.getByRole("tab", { name: "Encaissements", exact: true }).click()
  await expect(cells("cashAvg").nth(1)).toHaveText("654,250 TND")

  // Stock: stock-outs, dormant and never-sold value.
  await aside.getByRole("button", { name: "Achats & stocks", exact: true }).click()
  await expect(tabs.getByRole("tab", { name: "Stocks & dépôts", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(cells("zeroStock").nth(0)).toHaveText("Ruptures (stock nul ou négatif)")
  await expect(cells("zeroStock").nth(1)).toHaveText("334")
  await expect(cells("dormantStock").nth(1)).toHaveText("31 881 678,357 TND")
  await expect(cells("dormantStockShare").nth(1)).toHaveText("30,3 %")
  await expect(cells("neverSoldStock").nth(1)).toHaveText("19 167 106,795 TND")
})

test("a position at the cut-off is N/D with its reason for a period that does not contain it, and B follows the previous period of the server", async ({ page }) => {
  const calls = await mockBackend(page, (query) => {
    const data = clone()
    const [from, to] = [query.get("from"), query.get("to")]
    if (from === "2026-07-01" && to === "2026-09-30") {
      // What the server answers for the third quarter: positions dated 20 October are outside the period,
      // and the reference period it compares with is its own (here deliberately not the 92 days of the browser rule).
      const outside = "position_as_of_date_outside_period"
      data.bi.data.inventoryValue = null
      data.bi.data.inventoryValueReason = outside
      data.bi.data.receivablesPortfolioAsOf = { ...data.bi.data.receivablesPortfolioAsOf, amount: null, overdue: null, reason: outside }
      for (const name of ["dsoDays", "stockOutCount", "dormantStockValue", "dormantStockSharePercent", "neverSoldStockValue"]) data.insights.kpis[name] = { ...data.insights.kpis[name], value: null, reason: outside }
      data.insights.comparison = {
        ...data.insights.comparison,
        current: { ...data.insights.comparison.current, from, to, days: 92, label: "Période observée du 01/07/2026 au 30/09/2026 (92 jours)", revenue: 9000 },
        previousPeriod: { from: "2026-04-01", to: "2026-06-30", days: 91, label: "Trimestre précédent : du 01/04/2026 au 30/06/2026", shortLabel: "vs période précédente (du 01/04/2026 au 30/06/2026)", revenue: 7500, revenueChangePercent: 20, revenueReason: null },
        previousYear: { from: "2025-07-01", to: "2025-09-30", days: 92, label: "Mêmes dates un an plus tôt : du 01/07/2025 au 30/09/2025", shortLabel: "vs N-1 (du 01/07/2025 au 30/09/2025)", revenue: 8000, revenueChangePercent: 12.5, revenueReason: null },
        previousYearReason: null,
      }
    }
    return data
  })
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toBeVisible()
  await headerPeriod(page).selectOption("T3 2026")
  // B is the period the server names, not the one the browser would compute (2026-03-31 → 2026-06-30).
  await expect(page.locator(".suite-provenance")).toContainText("2026-04-01 → 2026-06-30")
  const queries = overviewQueries(calls)
  expect(queries.some((q) => q.get("from") === "2026-04-01" && q.get("to") === "2026-06-30")).toBe(true)
  expect(queries.some((q) => q.get("from") === "2026-03-31")).toBe(false)
  const references = page.locator("[data-suite-references]")
  await expect(references.locator('[data-suite-reference="previousPeriod"] td')).toHaveText(["vs période précédente (du 01/04/2026 au 30/06/2026)", "7 500,000 TND", "+20,0 %"])
  await expect(references.locator('[data-suite-reference="previousYear"] td')).toHaveText(["vs N-1 (du 01/07/2025 au 30/09/2025)", "8 000,000 TND", "+12,5 %"])
  // The variation column carries the label of the server.
  await page.getByRole("button", { name: "Tous les KPI", exact: true }).click()
  const all = page.locator("section.suite-panel", { hasText: "Tous les indicateurs" })
  await expect(all.locator("thead th").last()).toHaveText("vs période précédente (du 01/04/2026 au 30/06/2026)")
  // Summary tiles: the portfolio and the stock value of a quarter that ends before the cut-off are absent, with the reason.
  const debt = page.locator('[data-suite-kpi="debt"]')
  await expect(debt.locator(".suite-value-a strong")).toHaveText("N/D")
  expect(await debt.getAttribute("title")).toContain("A : N/D (position à la date d'arrêté, hors de la période affichée)")
  const inventory = page.locator('[data-suite-kpi="inventory"]')
  await expect(inventory.locator(".suite-value-a strong")).toHaveText("N/D")
  expect(await inventory.getAttribute("title")).toContain("A : N/D (position à la date d'arrêté, hors de la période affichée)")
  await page.getByRole("tablist", { name: "Analyses du domaine" }).getByRole("tab", { name: "Créances", exact: true }).click()
  const dso = page.locator('[data-suite-governed] [data-suite-governed-kpi="dso"] td')
  await expect(dso.nth(1)).toHaveText("N/D (position à la date d'arrêté, hors de la période affichée)")
  await expect(dso.nth(1)).toHaveAttribute("data-suite-reason", "position_as_of_date_outside_period")
  // An indicator absent for this period only is not listed as "sans source".
  await expect(page.locator('[data-suite-unavailable="dso"]')).toHaveCount(0)
})

test("margin over revenue is named taux de marque everywhere, and coverage is written in French", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toContainText("Couverture des coûts — A : complète · B : complète")
  await expect(page.locator(".suite-provenance")).not.toContainText(/complete|partial/)
  await page.getByRole("tablist", { name: "Analyses du domaine" }).getByRole("tab", { name: "Rentabilité", exact: true }).click()
  await page.getByRole("button", { name: "Tous les KPI", exact: true }).click()
  const all = page.locator("section.suite-panel", { hasText: "Tous les indicateurs" })
  // 19,08 % is gross margin over revenue (10 057 331 / 52 701 599): a taux de marque.
  await expect(all.locator("tr", { hasText: "Taux de marque sur coûts connus" })).toContainText("19,1 %")
  await expect(all.locator("tr", { hasText: "Taux de marge sur coûts connus" })).toContainText("23,6 %")
  await moduleButton(page, "Data Science").click()
  await page.locator("aside").getByRole("button", { name: "Opérations & simulations", exact: true }).click()
  await workspace(page).getByRole("tab", { name: "Rentabilité & scénarios", exact: true }).click()
  const table = workspace(page).locator('[data-ds-table="rentabilite-clients"]')
  await expect(table.getByRole("button", { name: /^Taux de marque/ })).toBeVisible()
  await expect(table.getByRole("button", { name: /^Taux de marge/ })).toHaveCount(0)
  await expect(table.getByRole("button", { name: /^Marge si prix \+3 % \(volume constant\)/ })).toBeVisible()
})

test("an unknown agency and an invalid period are named as such, not as an HTTP status", async ({ page }) => {
  await mockBackend(page)
  let mode: "agency" | "period" | "ok" = "agency"
  await page.route(api("/analytics/overview"), (route) => {
    if (mode === "ok") return route.fallback()
    // The two bodies are those of the server (audits BI-27 and AG-02).
    return mode === "agency"
      ? route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "AGENCY_NOT_FOUND", message: "Agence inconnue dans la source de données" } }) })
      : route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: { formErrors: ["Période invalide"], fieldErrors: {} } } }) })
  })
  await page.goto("/suite")
  await connect(page)
  const issue = page.locator("[data-session-issue]")
  await expect(issue).toHaveAttribute("data-session-code", "AGENCY_NOT_FOUND")
  await expect(issue).toHaveAttribute("aria-label", "Agence inconnue")
  await expect(issue).toContainText("Agence inconnue : cette agence n'existe pas dans la source de données")
  await expect(issue).not.toContainText("HTTP 404")
  // No figure is shown for a scope the server refused.
  await expect(page.locator('[data-suite-kpi="revenue"] .suite-value-a strong')).toHaveText("N/D")
  mode = "period"
  await issue.getByRole("button", { name: "Réessayer", exact: true }).click()
  await expect(issue).toHaveAttribute("data-session-code", "INVALID_PERIOD")
  await expect(issue).toHaveAttribute("aria-label", "Période invalide")
  await expect(issue).toContainText("Période invalide : la date de début doit précéder la date de fin")
  await expect(issue).not.toContainText("HTTP 400")
  mode = "ok"
  await issue.getByRole("button", { name: "Réessayer", exact: true }).click()
  await expect(page.locator("[data-session-issue]")).toHaveCount(0)
  await expect(page.locator('[data-suite-kpi="revenue"] .suite-value-a strong')).toHaveText("52,70 M TND")
})

test("a commercial profile is offered only the pages and the agents of its role, and does not request the others", async ({ page }) => {
  const calls = await mockBackend(page)
  await page.route(api("/platform/context"), (route) =>
    route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        contractVersion: "1.0", generatedAt: fixture.generatedAt,
        principal: { id: "commercial-sfax", organizationId: "demo-fictive", role: "commercial", agencies: ["Sfax"] },
        permissions: ["analytics.bi.read", "agentic.read"],
        platforms: { bi: { status: "available" }, dataScience: { status: "forbidden", modelServingVerified: false }, agentic: { status: "available", executionMode: "read_only" } },
      }),
    }))
  await page.route(api("/api/v1/me"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "commercial-sfax", name: "Commercial Sfax", role: "commercial", agencies: ["Sfax"], organizationId: "demo-fictive", organization: { id: "demo-fictive", name: "Négoce Démo SARL", isSynthetic: true } }) }))
  await page.goto("/")
  const nav = page.getByRole("navigation", { name: "Navigation principale" })
  // Without a session the demo shows every entry.
  await expect(nav.getByRole("button", { name: "AI Director", exact: true })).toBeVisible()
  await nav.getByRole("button", { name: "Plateformes BI / DS", exact: true }).click()
  await page.getByRole("button", { name: "Connecter la session sandbox" }).click()
  await expect(page.locator("[data-session-user]")).toContainText("Commercial Sfax")
  for (const hidden of ["Centre d’actions", "AI Director", "Décisions et approbations", "Administration", "Historique & audit"])
    await expect(nav.getByRole("button", { name: hidden, exact: true }), hidden).toHaveCount(0)
  for (const shown of ["Vue d'ensemble", "Centre de missions", "Mes agents", "Notifications", "Reporting Center", "Paramètres"])
    await expect(nav.getByRole("button", { name: shown, exact: true }), shown).toBeVisible()
  // Only the specialist of the role is offered.
  await nav.getByRole("button", { name: "Mes agents", exact: true }).click()
  await expect(page.locator(".agent-card")).toHaveCount(1)
  await expect(page.locator(".agent-card")).toContainText("Revenue Growth")
  await nav.getByRole("button", { name: "Vue d'ensemble", exact: true }).click()
  await expect(page.locator(".aw-overview")).toBeVisible()
  // The routes the server reserves to reviewers and administrators are not requested at all.
  const requested = calls.map((c) => new URL(c.url).pathname)
  for (const reserved of ["/workspace/approvals", "/workspace/signals", "/api/v1/administration", "/financial-strategy/", "/supply-chain/", "/business-strategy/", "/ai-director/"])
    expect(requested.filter((p) => p.includes(reserved)), reserved).toEqual([])
  expect(requested.some((p) => p.includes("/workspace/missions"))).toBe(true)
})

test("the Agentic module has the four V1 entries with their tabs, and every page uses the suite palette", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await moduleButton(page, "Agentic AI").click()
  const nav = page.getByRole("navigation", { name: "Navigation principale" })
  const places: [string, string[]][] = [
    ["Centre de pilotage", ["Vue d’ensemble", "Mes agents", "Plateformes & connexions"]],
    ["Assistant métier", ["AI Director", "Revenue Growth", "Financial Strategy", "Supply Chain", "Business Strategy", "Laboratoire de décision"]],
    ["Actions & validations", ["Centre de missions", "Approbations", "Notifications", "Centre d’actions"]],
    ["Historique & audit", []],
  ]
  const main = page.locator("main")
  for (const [group, tabs] of places) {
    await nav.getByRole("button", { name: group, exact: true }).click()
    await expect(page.getByRole("heading", { level: 1, name: group, exact: true })).toBeVisible()
    const list = main.getByRole("tablist", { name: group, exact: true }).getByRole("tab")
    await expect(list).toHaveText(tabs)
    for (const tab of tabs) {
      await list.filter({ hasText: tab }).click()
      await expect(list.filter({ hasText: tab })).toHaveAttribute("aria-selected", "true")
      await expect(nav.getByRole("button", { name: group, exact: true })).toHaveClass(/active/)
      await expect(main.locator("[data-suite-strip]")).toContainText("Aucune écriture dans l’ERP")
      // The blue of the legacy portal never shows on a primary button of the suite.
      for (const color of await main.locator(".action-primary,.aw-primary,.p2-primary").evaluateAll(nodes => nodes.filter(node => !node.matches(":hover")).map(node => getComputedStyle(node).backgroundColor)))
        expect(color, group + " / " + tab).toBe("rgb(44, 101, 144)")
    }
  }
  // These pages are tabs here: the common tools do not repeat them.
  await expect(nav.getByRole("button", { name: "Connexions BI / Data Science", exact: true })).toHaveCount(0)
  await expect(nav.getByRole("button", { name: "Historique & audit", exact: true })).toHaveCount(1)
})

test("tabs are reached with the arrow keys, and a dialog closes on Escape and gives the focus back", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  await connect(page)
  await expect(page.locator(".suite-provenance")).toBeVisible()
  const tabs = page.getByRole("tablist", { name: "Analyses du domaine" }).getByRole("tab")
  await expect(tabs).toHaveText(["Synthèse générale", "Rentabilité", "Créances", "Encaissements", "Qualité & couverture"])
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true")
  // One tab stop for the whole list: the selected tab; the arrows move and select, and wrap around.
  await expect(tabs.nth(0)).toHaveAttribute("tabindex", "0")
  await expect(tabs.nth(1)).toHaveAttribute("tabindex", "-1")
  await tabs.nth(0).focus()
  await page.keyboard.press("ArrowRight")
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true")
  await expect(tabs.nth(1)).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowLeft")
  await expect(tabs.nth(4)).toHaveAttribute("aria-selected", "true")
  await expect(tabs.nth(4)).toBeFocused()
  await page.keyboard.press("Home")
  await expect(tabs.nth(0)).toBeFocused()
  await page.keyboard.press("End")
  await expect(tabs.nth(4)).toBeFocused()
  await page.keyboard.press("Home")
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true")

  // The detail of an indicator is a modal dialog: focus goes in, Tab stays in, Escape closes and returns to the opener.
  const tile = page.locator('[data-suite-kpi="revenue"]')
  await tile.focus()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute("aria-modal", "true")
  const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))
  expect(await inside()).toBe(true)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab")
    expect(await inside()).toBe(true)
  }
  await page.keyboard.press("Shift+Tab")
  expect(await inside()).toBe(true)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(tile).toBeFocused()

  // The same rules in Data Science.
  await moduleButton(page, "Data Science").click()
  const dsTabs = workspace(page).getByRole("tablist", { name: "Analyses Data Science" }).getByRole("tab")
  await dsTabs.nth(0).focus()
  await page.keyboard.press("ArrowRight")
  await expect(dsTabs.nth(1)).toHaveAttribute("aria-selected", "true")
  await expect(workspace(page)).toHaveAttribute("data-ds-view", "clients")
})

test("the mock-up is linked from the development server only", async ({ page }) => {
  await mockBackend(page)
  await page.goto("/suite")
  // This suite runs on the development server; the production build has neither the link nor the files.
  const link = page.locator("aside").getByRole("link", { name: "Maquette interactive" })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute("href", "/platform/suite-preview/")
})
