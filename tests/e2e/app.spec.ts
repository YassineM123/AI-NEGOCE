// End-to-end journeys against an isolated local stack (see playwright.config.ts): its own API on a
// throwaway copy of the seeded ERP database, and its own Vite dev server.
// The stamp is a valid ISO date (today), because the server picks "Mois en cours" by default on an
// unfiltered request and the screen must show a verifiable period no matter which day CI runs.
import fs from "node:fs"
import { expect, test, type Page } from "@playwright/test"

const today = new Date().toISOString().slice(0, 10)
const currentMonth = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date())

const digits = (s: string | null) => (s ?? "").replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")
const uniquePng = () => Buffer.concat([fs.readFileSync("fixtures/adverse/ocr/clean_invoice.png"), Buffer.from(`qa-${crypto.randomUUID()}`)])
const go = async (page: Page, label: string) => {
  await page.locator(".nav-item", { hasText: label }).first().click()
  await expect(page.locator(".topbar")).toContainText(label)
}
const ASSISTANT = "Assistant à règles"
/** Smart OCR never assumes an agency: an administrator must choose one before importing. */
const chooseAgency = async (page: Page, agency = "Tunis Centre") => {
  const select = page.getByLabel("Agence du document")
  await expect(select.locator("option", { hasText: agency })).toBeAttached()
  await select.selectOption(agency)
}
const openSmartOcr = async (page: Page) => {
  await go(page, "Smart OCR")
  await chooseAgency(page)
}

let consoleErrors: string[] = []
let failedRequests: string[] = []
test.beforeEach(async ({ page }) => {
  consoleErrors = []
  failedRequests = []
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()))
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`))
  page.on("requestfailed", (r) => failedRequests.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`))
  page.on("response", (r) => r.status() >= 500 && failedRequests.push(`${r.status()} ${r.url()}`))
  await page.goto("/")
})

test("dashboard loads without console errors or failed requests", async ({ page }) => {
  await expect(page.locator(".topbar")).toContainText("Tableau de bord")
  await page.waitForLoadState("networkidle")
  expect(consoleErrors).toEqual([])
  expect(failedRequests).toEqual([])
})

test("sidebar navigation reaches every module", async ({ page }) => {
  for (const label of ["Ventes", "Achats", "Stocks", "Finance", "Smart OCR", "BI 360", ASSISTANT, "Paramètres", "Tableau de bord"]) await go(page, label)
  expect(consoleErrors).toEqual([])
})

