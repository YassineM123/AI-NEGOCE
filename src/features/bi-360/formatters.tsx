import React from "react"
import type { UnavailableReason } from "./types"

/** Shown wherever the API returns `null`: a missing indicator is never drawn as a number. */
export const ND = "N/D"

const REASON_LABELS: Record<UnavailableReason, string> = {
  no_target_table: "aucun objectif chargé",
  supplier_payments_missing: "règlements fournisseurs absents du modèle",
  no_revenue: "chiffre d’affaires nul",
  no_cost_of_sales: "coût des ventes nul ou inconnu",
  no_sales_in_window: "aucune vente sur la fenêtre de référence",
  no_invoices: "aucune facture sur la période",
  no_stock: "aucun stock valorisé",
  no_open_receivables: "aucune créance ouverte",
  no_overdue_receivables: "aucune créance échue",
  due_dates_missing: "dates d’échéance absentes",
  reorder_point_missing: "seuil de réapprovisionnement non renseigné",
  insufficient_history: "historique insuffisant",
  insufficient_history_for_holdout: "historique insuffisant pour mesurer l’erreur",
  no_sales_history: "aucun historique de ventes",
  not_recorded: "non renseigné",
}

export const reasonLabel = (reason?: UnavailableReason | null) =>
  reason ? REASON_LABELS[reason] : "donnée non disponible"

/** "Non disponible — <motif>" for a `null` indicator. */
export const unavailableText = (reason?: UnavailableReason | null) => `Non disponible — ${reasonLabel(reason)}`

export const fmtDtOrNd = (n: number | null) => (n === null ? ND : fmtDt(n))

export const fmtDt = (n: number) =>
  new Intl.NumberFormat("fr-TN", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(n) + " DT"

export const fmtInt = (n: number) => new Intl.NumberFormat("fr-TN").format(Math.round(n))

export const fmtPct = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)} %`)

export const fmtPts = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)} pts`)

export function formatDtParts(n: number) {
  const isNeg = n < 0
  const abs = Math.abs(n)
  const integerPart = Math.floor(abs)
  const decPart = Math.round((abs - integerPart) * 1000)
    .toString()
    .padStart(3, "0")
  return {
    isNeg,
    formattedInt: new Intl.NumberFormat("fr-TN").format(integerPart),
    decPart,
    full: `${isNeg ? "-" : ""}${new Intl.NumberFormat("fr-TN", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(abs)} DT`,
  }
}

interface MoneyDisplayProps {
  value: number | null
  size?: "lg" | "md" | "sm"
  color?: string
}

export const MoneyDisplay: React.FC<MoneyDisplayProps> = ({ value, size = "md", color }) => {
  if (value === null) {
    return (
      <span className={`bi-money bi-money--${size}`} title="Donnée non disponible">
        <span className="bi-money-int">{ND}</span>
      </span>
    )
  }
  const parts = formatDtParts(value)
  return (
    <span className={`bi-money bi-money--${size}`} style={color ? { color } : undefined}>
      {parts.isNeg && <span className="bi-money-sign">−</span>}
      <span className="bi-money-int">{parts.formattedInt}</span>
      <span className="bi-money-dec">,{parts.decPart}</span>
      <span className="bi-money-unit"> DT</span>
    </span>
  )
}
