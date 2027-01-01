import { test, expect, type Page } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"

// A connected session must show what the server holds. The illustrative missions, decisions,
// alerts and audit rows of the disconnected demo are fiction and must not appear beside it.
const overview = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/overview-data-science.json"), "utf8"))
const DEMO_MARKERS = ["M-2026-014", "M-2026-012", "Notifications illustratives", "Suggestions illustratives", "exemples visuels", "Trace locale UI uniquement", "(démo)"]
const now = "2026-12-27T10:00:00.000Z"

type Server = { missions: unknown[]; approvals: unknown[]; notifications: unknown[]; signals: unknown[]; events: unknown[] | null; revenue?: (query: URLSearchParams) => unknown }

async function mockBackend(page: Page, server: Server) {
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url())
    const ok = (value: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(value) })
    if (url.pathname.endsWith("/auth/dev-session")) return ok({ token: "test-live" })
    if (url.pathname.endsWith("/platform/context"))
      return ok({
        contractVersion: "1.0",
        generatedAt: now,
        principal: { id: "admin-qa", organizationId: "demo-fictive", role: "admin", agencies: "*" },
        permissions: ["analytics.bi.read", "analytics.ds.read", "agentic.read"],
        platforms: { bi: { status: "available" }, dataScience: { status: "available", modelServingVerified: false }, agentic: { status: "available", executionMode: "read_only" } },
      })
    if (url.pathname.endsWith("/analytics/overview")) return ok(overview)
    if (url.pathname.endsWith("/revenue-growth/opportunities") && server.revenue) return ok(server.revenue(url.searchParams))
    if (url.pathname.endsWith("/workspace/missions")) return ok({ missions: server.missions })
    if (url.pathname.endsWith("/workspace/approvals")) return ok({ approvals: server.approvals })
    if (url.pathname.endsWith("/workspace/notifications")) return ok({ notifications: server.notifications, unread: server.notifications.length })
    if (url.pathname.endsWith("/workspace/signals")) return ok({ signals: server.signals, channelAvailability: [] })
    if (url.pathname.endsWith("/workspace/status")) return ok({ persistence: "postgres", llmConfigured: false, llmProvider: "unconfigured" })
    if (url.pathname.endsWith("/api/v1/administration"))
      return server.events ? ok({ events: server.events, users: [], roles: [] }) : route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "FORBIDDEN" } }) })
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Not mocked" } }) })
  })
}

