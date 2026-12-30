// One formatting convention for the whole suite (audit BI-27): French separators, dinars
// written "TND" with the three decimals the ERP stores, percentages with a decimal comma.
// Pure functions: no React, no network, importable from the Node unit tests.

export const NA = "N/D"

const formatters = new Map<number, Intl.NumberFormat>()
const fixed = (digits: number) => {
  let formatter = formatters.get(digits)
  if (!formatter) {
    formatter = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    formatters.set(digits, formatter)
  }
  return formatter
}
type Value = number | null | undefined
const finite = (v: Value): v is number => typeof v === "number" && Number.isFinite(v)
const sign = (v: number, text: string) => (v > 0 ? "+" + text : text)

/** Exact amount: "1 234 567,890 TND". */
export const formatTnd = (v: Value) => (finite(v) ? fixed(3).format(v) + " TND" : NA)
/** Amount without its unit, for a column or tile whose heading already says TND. */
export const formatAmount = (v: Value) => (finite(v) ? fixed(3).format(v) : NA)
/** Rounded amount for tiles, bars and axes; the exact value stays in tables and exports. */
export const formatTndShort = (v: Value) => {
  if (!finite(v)) return NA
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return fixed(2).format(v / 1_000_000) + " M TND"
  if (abs >= 10_000) return fixed(1).format(v / 1000) + " k TND"
  return fixed(0).format(v) + " TND"
}
export const formatCount = (v: Value) => (finite(v) ? fixed(0).format(v) : NA)
export const formatDecimal = (v: Value, digits = 1) => (finite(v) ? fixed(digits).format(v) : NA)
/** A value already expressed in percent: -80 → "-80,0 %". */
export const formatPercent = (v: Value, digits = 1) => (finite(v) ? fixed(digits).format(v) + " %" : NA)
/** Same, with an explicit "+" on increases: a variation, not a level. */
export const formatSignedPercent = (v: Value, digits = 1) => (finite(v) ? sign(v, fixed(digits).format(v) + " %") : NA)
/** A ratio (0.25) shown as a percentage. */
export const formatRatio = (v: Value, digits = 1) => (finite(v) ? fixed(digits).format(v * 100) + " %" : NA)
/** A difference between two rates, in percentage points. */
export const formatPoints = (v: Value, digits = 1) => (finite(v) ? fixed(digits).format(v) + " pts" : NA)
export const formatDays = (v: Value, digits = 0) => (finite(v) ? fixed(digits).format(v) + " j" : NA)
export const formatUnits = (v: Value) => (finite(v) ? fixed(0).format(v) + " u" : NA)
/** "2026-10-20" → "20/10/2026". Any other shape is returned unchanged. */
export const formatDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso)
