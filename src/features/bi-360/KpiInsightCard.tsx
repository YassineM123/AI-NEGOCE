import React, { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
export interface KpiInsightDetail { label: string; value: string }
export interface KpiInsightSeriesPoint { label: string; value: number; formattedValue?: string }
interface KpiInsightCardProps {
  title: string; value: string; formula: string; analysis: string
  comparison?: string | null; period?: string; source?: string
  details?: KpiInsightDetail[]; series?: KpiInsightSeriesPoint[]; children: React.ReactNode
}
export const KpiInsightCard: React.FC<KpiInsightCardProps> = ({
  title,value,formula,analysis,comparison,period,source="API BI 360",details=[],series=[],children,
}) => {
  const [open,setOpen]=useState(false)
  const triggerRef=useRef<HTMLDivElement>(null)
  const closeRef=useRef<HTMLButtonElement>(null)
  const uid=useId().replace(/:/g,"")
  const tooltipId="bi-kpi-tip-"+uid
  const dialogTitleId="bi-kpi-dialog-title-"+uid
  const maxSeries=Math.max(1,...series.map(point=>Math.abs(point.value)))
  useEffect(()=>{
    if(!open)return
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();setOpen(false)}}
    document.addEventListener("keydown",onKeyDown)
    closeRef.current?.focus()
    return ()=>{document.removeEventListener("keydown",onKeyDown);triggerRef.current?.focus()}
  },[open])
  return (
    <>
      <div ref={triggerRef} className="bi-kpi-card bi-kpi-insight" role="button" tabIndex={0}
        aria-haspopup="dialog" aria-label={"Afficher l'analyse du KPI "+title+" : "+value}
        aria-describedby={tooltipId} onClick={()=>setOpen(true)}
        onKeyDown={event=>{if(event.target!==event.currentTarget)return;if(event.key==="Enter"||event.key===" "){event.preventDefault();setOpen(true)}}}>
        {children}
        <span className="bi-kpi-insight-indicator" aria-hidden="true">i</span>
        <div id={tooltipId} className="bi-kpi-hover-analysis" role="tooltip">
          <strong>Analyse rapide</strong><p>{analysis}</p>
          {comparison?<small>{comparison}</small>:null}
          <span className="bi-kpi-hover-action">Cliquer pour le détail</span>
        </div>
      </div>
      {open?createPortal(
        <div className="bi-kpi-dialog-backdrop"
          onMouseDown={event=>{if(event.target===event.currentTarget)setOpen(false);event.stopPropagation()}}
          onClick={event=>event.stopPropagation()}>
          <section className="bi-kpi-dialog" role="dialog" aria-modal="true" aria-labelledby={dialogTitleId} onClick={event=>event.stopPropagation()}>
            <header className="bi-kpi-dialog-header">
              <div><span className="bi-kpi-dialog-eyebrow">DÉTAIL DE L’INDICATEUR</span><h2 id={dialogTitleId}>{title}</h2></div>
              <button ref={closeRef} type="button" className="bi-kpi-dialog-close" aria-label="Fermer le détail KPI" onClick={()=>setOpen(false)}>×</button>
            </header>
            <div className="bi-kpi-dialog-current"><span>Valeur actuelle</span><strong>{value}</strong></div>
            <section className="bi-kpi-dialog-section"><h3>Analyse</h3><p>{analysis}</p></section>
            <section className="bi-kpi-dialog-section"><h3>Calcul de l’indicateur</h3><p>{formula}</p></section>
            <section className="bi-kpi-dialog-section"><h3>Comparaison</h3><p>{comparison||"Aucune valeur de comparaison historique n’est fournie pour cet indicateur sur cette source."}</p></section>
            {details.length>0?<section className="bi-kpi-dialog-section"><h3>Informations associées</h3>
              <dl className="bi-kpi-detail-list">{details.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
            </section>:null}
            {series.length>0?<section className="bi-kpi-dialog-section"><h3>Évolution / répartition disponible</h3>
              <div className="bi-kpi-detail-series">{series.slice(0,8).map(point=><div className="bi-kpi-detail-series-row" key={point.label}>
                <span>{point.label}</span><div className="bi-kpi-detail-series-track"><span style={{width:Math.max(0,Math.min(100,Math.abs(point.value)/maxSeries*100))+"%"}}/></div>
                <strong>{point.formattedValue||String(point.value)}</strong>
              </div>)}</div>
            </section>:null}
            <footer className="bi-kpi-dialog-meta">{period?<span>Période : {period}</span>:null}<span>Source : {source}</span></footer>
          </section>
        </div>,document.body
      ):null}
    </>
  )
}
export default KpiInsightCard
