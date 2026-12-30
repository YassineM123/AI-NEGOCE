import type { AgencyScope } from "../auth.js"
import { ErpDatabase } from "../erp-db.js"
import { computeExecutiveCockpit } from "./cockpit.js"
import { computeSalesIntelligence } from "./sales.js"
import { computeProfitability } from "./profitability.js"
import { computePurchases } from "./purchases.js"
import { computeInventory } from "./inventory.js"
import { computeFinance } from "./finance.js"
import { MARGIN_GLOSSARY, UNAVAILABLE_REASON_LABELS } from "./semantic.js"
import type { BiUniversalFilters } from "./types.js"

/** Allowed values of the `module` export parameter; the route must validate against this list. */
export const EXPORT_MODULES = ["cockpit", "sales", "profitability", "purchases", "inventory", "finance", "all"] as const
export type ExportModule = (typeof EXPORT_MODULES)[number]

export function isExportModule(value: unknown): value is ExportModule {
  return typeof value === "string" && (EXPORT_MODULES as readonly string[]).includes(value)
}

export interface ExportReportOptions {
  module?: ExportModule
  format?: "csv" | "json"
}

export type CsvValue = string | number | null | undefined

/** French spreadsheets expect `;`; quoting and escaping follow RFC 4180. */
export const CSV_DELIMITER = ";"
const CSV_EOL = "\r\n"
/** A text cell starting with one of these is evaluated as a formula by spreadsheets. */
const FORMULA_LEAD = /^\s*[=+\-@]/

/**
 * One CSV cell. Every cell is quoted and embedded quotes are doubled (RFC 4180), so delimiters
 * and line breaks inside a value stay inside its field. Text that a spreadsheet would run as a
 * formula (leading `=`, `+`, `-`, `@`, also after whitespace) is neutralised with a leading
 * apostrophe. Numbers are written as numbers; missing values as an empty field, never "undefined".
 */
export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '""'
  if (typeof value === "number") return Number.isFinite(value) ? `"${value}"` : '""'
  const text = FORMULA_LEAD.test(value) ? `'${value}` : value
  return `"${text.replace(/"/g, '""')}"`
}

export function csvRow(cells: CsvValue[]): string {
  return cells.map(csvCell).join(CSV_DELIMITER)
}

export function generateExportReport(
  db: ErpDatabase,
  scope: AgencyScope,
  filters: BiUniversalFilters = {},
  options: ExportReportOptions = {},
) {
  const asOf = db.asOf()
  const mod = options.module ?? "all"

  if (options.format === "json") {
    return {
      generatedAt: new Date().toISOString(),
      asOf,
      scope,
      filters,
      cockpit: mod === "all" || mod === "cockpit" ? computeExecutiveCockpit(db, scope, filters) : undefined,
      sales: mod === "all" || mod === "sales" ? computeSalesIntelligence(db, scope, filters) : undefined,
      profitability: mod === "all" || mod === "profitability" ? computeProfitability(db, scope, filters) : undefined,
      purchases: mod === "all" || mod === "purchases" ? computePurchases(db, scope, filters) : undefined,
      inventory: mod === "all" || mod === "inventory" ? computeInventory(db, scope, filters) : undefined,
      finance: mod === "all" || mod === "finance" ? computeFinance(db, scope, filters) : undefined,
    }
  }

  // Semicolon-delimited CSV (the route prepends the UTF-8 BOM); every row goes through csvRow.
  const lines: string[] = []
  const row = (...cells: CsvValue[]) => lines.push(csvRow(cells))
  const blank = () => lines.push("")

  const cockpit = computeExecutiveCockpit(db, scope, filters)
  row("AI-NÉGOCE / NEXORA — RAPPORT DE GESTION BI 360 ENTERPRISE")
  row("Date d'arrêté", asOf)
  row("Généré le", new Date().toISOString())
  row("Périmètre agence", filters.agency || (scope === "*" ? "Toutes agences" : scope.join(", ")))
  row("Période", cockpit.period, cockpit.range.from, cockpit.range.to)
  blank()

  // 1. Cockpit Section
  row("VUE EXÉCUTIVE & KPIS CLÉS")
  row(
    "Indicateur",
    "Valeur",
    "Unité",
    "Variation vs période précédente",
    "Unité de variation",
    "Motif d'indisponibilité",
    "Formule de calcul",
  )
  for (const kpi of Object.values(cockpit.kpis)) {
    const hasPct = kpi.deltaPct !== null && kpi.deltaPct !== undefined
    const hasPts = !hasPct && kpi.deltaPts !== null && kpi.deltaPts !== undefined
    row(
      kpi.label,
      kpi.value,
      kpi.unit,
      hasPct ? kpi.deltaPct : hasPts ? kpi.deltaPts : null,
      hasPct ? "%" : hasPts ? "pts" : null,
      kpi.value === null && kpi.unavailableReason ? UNAVAILABLE_REASON_LABELS[kpi.unavailableReason] : null,
      kpi.formula,
    )
  }
  row("Lignes de vente sans coût (exclues des marges)", cockpit.costCoverage.missingCostLines, "u")
  blank()

  // 2. Performance Agences
  row("PERFORMANCE PAR AGENCE")
  row("Agence", "CA HT (DT)", "Marge brute (DT)", `${MARGIN_GLOSSARY.tauxDeMarque.label} (%)`, "Part du CA (%)")
  for (const a of cockpit.agenciesPerformance) {
    row(a.agency, a.revenue, a.margin, a.markupRate, a.sharePct)
  }
  blank()

  // 3. Top Clients (if requested)
  if (mod === "all" || mod === "sales") {
    const sales = computeSalesIntelligence(db, scope, filters)
    row("TOP 20 CLIENTS")
    row("Client", "Agence", "Segment", "CA HT (DT)", "Part (%)", "Factures", `${MARGIN_GLOSSARY.tauxDeMarque.label} (%)`)
    for (const c of sales.topCustomers) {
      row(c.name, c.agency, c.segment, c.revenue, c.sharePct, c.invoicesCount, c.marginPct)
    }
    blank()
  }

  // 4. Top Fournisseurs (if requested)
  if (mod === "all" || mod === "purchases") {
    const purch = computePurchases(db, scope, filters)
    row("TOP FOURNISSEURS")
    row("Fournisseur", "Ville", "Achats HT (DT)", "Part (%)", "Factures", "Délai contractuel (j)")
    for (const s of purch.topSuppliers) {
      row(s.name, s.city, s.totalPurchasesHt, s.sharePct, s.invoicesCount, s.paymentTermsDays)
    }
    blank()
  }

  // 5. Balance Âgée Clients (if requested)
  if (mod === "all" || mod === "finance") {
    const fin = computeFinance(db, scope, filters)
    row("BALANCE ÂGÉE CLIENTS")
    row("Tranche", "Montant dû (DT)", "Nombre factures", "Part (%)", "Échu")
    for (const b of fin.agingBuckets) {
      row(b.label, b.amount, b.invoicesCount, b.sharePct, b.overdue ? "oui" : "non")
    }
    blank()
  }

  return lines.join(CSV_EOL)
}
