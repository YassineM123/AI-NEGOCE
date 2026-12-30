import { useState } from "react"
import { api, type DocumentResponse } from "../../api"

type Row = { field: string; label: string; value: string }
const text = (value: unknown) => (value === undefined || value === null ? "" : String(value))
const LINE = [
  ["description", "Désignation"], ["quantity", "Quantité"], ["unitPrice", "Prix unitaire"],
  ["vatRate", "Taux de TVA (%)"], ["lineHt", "Total HT"], ["lineVat", "Montant TVA"],
] as const

/** Every correctable field with the value read by the OCR; an unread field starts empty. */
function initialRows(fields: Record<string, unknown>): { header: Row[]; lines: Row[][] } {
  const totals = (fields.totals ?? {}) as Record<string, unknown>
  const lines = Array.isArray(fields.lines) ? (fields.lines as Record<string, unknown>[]) : []
  return {
    header: [
      { field: "supplier", label: "Fournisseur", value: text(fields.supplier) },
      { field: "invoiceNumber", label: "Numéro de facture", value: text(fields.invoiceNumber) },
      { field: "invoiceDate", label: "Date de facture (AAAA-MM-JJ)", value: text(fields.invoiceDate) },
      { field: "currency", label: "Devise", value: text(fields.currency) },
      { field: "totals.ht", label: "Total HT", value: text(totals.ht) },
      { field: "totals.vat", label: "Total TVA", value: text(totals.vat) },
      { field: "totals.stamp", label: "Timbre fiscal", value: text(totals.stamp) },
      { field: "totals.ttc", label: "Total TTC", value: text(totals.ttc) },
    ],
    lines: lines.map((line, index) => lineRows(index, line)),
  }
}
const lineRows = (index: number, line: Record<string, unknown>): Row[] =>
  LINE.map(([name, label]) => ({ field: `lines.${index}.${name}`, label, value: text(line[name]) }))

export function CorrectionForm({ item, onSaved, onCancel }: {
  item: DocumentResponse
  onSaved: (document: DocumentResponse) => void
  onCancel: () => void
}) {
  const [initial] = useState(() => initialRows(item.extraction?.fields ?? {}))
  const [header, setHeader] = useState(initial.header)
  const [lines, setLines] = useState(initial.lines)
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const before = new Map([...initial.header, ...initial.lines.flat()].map((row) => [row.field, row.value]))
  const changed = [...header, ...lines.flat()].filter((row) => row.value.trim() !== (before.get(row.field) ?? ""))
  // The server refuses to erase a value that was read: a wrong value is replaced, not emptied.
  const emptied = changed.filter((row) => !row.value.trim())
  const ready = changed.length > 0 && emptied.length === 0 && reason.trim().length >= 3 && !saving

  const input = (row: Row, onChange: (value: string) => void) => (
    <label key={row.field}>
      <span>{row.label}</span>
      <input name={row.field} value={row.value} placeholder="non lu" maxLength={200} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
  return (
    <form className="so-correction" aria-label="Correction de l’extraction" onSubmit={async (event) => {
      event.preventDefault()
      if (!ready) return
      setSaving(true); setError("")
      try {
        await api.correctDocument(item.id, {
          expectedCorrections: item.extraction?.corrections?.length ?? 0,
          reason: reason.trim(),
          corrections: changed.map(({ field, value }) => ({ field, value: value.trim() })),
        })
        onSaved(await api.document(item.id))
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Correction impossible")
        setSaving(false)
      }
    }}>
      <p className="so-aside-copy">
        Saisissez uniquement ce qui est imprimé sur la facture. Chaque correction crée une nouvelle version de
        l’extraction, avec votre nom et le motif ; une autre personne devra ensuite approuver la facture.
      </p>
      <fieldset>
        <legend>En-tête et totaux</legend>
        {header.map((row, index) => input(row, (value) => setHeader(header.map((r, i) => (i === index ? { ...r, value } : r)))))}
      </fieldset>
      {lines.map((rows, lineIndex) => (
        <fieldset key={lineIndex}>
          <legend>Ligne {lineIndex + 1}</legend>
          {rows.map((row, index) => input(row, (value) =>
            setLines(lines.map((l, i) => (i === lineIndex ? l.map((r, j) => (j === index ? { ...r, value } : r)) : l)))))}
        </fieldset>
      ))}
      <button type="button" className="so-link-button" onClick={() => setLines([...lines, lineRows(lines.length, {})])}>Ajouter une ligne</button>
      <label>
        <span>Motif de la correction (obligatoire)</span>
        <input name="reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </label>
      {emptied.length > 0 && <div className="so-alert so-alert--error" role="alert">Une valeur lue ne peut pas être effacée, seulement remplacée : {emptied.map((row) => row.label).join(", ")}.</div>}
      {error && <div className="so-alert so-alert--error" role="alert">{error}</div>}
      <div className="so-correction-actions">
        <button type="submit" className="so-button so-button--primary" disabled={!ready}>Enregistrer la correction{changed.length ? ` (${changed.length})` : ""}</button>
        <button type="button" className="so-button so-button--secondary" onClick={onCancel} disabled={saving}>Annuler</button>
      </div>
    </form>
  )
}
