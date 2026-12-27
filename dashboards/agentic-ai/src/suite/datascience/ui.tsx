// Presentation primitives of the Data Science module: panels, KPI tiles, tables and charts.
import { useMemo, useState, type ReactNode } from "react"
import { monthLabel, statusLabel, statusTone, type ForecastPoint, type SeriesPoint, type Tone } from "./model"

const number = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const NA = "N/D"
const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v)

/** Dinars with the three decimals the ERP stores (millimes). */
export const tnd = (v: number | null | undefined) => (finite(v) ? number(3).format(v) + " DT" : NA)
/** Rounded dinars for tiles and axes; the exact value stays available in tables and exports. */
export const tndShort = (v: number | null | undefined) => {
  if (!finite(v)) return NA
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return number(2).format(v / 1_000_000) + " MDT"
  if (abs >= 10_000) return number(1).format(v / 1000) + " kDT"
  return number(0).format(v) + " DT"
}
export const count = (v: number | null | undefined) => (finite(v) ? number(0).format(v) : NA)
export const decimal = (v: number | null | undefined, digits = 1) => (finite(v) ? number(digits).format(v) : NA)
/** A ratio (0.25) shown as a percentage. */
export const ratio = (v: number | null | undefined, digits = 1) => (finite(v) ? number(digits).format(v * 100) + " %" : NA)
/** A value already expressed in percent. */
export const percent = (v: number | null | undefined, digits = 1) => (finite(v) ? number(digits).format(v) + " %" : NA)
export const days = (v: number | null | undefined) => (finite(v) ? number(0).format(v) + " j" : NA)

export function Panel({ title, aside, children, id }: { title: string; aside?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="suite-panel ds-panel" data-ds-panel={id}>
      <header>
        <h2>{title}</h2>
        {aside && <div className="ds-panel-aside">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

export function Notice({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <p className={"ds-notice ds-tone-" + tone} role={tone === "bad" ? "alert" : "note"}>
      {children}
    </p>
  )
}

export function Tag({ value, tone }: { value: string | null | undefined; tone?: Tone }) {
  // The label carries the meaning; colour only reinforces it.
  return <span className={"ds-tag ds-tone-" + (tone ?? statusTone(value))}>{statusLabel(value)}</span>
}

export type Kpi = { label: string; value: string; hint?: string; tone?: Tone; onOpen?: () => void }
export function Kpis({ items }: { items: Kpi[] }) {
  return (
    <div className="ds-kpis">
      {items.map((item) => {
        const body = (
          <>
            <span className="ds-kpi-label">{item.label}</span>
            <strong>{item.value}</strong>
            {item.hint && <small className={item.tone ? "ds-tone-text-" + item.tone : undefined}>{item.hint}</small>}
          </>
        )
        return item.onOpen ? (
          <button type="button" className="ds-kpi" key={item.label} onClick={item.onOpen}>
            {body}
          </button>
        ) : (
          <div className="ds-kpi" key={item.label}>
            {body}
          </div>
        )
      })}
    </div>
  )
}

export type Column<T> = {
  key: string
  label: string
  /** Raw value used for sorting, searching and export. */
  value: (row: T) => string | number | null | undefined
  /** Display override; defaults to the raw value. */
  render?: (row: T) => ReactNode
  numeric?: boolean
}
export type Provenance = { snapshot: string; source: string; asOf: string; from: string; to: string; agency: string }

const csvCell = (value: unknown) => {
  let text = value === null || value === undefined ? "" : String(value)
  // Neutralise spreadsheet formulas in text cells; genuine numbers are left intact.
  if (typeof value === "string" && /^\s*[=+\-@\t\r]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob(["\ufeff" + content], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function DataTable<T>({
  name,
  columns,
  rows,
  rowKey,
  pageSize = 10,
  provenance,
  empty = "Aucune donnée admissible dans le périmètre.",
  action,
}: {
  name: string
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T, index: number) => string
  pageSize?: number
  provenance?: Provenance
  empty?: string
  action?: (row: T) => ReactNode
}) {
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("fr")
    const matching = needle
      ? rows.filter((row) => columns.some((c) => String(c.value(row) ?? "").toLocaleLowerCase("fr").includes(needle)))
      : rows
    if (!sort) return matching
    const column = columns.find((c) => c.key === sort.key)
    if (!column) return matching
    return [...matching].sort((a, b) => {
      const x = column.value(a)
      const y = column.value(b)
      // Missing values sort last in both directions: an absent figure is never the "smallest".
      if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1
      if (y === null || y === undefined) return -1
      if (typeof x === "number" && typeof y === "number") return (x - y) * sort.dir
      return String(x).localeCompare(String(y), "fr", { numeric: true }) * sort.dir
    })
  }, [rows, columns, query, sort])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize)
  const exportCsv = () => {
    const meta = provenance
      ? [provenance.snapshot, provenance.source, provenance.asOf, provenance.from, provenance.to, provenance.agency]
      : []
    const head = [...(provenance ? ["snapshot", "source", "arrete", "debut", "fin", "agence"] : []), ...columns.map((c) => c.label)]
    const lines = [head, ...filtered.map((row) => [...meta, ...columns.map((c) => c.value(row) ?? "N/D")])]
    download(`ai-negoce-${name}-${provenance?.asOf ?? "export"}.csv`, lines.map((l) => l.map(csvCell).join(";")).join("\r\n"))
  }
  if (!rows.length) return <Notice>{empty}</Notice>
  return (
    <div className="ds-table" data-ds-table={name}>
      <div className="ds-table-tools">
        {rows.length > pageSize && (
          <input
            type="search"
            aria-label="Filtrer le tableau"
            placeholder="Filtrer le tableau…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(0)
            }}
          />
        )}
        <span className="ds-table-count">{count(filtered.length)} ligne(s)</span>
        <button type="button" className="ds-button" onClick={exportCsv} disabled={!filtered.length}>
          Exporter CSV
        </button>
      </div>
      <div className="suite-table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key
                return (
                  <th key={c.key} className={c.numeric ? "ds-num" : undefined} aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => setSort(active ? (sort.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}>
                      {c.label} {active ? (sort.dir === 1 ? "↑" : "↓") : "↕"}
                    </button>
                  </th>
                )
              })}
              {action && <th className="ds-num">Suite</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => (
              <tr key={rowKey(row, current * pageSize + index)}>
                {columns.map((c) => (
                  <td key={c.key} className={c.numeric ? "ds-num" : undefined}>
                    {c.render ? c.render(row) : (c.value(row) ?? NA)}
                  </td>
                ))}
                {action && <td className="ds-num">{action(row)}</td>}
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={columns.length + (action ? 1 : 0)}>Aucune ligne ne correspond au filtre.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="suite-table-footer">
          <button type="button" className="ds-button" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Précédent
          </button>
          <span>
            Page {current + 1} / {pages}
          </span>
          <button type="button" className="ds-button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Suivant
          </button>
        </div>
      )}
    </div>
  )
}

