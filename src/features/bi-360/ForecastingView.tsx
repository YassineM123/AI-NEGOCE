import React from "react"
import type { ForecastingResponse } from "./types"
import { KpiInsightCard } from "./KpiInsightCard"
import { ND, reasonLabel, unavailableText } from "./formatters"

interface ForecastingViewProps {
  data: ForecastingResponse | null
  loading: boolean
  onCopilotAnalyze?: (subject: string, context: Record<string, unknown>) => void
}

const fmtDt = (n: number) =>
  new Intl.NumberFormat("fr-TN", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(n) + " DT"

export const ForecastingView: React.FC<ForecastingViewProps> = ({ data, loading, onCopilotAnalyze }) => {
  if (loading && !data) {
    return (
      <div className="bi-container">
        <div className="bi-panel bi-skeleton" style={{ height: "300px" }} />
      </div>
    )
  }

  if (!data) return null

  const projection = data.projection
  const accuracy = data.accuracyMetrics
  const baseline = data.simulations.baseline
  const historyPeriod = data.historicalMonthsRange
    ? data.historicalMonthsRange.from + " au " + data.historicalMonthsRange.to
    : "Aucun historique"
  const projectionText =
    projection.monthlyValue === null ? unavailableText(projection.reason) : fmtDt(projection.monthlyValue) + " / mois"
  const mapeText = accuracy.mape === null ? unavailableText(accuracy.reason) : accuracy.mape.toFixed(1) + " %"
  const rmseText = accuracy.rmse === null ? unavailableText(accuracy.reason) : fmtDt(accuracy.rmse)
  const holdoutWindow = accuracy.backtestWindow ?? ND

  const maxVal = Math.max(1, ...data.salesForecast.map((f) => Math.max(f.historicalActual || 0, f.forecastValue || 0)))

  return (
    <div className="bi-container">
      {/* 1. Method and out-of-sample error */}
      <div className="bi-kpi-grid">
        <KpiInsightCard title="Projection naïve — non validée" value={projectionText} formula={"Moyenne du chiffre d’affaires net HT des "+projection.windowMonths+" derniers mois complets, répétée sur "+data.forecastHorizonMonths+" mois. Le mois en cours, incomplet, est exclu du calcul."} analysis={"Cette projection est une simple moyenne : elle ne modélise ni tendance, ni saisonnalité, et ne fournit aucun intervalle de confiance. Elle sert de repère, pas de prévision validée. "+(projection.monthlyValue===null?"Elle n’est pas calculable ici : "+reasonLabel(projection.reason)+".":"Valeur projetée : "+projectionText+".")} period={historyPeriod} source="API BI 360 · Prévisions" details={[{label:"Méthode",value:projection.methodLabel},{label:"Mois complets disponibles",value:String(projection.completeMonthsCount)},{label:"Mois partiel exclu",value:projection.partialMonthExcluded??"Aucun"},{label:"Horizon projeté",value:data.forecastHorizonMonths+" mois"}]}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Projection naïve — non validée</span>
            <span className="bi-kpi-formula-info" title={projection.methodLabel}>ⓘ</span>
          </div>
          <div className="bi-kpi-value" style={{ fontSize: "1.2rem" }}>
            {projection.monthlyValue === null ? ND : fmtDt(projection.monthlyValue)}
          </div>
          <div className="bi-kpi-footer">
            <span className="bi-kpi-subtitle">
              {projection.monthlyValue === null
                ? "Non disponible — " + reasonLabel(projection.reason)
                : "Moyenne des " + projection.windowMonths + " derniers mois complets · horizon " + data.forecastHorizonMonths + " mois"}
            </span>
          </div>
        </KpiInsightCard>

        <KpiInsightCard title="Erreur hors échantillon · MAPE" value={mapeText} formula="MAPE = moyenne des écarts absolus en pourcentage entre la projection et le réalisé, sur des mois retirés du calcul de la projection." analysis={accuracy.mape===null?"L’erreur n’est pas mesurable : "+reasonLabel(accuracy.reason)+". Aucune valeur par défaut n’est affichée.":"Sur les "+accuracy.holdoutMonths+" mois retirés ("+holdoutWindow+"), la projection s’écarte en moyenne de "+mapeText+" du réalisé. "+accuracy.holdoutMonths+" points ne suffisent pas à valider une méthode : cette mesure est indicative."} period={historyPeriod} source="API BI 360 · Prévisions" details={[{label:"Protocole",value:accuracy.method},{label:"Mois retirés",value:holdoutWindow},{label:"Nombre de mois retirés",value:String(accuracy.holdoutMonths)}]}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Erreur hors échantillon (MAPE)</span>
            <span className="bi-kpi-formula-info" title="Écart absolu moyen en pourcentage, mesuré sur des mois exclus du calcul de la projection">ⓘ</span>
          </div>
          <div className="bi-kpi-value">{accuracy.mape === null ? ND : accuracy.mape.toFixed(1) + " %"}</div>
          <div className="bi-kpi-footer">
            <span className="bi-kpi-subtitle">
              {accuracy.mape === null
                ? "Non disponible — " + reasonLabel(accuracy.reason)
                : "Mesure indicative sur " + accuracy.holdoutMonths + " mois : " + holdoutWindow}
            </span>
          </div>
        </KpiInsightCard>

        <KpiInsightCard title="Erreur hors échantillon · RMSE" value={rmseText} formula="RMSE = racine carrée de la moyenne des carrés des écarts entre la projection et le réalisé, sur les mois retirés du calcul." analysis={accuracy.rmse===null?"L’erreur n’est pas mesurable : "+reasonLabel(accuracy.reason)+".":"Le RMSE est de "+rmseText+" sur les "+accuracy.holdoutMonths+" mois retirés. Il s’exprime en dinars et pénalise davantage les grands écarts."} period={historyPeriod} source="API BI 360 · Prévisions" details={[{label:"MAPE hors échantillon",value:mapeText},{label:"Protocole",value:accuracy.method},{label:"Mois retirés",value:holdoutWindow}]}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Erreur type hors échantillon (RMSE)</span>
            <span className="bi-kpi-formula-info" title="Root Mean Squared Error en DT, mesuré sur des mois exclus du calcul de la projection">ⓘ</span>
          </div>
          <div className="bi-kpi-value">{accuracy.rmse === null ? ND : fmtDt(accuracy.rmse)}</div>
          <div className="bi-kpi-footer">
            <span className="bi-kpi-subtitle">
              {accuracy.rmse === null ? "Non disponible — " + reasonLabel(accuracy.reason) : "Mois retirés : " + holdoutWindow}
            </span>
          </div>
        </KpiInsightCard>
      </div>

      {/* 2. History and naive projection */}
      <div className="bi-panel">
        <div className="bi-panel-header">
          <div>
            <h3 className="bi-panel-title">Historique des ventes et projection naïve — non validée</h3>
            <p className="bi-panel-desc">
              Réalisé mensuel (bleu), mois en cours partiel (bleu clair) et projection par moyenne (hachuré). Aucune saisonnalité ni
              intervalle n’est calculé.
            </p>
          </div>
          {onCopilotAnalyze && (
            <button
              className="bi-copilot-btn"
              onClick={() =>
                onCopilotAnalyze("Lecture de l’historique des ventes et de la projection naïve (non validée)", {
                  history: data.salesForecast,
                  projection: data.projection,
                  simulations: data.simulations,
                  accuracy: data.accuracyMetrics,
                })
              }
            >
              ✨ Analyser avec Copilot
            </button>
          )}
        </div>

        {data.salesForecast.length === 0 ? (
          <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>{unavailableText("no_sales_history")}</p>
        ) : (
          <div className="bi-chart-grid" style={{ minHeight: "180px" }}>
            {data.salesForecast.map((item) => {
              const isHistorical = item.historicalActual !== null
              const mainVal = item.historicalActual ?? item.forecastValue ?? 0
              const h = (mainVal / maxVal) * 100

              return (
                <div key={item.month} className="bi-bar-col">
                  <div className="bi-bar-stack">
                    <div
                      className={`bi-bar ${isHistorical ? "revenue" : "forecast"}`}
                      style={{
                        height: `${Math.max(0, h)}%`,
                        background: !isHistorical
                          ? "repeating-linear-gradient(45deg, #3b82f6, #3b82f6 5px, #60a5fa 5px, #60a5fa 10px)"
                          : item.isPartialMonth
                            ? "#93c5fd"
                            : "#2563eb",
                      }}
                      title={
                        isHistorical
                          ? `${item.isPartialMonth ? "Réel, mois en cours incomplet" : "Réel"} : ${fmtDt(mainVal)}`
                          : `Projection naïve (non validée) : ${fmtDt(mainVal)}`
                      }
                    >
                      <span className="bi-bar-val">{Math.round(mainVal / 1000)}k</span>
                    </div>
                  </div>
                  <span className="bi-bar-label">{item.month.slice(5)}</span>
                  <span style={{ fontSize: "0.65rem", color: isHistorical ? "var(--muted)" : "#2563eb" }}>
                    {!isHistorical ? "Projeté" : item.isPartialMonth ? "Partiel" : "Réel"}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 3. Arithmetic what-if tables (volumes unchanged) */}
      {baseline === null ? (
        <div className="bi-panel">
          <h3 className="bi-panel-title">Simulations prix et coûts</h3>
          <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>{unavailableText(data.simulations.reason)}</p>
        </div>
      ) : (
        <div className="bi-section-grid">
          {/* Price what-if */}
          <div className="bi-panel">
            <div className="bi-panel-header">
              <div>
                <h3 className="bi-panel-title">Simulation arithmétique : ajustement tarifaire</h3>
                <p className="bi-panel-desc">
                  Base : {baseline.from} au {baseline.to}, volumes et coûts supposés inchangés. Ce n’est pas une élasticité mesurée.
                  {baseline.missingCostLines > 0
                    ? " " + baseline.missingCostLines + " ligne(s) sans coût exclue(s) de la marge."
                    : ""}
                </p>
              </div>
            </div>
            <div className="bi-table-wrap">
              <table className="bi-table">
                <thead>
                  <tr>
                    <th>Scénario Prix</th>
                    <th style={{ textAlign: "right" }}>CA Simulé HT</th>
                    <th style={{ textAlign: "right" }}>Marge Simulée</th>
                    <th style={{ textAlign: "right" }}>Impact Marge (DT)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.simulations.priceSensitivity.map((s) => (
                    <tr key={s.priceAdjustmentPct}>
                      <td style={{ fontWeight: 600 }}>
                        <span
                          className={`bi-badge-pill ${
                            s.priceAdjustmentPct > 0 ? "success" : s.priceAdjustmentPct < 0 ? "danger" : "info"
                          }`}
                        >
                          {s.priceAdjustmentPct > 0 ? "+" : ""}
                          {s.priceAdjustmentPct} % Prix
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>{fmtDt(s.simulatedRevenue)}</td>
                      <td style={{ textAlign: "right", fontWeight: 600 }}>{fmtDt(s.simulatedGrossMargin)}</td>
                      <td
                        style={{
                          textAlign: "right",
                          fontWeight: 700,
                          color: s.deltaMarginDt < 0 ? "#dc2626" : s.deltaMarginDt > 0 ? "#10b981" : "inherit",
                        }}
                      >
                        {s.deltaMarginDt > 0 ? "+" : ""}
                        {fmtDt(s.deltaMarginDt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Purchase cost what-if */}
          <div className="bi-panel">
            <div className="bi-panel-header">
              <div>
                <h3 className="bi-panel-title">Simulation arithmétique : variation des coûts d’achat</h3>
                <p className="bi-panel-desc">Effet sur la marge brute à volumes et prix de vente inchangés</p>
              </div>
            </div>
            <div className="bi-table-wrap">
              <table className="bi-table">
                <thead>
                  <tr>
                    <th>Variation Coûts</th>
                    <th style={{ textAlign: "right" }}>Marge Résiduelle</th>
                    <th style={{ textAlign: "right" }}>Écart de marge (DT)</th>
                    <th style={{ textAlign: "right" }}>Taux de marque</th>
                  </tr>
                </thead>
                <tbody>
                  {data.simulations.costInflationSensitivity.map((s) => (
                    <tr key={s.costAdjustmentPct}>
                      <td style={{ fontWeight: 600 }}>
                        <span className="bi-badge-pill warning">
                          {s.costAdjustmentPct > 0 ? "+" : ""}
                          {s.costAdjustmentPct} % Achat
                        </span>
                      </td>
                      <td style={{ textAlign: "right", fontWeight: 600 }}>{fmtDt(s.simulatedGrossMargin)}</td>
                      <td
                        style={{
                          textAlign: "right",
                          fontWeight: 700,
                          color: s.deltaMarginDt < 0 ? "#dc2626" : s.deltaMarginDt > 0 ? "#10b981" : "inherit",
                        }}
                      >
                        {s.deltaMarginDt > 0 ? "+" : ""}
                        {fmtDt(s.deltaMarginDt)}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {s.markupRatePct === null ? ND : s.markupRatePct.toFixed(1) + " %"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
export default ForecastingView
