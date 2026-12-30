import React from "react"
import type { FinanceResponse } from "./types"
import { KpiInsightCard } from "./KpiInsightCard"
import { MoneyDisplay, ND, fmtDt, fmtInt, reasonLabel, unavailableText } from "./formatters"

interface FinanceViewProps {
  data: FinanceResponse | null
  loading: boolean
  onDrillDownCustomer?: (id: string, name: string) => void
  onCopilotAnalyze?: (subject: string, context: Record<string, unknown>) => void
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  data,
  loading,
  onDrillDownCustomer,
  onCopilotAnalyze,
}) => {
  if (loading && !data) {
    return (
      <div className="bi-container">
        <div className="bi-kpi-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bi-kpi-card bi-skeleton" style={{ height: "105px" }} />
          ))}
        </div>
      </div>
    )
  }

  if (!data) return null

  const k = data.kpis
  const openInvoicesCount = data.agingBuckets.reduce((sum, b) => sum + b.invoicesCount, 0)
  const over90Amount = data.agingBuckets
    .filter((b) => b.bucket === "91-120" || b.bucket === "120+")
    .reduce((sum, b) => sum + b.amount, 0)
  const dsoText = k.dsoDays === null ? unavailableText(k.dsoDaysReason) : Math.round(k.dsoDays) + " jours"
  const overdueDelayText =
    k.averagePaymentDelayDays === null
      ? ND + " (" + reasonLabel(k.averagePaymentDelayDaysReason) + ")"
      : Math.round(k.averagePaymentDelayDays) + " jours"
  const payablesText = unavailableText(k.totalSupplierPayablesReason)
  const schedule = data.receivablesDueSchedule

  return (
    <div className="bi-container">
      {/* 1. Finance & Receivables KPIs */}
      <div className="bi-kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
        <KpiInsightCard title="Créances clients totales TTC" value={fmtDt(k.totalReceivables)} formula="Somme des soldes ouverts des créances clients TTC." analysis={"L’encours client total à recouvrer est de "+fmtDt(k.totalReceivables)+". Il regroupe les factures non soldées, qu’elles soient échues ou non."} period={data.range.from + " au " + data.range.to} source="API BI 360 · Finance" details={[{label:"Créances échues",value:fmtDt(k.overdueReceivables)},{label:"Part échue",value:k.overduePct.toFixed(1)+" %"},{label:"Clients débiteurs suivis",value:fmtInt(data.topDebtorCustomers.length)}]} series={data.agingBuckets.map(b=>({label:b.label,value:b.amount,formattedValue:fmtDt(b.amount)}))}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Créances clients totales (TTC)</span>
            <span className="bi-kpi-formula-info" title="Solde non réglé de l'ensemble des factures de vente TTC émises">ⓘ</span>
          </div>
          <div className="bi-kpi-value">
            <MoneyDisplay value={k.totalReceivables} />
          </div>
          <div className="bi-kpi-footer">
            <span className="bi-delta-pill neutral">{fmtInt(openInvoicesCount)} facture(s) ouverte(s)</span>
            <span className="bi-kpi-subtitle">Encours client total</span>
          </div>
        </KpiInsightCard>

        <KpiInsightCard title="Créances échues" value={fmtDt(k.overdueReceivables)} formula="Somme des soldes ouverts dont la date d’échéance est antérieure à la date d’arrêté." analysis={fmtDt(k.overdueReceivables)+" de créances sont échues, soit "+k.overduePct.toFixed(1)+" % de l’encours client. Les tranches d’ancienneté et les principaux débiteurs permettent de prioriser les relances."} period={data.range.from + " au " + data.range.to} source="API BI 360 · Finance" details={[{label:"Créances totales",value:fmtDt(k.totalReceivables)},{label:"Part échue",value:k.overduePct.toFixed(1)+" %"},{label:"Créances échues depuis plus de 90 jours",value:fmtDt(over90Amount)}]} series={data.agingBuckets.map(b=>({label:b.label,value:b.amount,formattedValue:fmtDt(b.amount)}))}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Créances échues (En retard)</span>
            <span className="bi-kpi-formula-info" title="Créances dont la date d'échéance contractuelle est dépassée">ⓘ</span>
          </div>
          <div className="bi-kpi-value">
            <MoneyDisplay value={k.overdueReceivables} color="var(--red, #d04444)" />
          </div>
          <div className="bi-kpi-footer">
            <span className="bi-delta-pill negative">{k.overduePct.toFixed(1)} % échues</span>
            <span className="bi-kpi-subtitle">Risque d'impayé</span>
          </div>
        </KpiInsightCard>

        <KpiInsightCard title="DSO · Délai moyen de recouvrement" value={dsoText} formula="(Créances TTC ouvertes ÷ ventes TTC des 90 derniers jours) × 90. Calcul appliqué par l’API BI 360." analysis={k.dsoDays===null?"Le DSO n’est pas calculable : "+reasonLabel(k.dsoDaysReason)+". Aucune valeur par défaut n’est affichée.":k.dsoDays>90?"Le DSO est de "+Math.round(k.dsoDays)+" jours. Il dépasse la fenêtre de 90 jours utilisée par le calcul ; il faut examiner les échéances et la composition de l’encours.":"Le DSO est de "+Math.round(k.dsoDays)+" jours, dans la fenêtre de 90 jours utilisée par le calcul."} period={data.range.from + " au " + data.range.to} source="API BI 360 · Finance" details={[{label:"Créances totales",value:fmtDt(k.totalReceivables)},{label:"Créances échues",value:fmtDt(k.overdueReceivables)},{label:"Retard moyen des créances échues ouvertes",value:overdueDelayText}]}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">DSO (Délai moyen recouvrement)</span>
            <span className="bi-kpi-formula-info" title="Days Sales Outstanding : (Créances TTC / ventes TTC des 90 derniers jours) * 90">ⓘ</span>
          </div>
          <div className="bi-kpi-value">
            {k.dsoDays === null ? (
              <span className="bi-money" title={dsoText}><span className="bi-money-int">{ND}</span></span>
            ) : (
              <span className="bi-money"><span className="bi-money-int">{Math.round(k.dsoDays)}</span><span className="bi-money-unit">jours</span></span>
            )}
          </div>
          <div className="bi-kpi-footer">
            {k.dsoDays !== null && (
              <span className={`bi-delta-pill ${k.dsoDays > 90 ? "negative" : "neutral"}`}>
                {k.dsoDays > 90 ? "> 90 j" : "≤ 90 j"}
              </span>
            )}
            <span className="bi-kpi-subtitle">
              {k.dsoDays === null ? "Non disponible — " + reasonLabel(k.dsoDaysReason) : "Fenêtre de calcul : 90 jours"}
            </span>
          </div>
        </KpiInsightCard>

        <KpiInsightCard title="Achats facturés cumulés TTC" value={fmtDt(k.supplierInvoicedTtc)} formula="Somme des factures fournisseurs TTC non annulées, toutes périodes confondues." analysis={"Le cumul des factures fournisseurs est de "+fmtDt(k.supplierInvoicedTtc)+". Ce montant n’est pas un encours de dettes : les règlements fournisseurs ne sont pas dans le modèle, le solde restant dû n’est donc pas calculable."} period={"Cumul arrêté au " + data.asOf} source="API BI 360 · Finance" details={[{label:"Dettes fournisseurs",value:payablesText},{label:"Encaissements clients sur la période",value:fmtDt(k.totalCollectedPeriod)},{label:"Retard moyen des créances échues ouvertes",value:overdueDelayText}]}>
          <div className="bi-kpi-card-header">
            <span className="bi-kpi-title">Achats facturés cumulés (TTC)</span>
            <span className="bi-kpi-formula-info" title="Cumul des factures fournisseurs TTC non annulées, toutes périodes. Ce n'est pas un encours de dettes">ⓘ</span>
          </div>
          <div className="bi-kpi-value">
            <MoneyDisplay value={k.supplierInvoicedTtc} />
          </div>
          <div className="bi-kpi-footer">
            <span className="bi-delta-pill neutral">Dettes fournisseurs : {ND}</span>
            <span className="bi-kpi-subtitle">{reasonLabel(k.totalSupplierPayablesReason)}</span>
          </div>
        </KpiInsightCard>
      </div>

      {/* 2. Aging Balance (Balance Âgée) */}
      <div className="bi-panel">
        <div className="bi-panel-header">
          <div>
            <h3 className="bi-panel-title">Balance âgée des créances clients</h3>
            <p className="bi-panel-desc">
              Encours ouverts par retard sur l’échéance : non échu, puis tranches de retard ; les créances sans échéance sont isolées
            </p>
          </div>
          {onCopilotAnalyze && (
            <button
              className="bi-btn bi-btn-copilot"
              style={{ height: "30px", padding: "0 0.65rem", fontSize: "0.75rem" }}
              onClick={() =>
                onCopilotAnalyze("Analyse du risque de recouvrement et créances douteuses", {
                  aging: data.agingBuckets,
                  debtors: data.topDebtorCustomers,
                  kpis: data.kpis,
                })
              }
            >
              ✨ Analyser le recouvrement avec Copilot
            </button>
          )}
        </div>
        <div className="bi-aging-grid">
          {data.agingBuckets.map((bucket) => {
            const toneBorder =
              bucket.tone === "danger"
                ? "var(--red, #d04444)"
                : bucket.tone === "warning"
                  ? "var(--amber, #d88716)"
                  : bucket.tone === "info"
                    ? "var(--blue, #2d6cdf)"
                    : "var(--green, #15956f)"

            return (
              <div key={bucket.bucket} className="bi-aging-card" style={{ borderLeft: `4px solid ${toneBorder}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className="bi-aging-label">{bucket.label}</span>
                  <span
                    className={`bi-badge-pill ${
                      bucket.tone === "danger"
                        ? "danger"
                        : bucket.tone === "warning"
                          ? "warning"
                          : bucket.tone === "info"
                            ? "info"
                            : "success"
                    }`}
                  >
                    {bucket.sharePct.toFixed(1)} %
                  </span>
                </div>
                <div className="bi-aging-amount">
                  <MoneyDisplay value={bucket.amount} />
                </div>
                <div className="bi-aging-count">{fmtInt(bucket.invoicesCount)} facture(s) en attente</div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 3. Top Debtors & Inflow Projections */}
      <div className="bi-section-grid">
        {/* Top Debtors Table */}
        <div className="bi-panel">
          <div className="bi-panel-header">
            <div>
              <h3 className="bi-panel-title">Top 10 Clients débiteurs</h3>
              <p className="bi-panel-desc">Encours les plus volumineux et dépassements d'échéances</p>
            </div>
          </div>
          <div className="bi-table-wrap">
            <table className="bi-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Agence</th>
                  <th style={{ textAlign: "right" }}>Encours total</th>
                  <th style={{ textAlign: "right" }}>Dont échu</th>
                  <th style={{ textAlign: "right" }}>Retard max</th>
                  <th>Statut limite</th>
                </tr>
              </thead>
              <tbody>
                {data.topDebtorCustomers.map((d) => (
                  <tr
                    key={d.customerId}
                    style={{ cursor: onDrillDownCustomer ? "pointer" : "default" }}
                    onClick={() => onDrillDownCustomer && onDrillDownCustomer(d.customerId, d.name)}
                  >
                    <td style={{ fontWeight: 600 }}>{d.name}</td>
                    <td>{d.agency}</td>
                    <td style={{ textAlign: "right", fontWeight: 700 }}>{fmtDt(d.outstandingAmount)}</td>
                    <td style={{ textAlign: "right", color: d.overdueAmount > 0 ? "var(--red, #d04444)" : "inherit", fontWeight: d.overdueAmount > 0 ? 600 : 400 }}>
                      {fmtDt(d.overdueAmount)}
                    </td>
                    <td style={{ textAlign: "right", color: d.oldestDueDays > 60 ? "var(--red, #d04444)" : "var(--muted)" }}>
                      {d.oldestDueDays > 0 ? `${d.oldestDueDays} j` : "À jour"}
                    </td>
                    <td>
                      {d.isOverLimit ? (
                        <span className="bi-badge-pill danger">Dépassement crédit</span>
                      ) : (
                        <span className="bi-badge-pill success">Autorisé</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Due-date schedule of the open receivables (contractual calendar, not a forecast) */}
        <div className="bi-panel">
          <div className="bi-panel-header">
            <div>
              <h3 className="bi-panel-title">Échéancier des créances ouvertes</h3>
              <p className="bi-panel-desc">
                Encours ventilé par date d’échéance contractuelle. Ce n’est pas une prévision d’encaissement.
              </p>
            </div>
          </div>
          {schedule === null ? (
            <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
              {unavailableText(data.receivablesDueScheduleReason)}
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              <div
                style={{
                  border: "1px solid var(--line)",
                  borderLeft: "4px solid var(--red, #d04444)",
                  borderRadius: "8px",
                  padding: "0.85rem 1rem",
                  background: "#f8fafc",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: "0.85rem" }}>
                  <span>Déjà échu</span>
                  <span style={{ color: "var(--red, #d04444)" }}>{fmtDt(schedule.overdue.amount)}</span>
                </div>
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "0.35rem" }}>
                  {fmtInt(schedule.overdue.invoicesCount)} facture(s) dont l’échéance est dépassée
                </div>
              </div>
              {schedule.buckets.map((b) => (
                <div
                  key={b.bucket}
                  style={{
                    border: "1px solid var(--line)",
                    borderRadius: "8px",
                    padding: "0.85rem 1rem",
                    background: "#f8fafc",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: "0.85rem" }}>
                    <span>{b.label}</span>
                    <span>{fmtDt(b.amount)}</span>
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "0.35rem" }}>
                    {fmtInt(b.invoicesCount)} facture(s)
                  </div>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: "0.85rem" }}>
                <span>Total = encours ouvert</span>
                <span>{fmtDt(schedule.outstanding)}</span>
              </div>
            </div>
          )}
          <p style={{ color: "var(--muted)", fontSize: "0.75rem", marginTop: "0.75rem" }}>
            Échéancier fournisseurs : {unavailableText(data.supplierPayablesScheduleReason)}.
          </p>
        </div>
      </div>
    </div>
  )
}
export default FinanceView
