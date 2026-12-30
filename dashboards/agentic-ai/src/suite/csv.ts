// CSV writer shared by the suite and BI 360 (audit BI-23): semicolon separator, CRLF rows,
// UTF-8 byte order mark, every cell quoted, spreadsheet formulas neutralised.

export const CSV_BOM = "\uFEFF"
export const CSV_ROW_SEPARATOR = "\r\n"
export const CSV_MIME = "text/csv;charset=utf-8"

/**
 * One quoted cell. A missing value is written "N/D", never an invented zero. A text cell that
 * a spreadsheet would run as a formula (leading = + - @, tab or carriage return) gets a leading
 * apostrophe; genuine numbers are left intact so that negative amounts stay numeric.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "N/D" : String(value)
  if (typeof value !== "number" && /^\s*[=+\-@\t\r]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}

/** Rows to a CSV document, byte order mark included. An empty row yields a blank line. */
export function toCsv(rows: readonly (readonly unknown[])[], separator = ";"): string {
  return CSV_BOM + rows.map((row) => row.map(csvCell).join(separator)).join(CSV_ROW_SEPARATOR)
}