/** The Agentic module has four menu entries; the pages are their tabs. */
const PLACES: Record<string, [group: string, tab?: string]> = {
  "AI Director": ["Assistant métier", "AI Director"],
  "Mes agents": ["Centre de pilotage", "Mes agents"],
  "Historique & audit": ["Historique & audit"],
}
async function open(page: Page, name: string) {
  const [group, tab] = PLACES[name]
  await page.locator("aside").getByRole("button", { name: group, exact: true }).click()
  if (tab) await page.locator("main").getByRole("tab", { name: tab, exact: true }).click()
}
async function connectToAgentic(page: Page) {
  await page.goto("/suite?connect=sandbox")
  await expect(page.getByRole("button", { name: "Déconnecter", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Agentic AI", exact: true }).click()
}
const main = (page: Page) => page.locator("main")

test("an empty server shows zeros and empty states, never the demo missions", async ({ page }) => {
  await mockBackend(page, { missions: [], approvals: [], notifications: [], signals: [], events: [] })
  await connectToAgentic(page)

  await open(page, "AI Director")
  await expect(main(page).getByText("Aucune mission enregistrée. Créez-en une")).toBeVisible()
  await expect(main(page).getByText("Aucune approbation en attente sur le serveur.")).toBeVisible()
  const missions = main(page).locator(".stat-card", { hasText: "Missions enregistrées" })
  await expect(missions.locator("strong")).toHaveText("0")
  for (const marker of DEMO_MARKERS) await expect(main(page).getByText(marker)).toHaveCount(0)

  await open(page, "Mes agents")
  await expect(main(page).getByText("Aucune notification enregistrée sur le serveur.")).toBeVisible()
  await expect(main(page).locator(".stat-card", { hasText: "Signaux ouverts" }).locator("strong")).toHaveText("0")
  for (const marker of DEMO_MARKERS) await expect(main(page).getByText(marker)).toHaveCount(0)

  await open(page, "Historique & audit")
  await expect(main(page).getByText("Aucun événement journalisé pour cette organisation.")).toBeVisible()
  for (const marker of DEMO_MARKERS) await expect(main(page).getByText(marker)).toHaveCount(0)
})

test("server missions, approvals, signals and audit events are the ones displayed", async ({ page }) => {
  await mockBackend(page, {
    missions: [{ id: "srv-1", agency: "Sfax", agent: "financial_strategy", title: "Examiner échéance FV-QA-0001", status: "awaiting_approval", createdAt: now, updatedAt: now }],
    approvals: [{ id: "apr-1", missionId: "srv-1", agency: "Sfax", agent: "financial_strategy", status: "pending", summary: "Relance à valider pour FV-QA-0001", createdAt: now }],
    notifications: [{ id: "n-1", agency: "Sfax", kind: "approval", title: "Approbation demandée", message: "Dossier srv-1 à revoir", createdAt: now, missionId: "srv-1" }],
    signals: [
      { id: "s-1", agency: "Sfax", severity: "high", title: "Créance échue", acknowledgedAt: null },
      { id: "s-2", agency: "Sfax", severity: "low", title: "Déjà traité", acknowledgedAt: now },
    ],
    events: [{ actorId: "admin-qa", action: "agent.mission_created", resourceType: "mission", resourceId: "srv-1", createdAt: now }],
  })
  await connectToAgentic(page)

  await open(page, "AI Director")
  await expect(main(page).locator('[data-live="missions"]')).toContainText("Examiner échéance FV-QA-0001")
  await expect(main(page).locator('[data-live="missions"]')).toContainText("En attente d'approbation")
  await expect(main(page).locator('[data-live="approvals"]')).toContainText("Relance à valider pour FV-QA-0001")
  await expect(main(page).locator(".stat-card", { hasText: "Missions enregistrées" }).locator("strong")).toHaveText("1")
  await expect(main(page).locator(".stat-card", { hasText: "Décisions en revue" }).locator("strong")).toHaveText("1")

  await open(page, "Mes agents")
  // Only the unacknowledged signal counts as open.
  await expect(main(page).locator(".stat-card", { hasText: "Signaux ouverts" }).locator("strong")).toHaveText("1")
  await expect(main(page).locator('[data-live="notifications"]')).toContainText("Approbation demandée")
  const finance = main(page).locator(".agent-card", { hasText: "Financial Strategy" })
  await expect(finance.locator(".agent-stat", { hasText: "Missions enregistrées" })).toContainText("1")
  await expect(main(page).locator(".agent-card", { hasText: "Revenue Growth" }).locator(".agent-stat", { hasText: "Missions enregistrées" })).toContainText("0")

  await open(page, "Historique & audit")
  await expect(main(page).locator('[data-live="audit"] tbody tr')).toHaveCount(1)
  await expect(main(page).locator('[data-live="audit"]')).toContainText("agent.mission_created")
})

test("a profile that may not read the audit trail is told so", async ({ page }) => {
  await mockBackend(page, { missions: [], approvals: [], notifications: [], signals: [], events: null })
  await connectToAgentic(page)
  await open(page, "Historique & audit")
  await expect(main(page).getByText("Le journal d'audit du serveur est réservé aux administrateurs.")).toBeVisible()
  await expect(main(page).locator(".stat-card", { hasText: "Événements journalisés" }).locator("strong")).toHaveText("—")
})

test("the disconnected demo keeps its illustrative content, labelled as such", async ({ page }) => {
  await page.goto("/suite")
  await page.getByRole("button", { name: "Agentic AI", exact: true }).click()
  await open(page, "Historique & audit")
  await expect(main(page).getByText("Trace locale UI uniquement")).toBeVisible()
  await expect(main(page).getByText("Mode démonstration.")).toBeVisible()
})

test("an empty Revenue Growth result on a short period says why", async ({ page }) => {
  // Same shape as the engine: when the earlier 90-day window does not fit in the selected
  // period it abstains from growth and decline, and reports the window it could not observe.
  const revenue = (query: URLSearchParams) => {
    const from = query.get("from")!
    const short = from === "2026-10-01"
    return {
      agent: "revenue_growth",
      status: "ok",
      executionMode: "read_only",
      snapshot: {
        asOf: overview.snapshot.asOf,
        source: overview.snapshot.source,
        scope: "*",
        period: { from, to: query.get("to") },
        current: short ? { from: "2026-10-01", to: "2026-10-20" } : { from: "2026-07-23", to: "2026-10-20" },
        previous: short ? { from: "2026-10-01", to: "2026-09-30" } : { from: "2026-04-24", to: "2026-07-22" },
      },
      analysis: {
        customersAnalyzed: 227, opportunitiesFound: short ? 0 : 12, returned: short ? 0 : 12,
        stableCustomers: short ? 0 : 7,
        byState: short ? { growing: 0, declining: 0, dormant: 0, new: 0 } : { growing: 5, declining: 4, dormant: 2, new: 1 },
      },
      thresholds: { windowDays: 90, dormantDays: 90, minChangePercent: 10, minChangeTnd: 0, status: "demonstration_values_not_validated" },
      opportunities: [],
      warnings: [],
    }
  }
  await mockBackend(page, { missions: [], approvals: [], notifications: [], signals: [], events: [], revenue })
  await connectToAgentic(page)
  // The default period follows the data cut-off; the short one is the quarter in progress.
  await page.getByRole("combobox", { name: "Période", exact: true }).selectOption("T4 2026")
  await expect(main(page).getByText("0 opportunités", { exact: true })).toBeVisible()
  await expect(main(page).getByText("Période trop courte pour comparer deux fenêtres de 90 jours")).toBeVisible()
  await page.getByLabel("Période", { exact: true }).selectOption("Historique 2025–2026")
  await expect(main(page).getByText("12 opportunités", { exact: true })).toBeVisible()
  await expect(main(page).getByText("5 en hausse, 4 en baisse (écart d'au moins 10 %), 2 inactifs, 1 nouveaux ; 7 stables.", { exact: false })).toBeVisible()
  await expect(main(page).getByText("Période trop courte pour comparer deux fenêtres de 90 jours")).toHaveCount(0)
})