test.describe("BI 360", () => {
  // The redesigned BI 360 uses API-fed .bi-kpi-card widgets, not the retired
  // .stat-card/.stat-value elements. Assert against the actual authorized
  // cockpit API payload rather than an old fixture's hard-coded KPI figures.
  const revenueCard = (page: Page) => page.locator(".bi-kpi-grid .bi-kpi-card").first()
  const filter = (page: Page, name: "Période" | "Agence") =>
    page.locator(".bi-filter-group", { hasText: name }).locator("select.bi-select")
  const apiResponse = (page: Page, wanted: { period?: string; agency?: string } = {}) =>
    page.waitForResponse((response) => {
      if (response.status() !== 200 || !response.url().includes("/api/v1/bi/360/cockpit")) return false
      const query = new URL(response.url()).searchParams
      return (!wanted.period || query.get("period") === wanted.period) &&
        (!wanted.agency || query.get("agency") === wanted.agency)
    }, { timeout: 15000 })
  const assertRevenue = async (page: Page, response: Awaited<ReturnType<typeof apiResponse>>) => {
    const data = await response.json() as {
      period: string
      range: { from: string; to: string }
      kpis: { revenueHt: { label: string; value: number } }
    }
    const card = revenueCard(page)
    await expect(card).toBeVisible()
    await expect(card.locator(".bi-kpi-title")).toHaveText(data.kpis.revenueHt.label)
    await expect.poll(async () => digits(await card.locator(".bi-kpi-value").textContent()), {
      timeout: 15000,
    }).toBe(data.kpis.revenueHt.value.toFixed(3))
    return data
  }
  test("KPIs come from the authorized API and agency filter refetches", async ({ page }) => {
    const first = apiResponse(page, { period: "year", agency: "all" })
    await go(page, "BI 360")
    await assertRevenue(page, await first)
    const month = apiResponse(page, { period: "month", agency: "all" })
    await filter(page, "Période").selectOption("month")
    await assertRevenue(page, await month)
    const all = apiResponse(page, { period: "all", agency: "all" })
    await filter(page, "Période").selectOption("all")
    await assertRevenue(page, await all)
    const sfax = apiResponse(page, { period: "all", agency: "Sfax" })
    await filter(page, "Agence").selectOption("Sfax")
    await assertRevenue(page, await sfax)
  })
  test("period filters produce the exact server-calculated KPIs", async ({ page }) => {
    const initial = apiResponse(page)
    await go(page, "BI 360")
    await assertRevenue(page, await initial)
    const quarter = apiResponse(page, { period: "quarter" })
    await filter(page, "Période").selectOption("quarter")
    const quarterData = await assertRevenue(page, await quarter)
    expect(quarterData.period).toBe("quarter")
    const full = apiResponse(page, { period: "all" })
    await filter(page, "Période").selectOption("all")
    const allData = await assertRevenue(page, await full)
    expect(allData.period).toBe("all")
    expect(allData.range).not.toEqual(quarterData.range)
  })
  test("KPI widgets show the source values and do not claim fictional real-time freshness", async ({ page }) => {
    const response = apiResponse(page)
    await go(page, "BI 360")
    const data = await assertRevenue(page, await response)
    await expect(page.locator(".bi-kpi-grid .bi-kpi-card")).toHaveCount(12)
    await expect(page.locator(".bi-header-title")).not.toContainText("15/10/2026")
    await expect(page.locator(".bi-header-title")).not.toContainText("Temps Réel ERP")
    expect(Number.isFinite(data.kpis.revenueHt.value)).toBe(true)
  })

  test("every BI 360 KPI exposes a hover analysis and a detailed click dialog", async ({ page, hasTouch }) => {
    await go(page, "BI 360")
    const verifyCards = async (expected: number) => {
      const cards = page.locator(".bi-kpi-insight")
      await expect(cards).toHaveCount(expected, { timeout: 15000 })
      const first = cards.first()
      await expect(first).toBeVisible()
      if (hasTouch) {
        // A touch screen has no hover, and the phone layout hides the hover panel by design
        // (bi-360.css, max-width 600px): the analysis is reached by tapping the card.
        await first.tap()
      } else {
        await first.hover()
        await expect(first.locator(".bi-kpi-hover-analysis")).toBeVisible()
        await expect(first.locator(".bi-kpi-hover-analysis")).toContainText("Analyse rapide")
        await first.click()
      }
      const dialog = page.getByRole("dialog")
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole("heading", { name: "Analyse" })).toBeVisible()
      await expect(dialog.getByRole("heading", { name: "Calcul de l’indicateur" })).toBeVisible()
      await expect(dialog.getByRole("heading", { name: "Comparaison" })).toBeVisible()
      await expect(dialog.getByRole("heading", { name: "Informations associées" })).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(dialog).toBeHidden()
    }
    await verifyCards(12)
    for (const [tab,count] of [["Ventes & Clients",4],["Rentabilité & Marges",4],["Achats & Fournisseurs",4],["Stocks & Appro",4],["Finances & Créances",4],["Prévisions & Simulations",3]] as const) {
      await page.locator(".bi-tab-btn",{hasText:tab}).click()
      await verifyCards(count)
    }
    await page.locator(".bi-tab-btn",{hasText:"Cockpit Direction"}).click()
    const keyboardCard=page.locator(".bi-kpi-insight").first()
    await keyboardCard.focus()
    await keyboardCard.press("Enter")
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toBeHidden()
  })

  test("CSV and JSON exports are downloaded with the authenticated session", async ({ page }) => {
    const response = apiResponse(page)
    await go(page, "BI 360")
    const data = await assertRevenue(page, await response)
    const csvDownloaded = page.waitForEvent("download", { timeout: 15000 })
    const csvApi = page.waitForResponse((r) =>
      r.url().includes("/api/v1/bi/360/export") &&
      new URL(r.url()).searchParams.get("format") === "csv", { timeout: 15000 })
    await page.getByRole("button", { name: "Export CSV" }).click()
    const [csvFile, csvResponse] = await Promise.all([csvDownloaded, csvApi])
    expect(csvResponse.status()).toBe(200)
    expect(csvResponse.request().headers().authorization).toMatch(/^Bearer /)
    const csv = fs.readFileSync(await csvFile.path(), "utf8")
    expect(csv).toContain(`"${data.kpis.revenueHt.label}";"${data.kpis.revenueHt.value}"`)
    const jsonDownloaded = page.waitForEvent("download", { timeout: 15000 })
    const jsonApi = page.waitForResponse((r) =>
      r.url().includes("/api/v1/bi/360/export") &&
      new URL(r.url()).searchParams.get("format") === "json", { timeout: 15000 })
    await page.getByRole("button", { name: "Export JSON" }).click()
    const [jsonFile, jsonResponse] = await Promise.all([jsonDownloaded, jsonApi])
    expect(jsonResponse.status()).toBe(200)
    const report = JSON.parse(fs.readFileSync(await jsonFile.path(), "utf8")) as {
      cockpit: { kpis: { revenueHt: { value: number } } }
    }
    expect(report.cockpit.kpis.revenueHt.value).toBe(data.kpis.revenueHt.value)
  })
})