/** Magnitude across a few named groups: one hue, value written at the end of each bar. */
export function BarList({ rows, format, label }: { rows: { label: string; value: number; note?: string }[]; format: (v: number) => string; label: string }) {
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.value)))
  if (!rows.length || max === 0) return <Notice>Aucune valeur à représenter.</Notice>
  return (
    <ul className="ds-bars" aria-label={label}>
      {rows.map((row) => (
        <li key={row.label} title={`${row.label} : ${format(row.value)}${row.note ? " · " + row.note : ""}`}>
          <span className="ds-bar-label">{row.label}</span>
          <span className="ds-bar-track">
            <span className="ds-bar-fill" style={{ width: Math.max(1, (Math.abs(row.value) / max) * 100) + "%" }} />
          </span>
          <span className="ds-bar-value">
            {format(row.value)}
            {row.note && <small> · {row.note}</small>}
          </span>
        </li>
      ))}
    </ul>
  )
}

const W = 720
const H = 250
const PAD = { top: 16, right: 20, bottom: 30, left: 62 }

function niceTicks(max: number): number[] {
  if (max <= 0) return [0]
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? rough
  const ticks: number[] = []
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v)
  return ticks
}

/**
 * Monthly history as one line over closed months; the pilot forecast continues it dashed,
 * with its error band. The forecast is the same series (same hue): dash, hollow marker and a
 * direct label tell it apart. The month in progress is incomplete, so it is drawn as a
 * separate hollow square and never joined to the line: it would read as a collapse.
 */
