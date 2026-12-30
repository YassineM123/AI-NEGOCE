// Default analysis period of the suite (audit BI-21): the last twelve closed months at the
// data cut-off published by the server, never a period derived from the browser clock.

export const DEFAULT_PERIOD = "12 mois clos à l'arrêté"
export const CUSTOM_PERIOD = "Personnalisée"
/** What the default option covers, for the tooltip of the selector. */
export const DEFAULT_PERIOD_HINT = "Les douze derniers mois clos, puis le mois en cours jusqu'à la date d'arrêté des données"

export type Period = { from: string; to: string }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
export const isIsoDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false
  // "2026-13-01" is not a date at all and "2026-02-30" rolls over to March: neither is accepted.
  const time = Date.parse(value + "T00:00:00Z")
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

const iso = (year: number, monthIndex: number, day: number) => new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10)

/**
 * The `count` whole months that end before the month of `asOf`. The month of the cut-off is
 * never counted as closed, even when the cut-off falls on its last day: the server applies
 * the same rule to its monthly models.
 * "2026-10-20" → 2025-10-01 … 2026-09-30. Null when `asOf` is not a calendar date.
 */
export function lastClosedMonths(asOf: string, count = 12): Period | null {
  if (!isIsoDate(asOf) || !Number.isInteger(count) || count < 1) return null
  const [, year, month] = ISO_DATE.exec(asOf)!.map(Number)
  const monthIndex = month - 1
  return { from: iso(year, monthIndex - count, 1), to: iso(year, monthIndex, 0) }
}

/**
 * The default period: the last twelve closed months, extended to the cut-off itself.
 * "2026-10-20" → 2025-10-01 … 2026-10-20.
 * It ends on the cut-off, not on the last closed month, because the server publishes the stock
 * and the receivables portfolio only for a period that contains the cut-off; and it never runs
 * past it, so every day of the period is observed.
 */
export function defaultPeriod(asOf: string): Period | null {
  const closed = lastClosedMonths(asOf)
  return closed ? { from: closed.from, to: asOf } : null
}

/**
 * Named periods offered next to the default. A quarter or a year is a calendar range, so it
 * can run past the cut-off; the comparison then says how many days are observed.
 */
export const NAMED_PERIODS: Readonly<Record<string, Period>> = {
  "T4 2026": { from: "2026-10-01", to: "2026-12-31" },
  "T3 2026": { from: "2026-07-01", to: "2026-09-30" },
  "2026": { from: "2026-01-01", to: "2026-12-31" },
  "Historique 2025–2026": { from: "2025-01-01", to: "2026-12-31" },
}