test.describe("Smart OCR", () => {
  test("the protected original is fetched with the session and rendered", async ({ page }) => {
    const name = `viewer-${crypto.randomUUID().slice(0, 8)}.png`
    await openSmartOcr(page)
    const fileResponse = page.waitForResponse(
      (response) =>
        /\/api\/v1\/documents\/[0-9a-f-]+\/file$/.test(response.url()) &&
        response.request().method() === "GET",
    )
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: uniquePng() })
    expect((await fileResponse).status()).toBe(200)
    const preview = page.locator(".so-viewer-frame img")
    await expect(preview).toBeVisible()
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
    await expect(page.locator(".so-viewer").getByRole("link", { name: "Ouvrir" })).toHaveAttribute("href", /^blob:/)
  })

  test("upload a real invoice image: stored, fields left empty, no ERP success claimed", async ({ page }) => {
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name: "facture.png", mimeType: "image/png", buffer: uniquePng() })
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    await expect(page.getByText(/Soumission ERP : non effectuée/)).toBeVisible()
    await expect(page.locator("body")).not.toContainText("importée avec succès")
  })
  test("missing OCR coordinates never enable source navigation", async ({ page }) => {
    await page.route("**/api/v1/documents", async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "11111111-1111-4111-8111-111111111111",
          filename: "sans-coordonnees.png",
          mimeType: "image/png",
          size: 128,
          status: "needs_review",
          extraction: {
            fields: { invoiceNumber: "TEST-SANS-COORDONNEES" },
            missingFields: ["lines"],
            provider: "fixture-contract",
            confidence: null,
          },
          erpSubmission: { status: "not_submitted", adapter: "none" },
        }),
      })
    })
    await page.route("**/api/v1/documents/11111111-1111-4111-8111-111111111111/file", (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: uniquePng() }),
    )
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name: "sans-coordonnees.png", mimeType: "image/png", buffer: uniquePng() })
    const source = page.getByRole("button", { name: "Voir dans le document" })
    await expect(source).toBeDisabled()
    await expect(source).toHaveAttribute("title", "Coordonnées source non fournies")
  })

  test("reduced motion keeps the workspace usable and suppresses long animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await go(page, "Smart OCR")
    const button = page.getByRole("button", { name: "Sélectionner un fichier" })
    await expect(button).toBeVisible()
    const duration = await button.evaluate((element) =>
      Math.max(
        ...getComputedStyle(element)
          .transitionDuration.split(",")
          .map((value) => Number.parseFloat(value) * (value.includes("ms") ? 1 : 1000)),
      ),
    )
    expect(duration).toBeLessThanOrEqual(1)
  })

  test("a duplicate upload opens the existing document", async ({ page }) => {
    await openSmartOcr(page)
    const file = { name: "dup.png", mimeType: "image/png", buffer: uniquePng() }
    await page.locator('input[type="file"]').setInputFiles(file)
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    await page.getByRole("button", { name: "Importer un autre document" }).click()
    await page.locator('input[type="file"]').setInputFiles(file)
    await expect(page.locator(".duplicate-notice")).toContainText(/document existant a été ouvert/)
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    await expect(page.locator(".warning-box")).toHaveCount(0)
  })
  test("a forged image is refused with a visible message", async ({ page }) => {
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: fs.readFileSync("fixtures/adverse/upload/fake_image.png") })
    await expect(page.locator(".warning-box")).toContainText("Import refusé")
  })
  test("the history lists real imports and never the refused upload", async ({ page }) => {
    const name = `historique-${crypto.randomUUID().slice(0, 8)}.png`
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: uniquePng() })
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    await go(page, "Smart OCR")
    await page.getByRole("button", { name: "Historique" }).first().click()
    await expect(page.locator("table")).toContainText(name)
    await page.getByRole("button", { name: "Ouvrir" }).first().click()
    await expect(page.locator(".modal")).toContainText(name)
    await page.locator(".modal").getByRole("button", { name: "Fermer", exact: true }).click()
    await expect(page.locator("table")).not.toContainText("fake.png")
  })
  test("keyboard navigation and document dialog remain accessible", async ({ page }) => {
    const name = `accessible-${crypto.randomUUID().slice(0, 8)}.png`
    await openSmartOcr(page)
    const tablist = page.getByRole("tablist", { name: "Étapes Smart OCR" })
    const importTab = tablist.getByRole("tab", { name: /Importer/ })
    await expect(importTab).toHaveAttribute("aria-selected", "true")
    await importTab.press("ArrowRight")
    await expect(tablist.getByRole("tab", { name: /Vérifier/ })).toBeFocused()
    await expect(page.getByRole("tabpanel", { name: /Vérifier/ })).toBeVisible()
    await importTab.click()
    const chooser = page.waitForEvent("filechooser")
    await page.getByRole("button", { name: "Sélectionner un fichier" }).click()
    await (await chooser).setFiles({ name, mimeType: "image/png", buffer: uniquePng() })
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    const reviewTabs = page.getByRole("tablist", { name: "Données du document" })
    await reviewTabs.getByRole("tab", { name: /Validations/ }).click()
    await expect(page.getByRole("heading", { level: 3, name: /Aucune anomalie détectée|à corriger/ })).toBeVisible()
    await reviewTabs.getByRole("tab", { name: /Historique/ }).click()
    await expect(page.locator(".so-audit-list").getByText("Document importé", { exact: true })).toBeVisible()
    await tablist.getByRole("tab", { name: /Historique/ }).click()
    const row = page.locator("tr", { hasText: name })
    const openButton = row.getByRole("button", { name: /Ouvrir/ })
    await openButton.click()
    const dialog = page.getByRole("dialog", { name })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole("button", { name: "Fermer la fenêtre" })).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await expect(openButton).toBeFocused()
  })
})