export function TrendChart({
  observed,
  forecast,
  format,
  unit,
  label,
}: {
  observed: SeriesPoint[]
  forecast: ForecastPoint[]
  format: (v: number) => string
  unit: string
  label: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const months = [...new Set([...observed.map((p) => p.month), ...forecast.map((p) => p.month)])].sort()
  if (!months.length) return <Notice>Aucune vente sur la période sélectionnée.</Notice>
  const closed = observed.filter((p) => p.closed)
  const partial = observed.filter((p) => !p.closed)
  const top = Math.max(0, ...observed.map((p) => p.value), ...forecast.map((p) => p.upper))
  const ticks = niceTicks(top)
  const yMax = ticks[ticks.length - 1] || 1
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const index = new Map(months.map((m, i) => [m, i]))
  const x = (month: string) => PAD.left + (months.length === 1 ? innerW / 2 : ((index.get(month) ?? 0) / (months.length - 1)) * innerW)
  const y = (v: number) => PAD.top + innerH - (Math.max(0, v) / yMax) * innerH
  const at = (month: string, value: number) => `${x(month).toFixed(1)},${y(value).toFixed(1)}`
  const path = (points: { month: string; value: number }[]) => points.map((p, i) => (i === 0 ? "M" : "L") + at(p.month, p.value)).join(" ")
  const anchor = closed[closed.length - 1]
  const forecastPath = forecast.length ? path([...(anchor ? [anchor] : []), ...forecast]) : ""
  const band =
    forecast.length && anchor
      ? ["M" + at(anchor.month, anchor.value), ...forecast.map((p) => "L" + at(p.month, p.upper)), ...[...forecast].reverse().map((p) => "L" + at(p.month, p.lower)), "Z"].join(" ")
      : ""
  const every = Math.max(1, Math.ceil(months.length / 9))
  const lastForecast = forecast[forecast.length - 1]
  const active = hover === null ? null : months[hover]
  const readout = active
    ? {
        closed: closed.find((p) => p.month === active),
        partial: partial.find((p) => p.month === active),
        forecast: forecast.find((p) => p.month === active),
      }
    : null
  return (
    <figure className="ds-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const px = ((event.clientX - box.left) / box.width) * W
          const i = months.length === 1 ? 0 : Math.round(((px - PAD.left) / innerW) * (months.length - 1))
          setHover(Math.min(months.length - 1, Math.max(0, i)))
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="ds-grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="ds-axis" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {months.map((month, i) =>
          // The last month is always labelled; a regular tick too close to it would collide.
          i === months.length - 1 || (i % every === 0 && months.length - 1 - i >= every / 2) ? (
            <text key={month} className="ds-axis" x={x(month)} y={H - 9} textAnchor="middle">
              {monthLabel(month)}
            </text>
          ) : null,
        )}
        {band && <path className="ds-band" d={band} />}
        {closed.length > 1 && <path className="ds-line" d={path(closed)} />}
        {closed.length === 1 && <circle className="ds-dot" cx={x(closed[0].month)} cy={y(closed[0].value)} r={4.5} />}
        {forecastPath && forecast.length + (anchor ? 1 : 0) > 1 && <path className="ds-line ds-line-forecast" d={forecastPath} />}
        {forecast.map((p) => (
          <circle key={"f" + p.month} className="ds-dot ds-dot-forecast" cx={x(p.month)} cy={y(p.value)} r={4.5} />
        ))}
        {partial.map((p) => (
          <rect key={"p" + p.month} className="ds-dot ds-dot-partial" x={x(p.month) - 4} y={y(p.value) - 4} width={8} height={8} />
        ))}
        {lastForecast && (
          <text className="ds-direct" x={x(lastForecast.month)} y={Math.max(12, y(lastForecast.upper) - 9)} textAnchor="end">
            Prévision pilote
          </text>
        )}
        {partial.length > 0 && (
          <text className="ds-direct ds-direct-muted" x={x(partial[partial.length - 1].month) - 9} y={y(partial[partial.length - 1].value) + 4} textAnchor="end">
            Mois en cours (partiel)
          </text>
        )}
        {active && hover !== null && (
          <g>
            <line className="ds-crosshair" x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + innerH} />
            {readout?.closed && <circle className="ds-dot ds-dot-active" cx={x(active)} cy={y(readout.closed.value)} r={5.5} />}
          </g>
        )}
      </svg>
      <figcaption>
        {active && readout ? (
          <span className="ds-chart-readout">
            <b>{monthLabel(active)}</b>
            {readout.closed && <> · observé : {format(readout.closed.value)}</>}
            {readout.partial && <> · observé à ce jour (mois incomplet) : {format(readout.partial.value)}</>}
            {readout.forecast && (
              <>
                {" "}
                · prévision pilote : {format(readout.forecast.value)} (de {format(readout.forecast.lower)} à {format(readout.forecast.upper)})
              </>
            )}
          </span>
        ) : (
          <span>
            {unit} · survolez la courbe pour lire un mois
            {forecast.length > 0 && " · pointillé : prévision pilote, bande : ± erreur moyenne du test"}
            {partial.length > 0 && " · carré : mois en cours, incomplet"}
          </span>
        )}
      </figcaption>
    </figure>
  )
}
