// Manual correction of an OCR extraction (audit finding UX-07).
// A correction never edits the stored extraction: it yields a new one, saved as the next
// version. The previous value, the author and the reason travel with it.
import { z } from "zod"
import type { Extraction } from "./ocr.js"

export type FieldCorrection = {
  field: string
  previousValue: string | null
  correctedValue: string
  correctedBy: string
  correctedAt: string
  reason: string
}

const LINE_FIELDS = ["description", "quantity", "unitPrice", "vatRate", "lineHt", "lineVat"] as const
const TOTAL_FIELDS = ["ht", "vat", "stamp", "ttc"] as const
const FIELD = /^(?:supplier|invoiceNumber|invoiceDate|currency|totals\.(?:ht|vat|stamp|ttc)|lines\.\d{1,3}\.(?:description|quantity|unitPrice|vatRate|lineHt|lineVat))$/

export const correctionRequestSchema = z.object({
  /** Number of corrections the reviewer had on screen; a different count means someone corrected meanwhile. */
  expectedCorrections: z.number().int().min(0),
  reason: z.string().trim().min(3).max(500),
  corrections: z.array(z.object({
    field: z.string().regex(FIELD),
    value: z.string().trim().min(1).max(200),
  }).strict()).min(1).max(200),
}).strict()
export type CorrectionRequest = z.infer<typeof correctionRequestSchema>

export class CorrectionError extends Error {
  constructor(message: string, readonly field: string) { super(message) }
}

const isCalendarDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value

function normalize(field: string, value: string): string {
  const leaf = field.split(".").pop()!
  if (field === "invoiceDate") {
    if (!isCalendarDate(value)) throw new CorrectionError("Date invalide (AAAA-MM-JJ attendu)", field)
    return value
  }
  if (field === "currency") {
    const code = value.toUpperCase()
    if (!/^[A-Z]{3}$/.test(code)) throw new CorrectionError("Devise invalide (code à trois lettres attendu)", field)
    return code
  }
  if (["supplier", "invoiceNumber", "description"].includes(leaf)) return value
  // Amounts, quantities and rates stay decimal strings: they never go through a float.
  const amount = value.replace(/\s/g, "").replace(",", ".")
  if (!/^\d{1,12}(?:\.\d{1,3})?$/.test(amount)) throw new CorrectionError("Nombre positif attendu, trois décimales au maximum", field)
  if (leaf === "vatRate" && Number(amount) > 100) throw new CorrectionError("Taux de TVA invalide", field)
  if (leaf === "quantity" && Number(amount) <= 0) throw new CorrectionError("La quantité doit être supérieure à zéro", field)
  return amount
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {}
const isRead = (value: unknown) => value !== undefined && value !== null && value !== ""

/** Returns the next extraction version; throws CorrectionError and changes nothing on an invalid value. */
export function applyCorrections(extraction: Extraction, input: CorrectionRequest, actorId: string, at = new Date().toISOString()): { extraction: Extraction; applied: FieldCorrection[] } {
  const fields = { ...extraction.fields }
  const totals = asRecord(fields.totals)
  const lines = Array.isArray(fields.lines) ? fields.lines.map(asRecord) : []
  const readLines = lines.length
  const applied: FieldCorrection[] = []
  const seen = new Set<string>()
  // Line by line, so that a line typed by hand is appended right after the last one.
  const ordered = [...input.corrections].sort((a, b) =>
    (a.field.startsWith("lines.") ? Number(a.field.split(".")[1]) : -1) - (b.field.startsWith("lines.") ? Number(b.field.split(".")[1]) : -1))
  for (const { field, value: raw } of ordered) {
    if (seen.has(field)) throw new CorrectionError("Champ corrigé deux fois dans la même demande", field)
    seen.add(field)
    const value = normalize(field, raw)
    const path = field.split(".")
    let target: Record<string, unknown> = fields
    if (path[0] === "totals") target = totals
    if (path[0] === "lines") {
      const index = Number(path[1])
      if (index > lines.length) throw new CorrectionError("Ligne inexistante", field)
      if (index === lines.length) lines.push({})
      target = lines[index]
    }
    const leaf = path[path.length - 1]
    const previous = target[leaf]
    if (isRead(previous) && String(previous) === value) continue
    target[leaf] = value
    applied.push({ field, previousValue: isRead(previous) ? String(previous) : null, correctedValue: value, correctedBy: actorId, correctedAt: at, reason: input.reason })
  }
  if (!applied.length) throw new CorrectionError("Aucune valeur modifiée", input.corrections[0].field)
  if (Object.keys(totals).length) fields.totals = totals
  if (lines.length) fields.lines = lines

  // What is still unread. A field is never marked read because another one was corrected.
  const missing = new Set<string>()
  for (const field of extraction.missingFields) {
    const path = field.split(".")
    if (path[0] === "lines" && path.length === 3) { if (!isRead(lines[Number(path[1])]?.[path[2]])) missing.add(field) }
    else if (field === "lines") { if (!lines.length) missing.add(field) }
    else if (field === "totals") { if (!["ht", "vat", "ttc"].every((name) => isRead(totals[name]))) missing.add(field) }
    else if (!isRead(fields[field])) missing.add(field)
  }
  for (let i = readLines; i < lines.length; i++)
    for (const name of LINE_FIELDS) if (!isRead(lines[i][name])) missing.add(`lines.${i}.${name}`)

  return {
    extraction: { ...extraction, fields, missingFields: [...missing], corrections: [...(extraction.corrections ?? []), ...applied] },
    applied,
  }
}

export const CORRECTABLE = { line: LINE_FIELDS, total: TOTAL_FIELDS }