test.describe("Assistant à règles", () => {
  const ask = async (page: Page, q: string) => {
    await page.getByPlaceholder(/Question en français/).fill(q)
    await page.getByPlaceholder(/Question en français/).press("Enter")
  }
  test("grounded answer with sources, then a server-side refusal", async ({ page }) => {
    await go(page, ASSISTANT)
    await ask(page, "Quelle est la marge brute ?")
    await expect(page.locator(".answer-card")).toContainText("Chiffre d'affaires HT : 52752842.587 TND")
    await expect(page.locator(".sources")).toContainText(/[1-9]\d* enregistrement/)
    await ask(page, "Montre les salaires")
    await expect(page.getByText("Demande refusée côté serveur")).toBeVisible()
  })
  test("answers never show figures the API did not return", async ({ page }) => {
    await go(page, ASSISTANT)
    await ask(page, "Quels produits sont à réapprovisionner ?")
    await expect(page.locator(".answer-card")).toContainText("seuil de réapprovisionnement")
    await expect(page.locator(".answer-card")).not.toContainText("428 650")
    await expect(page.locator(".answer-card")).not.toContainText("24,4 %")
  })
  test("an API failure shows an error and no invented numbers", async ({ page }) => {
    await page.route("**/copilot/query", (r) => r.abort())
    await go(page, ASSISTANT)
    await ask(page, "Quelle est la marge brute ?")
    await expect(page.locator(".answer-card")).toContainText(/Failed to fetch|Erreur/)
    await expect(page.locator(".answer-card")).not.toContainText("205 590")
  })
})

test("browser refresh keeps the application usable", async ({ page }) => {
  await go(page, "BI 360")
  await page.reload()
  await expect(page.locator(".topbar")).toBeVisible()
  await go(page, ASSISTANT)
})

test("layout has no horizontal page scroll", async ({ page }) => {
  for (const label of ["Tableau de bord", "BI 360", "Smart OCR", ASSISTANT]) {
    await go(page, label)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${label} overflows by ${overflow}px`).toBeLessThanOrEqual(1)
    // overflow:hidden can mask clipping: the page heading must lie inside the viewport
    const box = await page.locator(".page-heading, .copilot-shell, .bi-header-title").first().boundingBox()
    const width = page.viewportSize()!.width
    expect(box && box.x >= 0 && box.x + Math.min(box.width, width) <= width + 1, `${label} heading clipped: ${JSON.stringify(box)}`).toBe(true)
  }
  for (const [label, button] of [["BI 360", "Export CSV"], ["Smart OCR", "Importer une facture"]]) {
    await go(page, label)
    const b = await page.getByRole("button", { name: button }).first().boundingBox()
    expect(b && b.x >= 0 && b.x + b.width <= page.viewportSize()!.width + 1, `${button} outside viewport: ${JSON.stringify(b)}`).toBe(true)
  }
})

test("accessibility basics", async ({ page }) => {
  const lang = await page.evaluate(() => document.documentElement.lang)
  expect(lang).toMatch(/^[a-z]{2}(-[A-Z]{2})?$/)
  for (const label of ["Tableau de bord", "BI 360", ASSISTANT]) {
    await go(page, label)
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll("button")].filter((b) => !(b.textContent?.trim() || b.getAttribute("aria-label") || b.getAttribute("title"))).length,
    )
    expect(unnamed, `${label}: buttons without accessible name`).toBe(0)
    expect(await page.locator("h1").count()).toBeGreaterThan(0)
  }
})

test.describe("environment labels", () => {
  test("the shell shows the session organization and states that data is fictitious", async ({ page }) => {
    await expect(page.locator(".demo-pill")).toHaveText(/Environnement de démonstration — Données fictives/)
    await expect(page.locator(".company-select")).toContainText("Organisation de démonstration")
    await expect(page.locator(".user-card")).toContainText("Administrateur")
    const body = await page.locator("body").innerText()
    expect(body).not.toMatch(/CARTHAGE|Sonia|Ben Amor/i)
  })
  test("settings show no invented legal identity and the real, unverified financial rules", async ({ page }) => {
    await go(page, "Paramètres")
    const content = page.locator(".settings-content")
    await expect(content).not.toContainText(/9876543|B24185672019|\+216|carthage/i)
    await expect(page.getByRole("button", { name: "Enregistrement non disponible" })).toBeDisabled()
    await page.locator(".settings-nav button", { hasText: "Taxes & comptabilité" }).click()
    await expect(content).toContainText("Non vérifiées")
    await expect(content).toContainText("non vérifiées par un expert-comptable")
    await page.locator(".settings-nav button", { hasText: "Intégrations" }).click()
    await expect(content).toContainText("Non configuré")
  })
})

// Audit 2026-12-30: the 8443 application follows the hardened API (roles, four-eyes approval,
// export modules, error envelopes) and no longer shows values or capabilities it does not have.
test.describe("audit corrections", () => {
  const switchIdentity = async (page: Page, identity: string, name: RegExp) => {
    await page.getByLabel("Identité de test (développement)").selectOption(identity)
    await expect(page.locator(".user-card")).toContainText(name)
  }
  // The development identity switch is hidden on narrow screens.
  const desktopOnly = () => test.skip(test.info().project.name !== "desktop", "identity switch is a desktop development tool")

  test("BI 360 export is offered only for the tabs the export route knows", async ({ page }) => {
    await go(page, "BI 360")
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeEnabled()
    await page.locator(".bi-tab-btn", { hasText: "Diagnostics" }).click()
    const csv = page.getByRole("button", { name: "Export CSV" })
    await expect(csv).toBeDisabled()
    await expect(csv).toHaveAttribute("title", "Export non disponible pour cet onglet")
    await expect(page.getByRole("button", { name: "Export JSON" })).toBeDisabled()
    await expect(page.getByRole("note")).toHaveText("Export non disponible pour cet onglet")
  })

  test("a commercial profile is not offered the BI tabs its role cannot read", async ({ page }) => {
    desktopOnly()
    await go(page, "BI 360")
    await expect(page.locator(".bi-tab-btn", { hasText: "Rentabilité & Marges" })).toBeVisible()
    await switchIdentity(page, "commercial-tunis", /Commercial/)
    await go(page, "BI 360")
    await expect(page.locator(".bi-tab-btn", { hasText: "Ventes & Clients" })).toBeVisible()
    for (const hidden of ["Rentabilité & Marges", "Achats & Fournisseurs", "Finances & Créances"])
      await expect(page.locator(".bi-tab-btn", { hasText: hidden })).toHaveCount(0)
    // The server remains the authority: a refused export is explained, not shown as a crash.
    const refused = page.waitForResponse((r) => r.url().includes("/api/v1/bi/360/export"))
    await page.locator(".bi-tab-btn", { hasText: "Ventes & Clients" }).click()
    await page.route("**/api/v1/bi/360/export**", (route) => {
      const url = new URL(route.request().url())
      url.searchParams.set("module", "finance")
      return route.continue({ url: url.toString() })
    })
    await page.getByRole("button", { name: "Export CSV" }).click()
    expect((await refused).status()).toBe(403)
    await expect(page.locator(".bi-container").first()).toContainText("Export refusé : votre rôle ne donne pas accès aux données finance")
  })

  test("a rate-limited or invalid request is explained in French", async ({ page }) => {
    await page.route("**/api/v1/bi/360/cockpit**", (route) =>
      route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: { code: "RATE_LIMITED", message: "Trop de requêtes : réessayez dans une minute" } }) }),
    )
    await go(page, "BI 360")
    await expect(page.locator(".bi-container").first()).toContainText("Trop de requêtes envoyées en peu de temps : patientez une minute")
    await page.unroute("**/api/v1/bi/360/cockpit**")
    await page.route("**/api/v1/bi/360/cockpit**", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "AGENCY_NOT_FOUND", message: "Agence inconnue dans la source de données" } }) }),
    )
    await page.locator(".bi-btn-reset").click()
    await page.locator(".bi-filter-group", { hasText: "Période" }).locator("select.bi-select").selectOption("all")
    await expect(page.locator(".bi-container").first()).toContainText("Agence inconnue dans la source de données : choisissez une agence de la liste")
  })

  test("the assistant is presented as rule-based and only suggests supported French questions", async ({ page }) => {
    await go(page, ASSISTANT)
    await expect(page.locator(".ai-status")).toHaveText(/Assistant à règles \(réponses déterministes\)/)
    await expect(page.locator(".copilot-shell")).not.toContainText(/Derja|العربية|AI Copilot|Streaming SSE/)
    const prompts = page.locator(".prompt-grid button")
    await expect(prompts).toHaveCount(4)
    await prompts.filter({ hasText: "Compare les agences" }).click()
    await expect(page.locator(".answer-card").last()).toContainText("Comparaison sur")
    await expect(page.locator(".answer-card").last()).not.toContainText("Question non prise en charge")
    // Every follow-up offered after an answer is a question the router answers.
    const followup = page.locator(".followups button").first()
    const question = (await followup.innerText()).trim()
    await followup.click()
    await expect(page.locator(".user-bubble").last()).toHaveText(question)
    await expect(page.locator(".answer-card").last()).toContainText("Périmètre :")
    await expect(page.locator(".answer-card").last()).not.toContainText("Question non prise en charge")
  })

  test("a causal question gets figures and an explicit absence of causal analysis", async ({ page }) => {
    await go(page, ASSISTANT)
    await page.getByPlaceholder(/Question en français/).fill("Pourquoi notre marge a-t-elle baissé en février ?")
    await page.getByPlaceholder(/Question en français/).press("Enter")
    const answer = page.locator(".answer-card").last()
    await expect(answer).toContainText("Aucune explication causale n'est calculée")
    await expect(answer).toContainText("« février ») n'est pas interprétée")
    await expect(answer).not.toContainText(/mix produit|impact direct/)
  })

  test("Smart OCR asks for the agency and never assumes one", async ({ page }) => {
    await go(page, "Smart OCR")
    await expect(page.getByLabel("Agence du document")).toHaveValue("")
    let posted = false
    page.on("request", (r) => { if (r.method() === "POST" && /\/api\/v1\/documents$/.test(r.url())) posted = true })
    await page.locator('input[type="file"]').setInputFiles({ name: "sans-agence.png", mimeType: "image/png", buffer: uniquePng() })
    await expect(page.locator(".warning-box")).toContainText("Choisissez l’agence du document avant de l’importer")
    expect(posted).toBe(false)
    await chooseAgency(page, "Sfax")
    const name = `sfax-${crypto.randomUUID().slice(0, 8)}.png`
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: uniquePng() })
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    expect(posted).toBe(true)
    // The stored document carries the agency that was chosen, not a default one.
    await page.getByRole("button", { name: "Historique" }).first().click()
    await expect(page.locator("tr", { hasText: name })).toContainText("Sfax")
    await expect(page.locator("tr", { hasText: name })).not.toContainText("Tunis Centre")
  })

  test("the uploader is told why approval is locked; a second identity is not", async ({ page }) => {
    desktopOnly()
    const name = `quatre-yeux-${crypto.randomUUID().slice(0, 8)}.png`
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: uniquePng() })
    await expect(page.getByText("Révision humaine requise")).toBeVisible()
    await expect(page.getByTestId("self-approval-note")).toContainText("Validation par une seconde personne requise — le déposant ne peut pas approuver son propre document")
    await expect(page.getByRole("button", { name: "Approuver" })).toBeDisabled()
    await expect(page.getByRole("button", { name: "Approuver" })).toHaveAttribute("title", /seconde personne requise/)
    // Unread fields are listed as such, in French, and nothing is filled in for them.
    await expect(page.locator(".so-review-aside").first()).toContainText(/Numéro de facture — non lu/)
    // An unread field can be typed in, with a reason; the correction is kept in the history (UX-07).
    await page.getByRole("button", { name: "Corriger les champs" }).click()
    await expect(page.getByLabel("Numéro de facture")).toHaveValue("")
    const save = page.getByRole("button", { name: /Enregistrer la correction/ })
    await page.getByLabel("Numéro de facture").fill("F-SAISIE-1")
    await expect(save).toBeDisabled()
    await page.getByLabel(/Motif de la correction/).fill("Illisible sur le scan")
    await save.click()
    await expect(page.locator(".so-fields")).toContainText("F-SAISIE-1")
    await expect(page.locator(".so-review-aside").first()).not.toContainText(/Numéro de facture — non lu/)
    await switchIdentity(page, "accountant", /Comptable/)
    await go(page, "Smart OCR")
    await page.getByRole("button", { name: "Historique" }).first().click()
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Examiner" }).click()
    // The history table also shows status badges: wait for the review header of this document.
    const header = page.locator(".so-document-header")
    await expect(header).toContainText(name)
    await expect(header.getByText("Révision humaine requise")).toBeVisible()
    await expect(page.getByTestId("self-approval-note")).toHaveCount(0)
    // Neither the identity nor a token is kept in storage or in the address bar.
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href)
    expect(stored).not.toMatch(/accountant|Bearer|eyJ/)
  })

  test("the sandbox import dialog invents no line, number or amount and leaves the receipt unticked", async ({ page }) => {
    const id = "22222222-2222-4222-8222-222222222222"
    const body = {
      id,
      filename: "approuvee-sans-lignes.png",
      mimeType: "image/png",
      size: 128,
      status: "approved",
      agency: "Sousse",
      ownerId: "usr-autre",
      extraction: { fields: { supplier: "Fournisseur lu", totals: { ht: "10.000", vat: "1.900", stamp: "1.000", ttc: "12.900" } }, missingFields: ["invoiceNumber", "lines"], provider: "fixture-contract", confidence: null },
      capabilities: { canCorrect: false, canApprove: false, canReject: false, canReopen: false, canRetry: false, canIntegrate: true },
      erpSubmission: { status: "not_submitted", adapter: "none" },
    }
    await page.route("**/api/v1/documents", (route) =>
      route.request().method() === "POST" ? route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(body) }) : route.continue(),
    )
    await page.route(`**/api/v1/documents/${id}`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }))
    await page.route(`**/api/v1/documents/${id}/file`, (route) => route.fulfill({ status: 200, contentType: "image/png", body: uniquePng() }))
    await page.route(`**/api/v1/documents/${id}/validation`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ready: false, issues: [], rules: null }) }))
    await page.route(`**/api/v1/documents/${id}/history`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ events: [] }) }))
    await openSmartOcr(page)
    await page.locator('input[type="file"]').setInputFiles({ name: body.filename, mimeType: "image/png", buffer: uniquePng() })
    await expect(page.locator(".smart-ocr")).toContainText("bac à sable de démonstration (aucune écriture ERP)")
    await expect(page.locator(".smart-ocr")).not.toContainText(/intégr\w* (à|dans) l’ERP|Transmettre à l’ERP/i)
    await page.getByRole("button", { name: "Enregistrer dans le bac à sable" }).first().click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toContainText("Aucune ligne d’article n’a été lue sur ce document")
    await expect(dialog).toContainText("Sousse")
    await expect(dialog).toContainText("Timbre fiscal")
    await expect(dialog).not.toContainText(/FC-2026-00125|100\.000|Prestation \/ Total|Tunis Centre/)
    await expect(dialog.getByRole("checkbox")).not.toBeChecked()
    await expect(dialog.getByRole("button", { name: "Confirmer et enregistrer dans le bac à sable" })).toBeDisabled()
  })

  test("the shell carries the product name, not the template's", async ({ page }) => {
    await expect(page).toHaveTitle("AI-NÉGOCE — Application de démonstration")
    await expect(page.locator(".brand")).toContainText("AI-NÉGOCE (démo)")
    await expect(page.locator("body")).not.toContainText("Nexora")
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("fr")
  })
})
