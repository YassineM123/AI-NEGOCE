import crypto from "node:crypto"
import { z } from "zod"
import { analyticsSnapshotId } from "../analytics-platform.js"
import { buildAnalyticsInsights } from "../analytics-insights.js"
import { DORMANT_STOCK_THRESHOLD_DAYS } from "../analytics-kpis.js"
import { evaluateAgenticForecast } from "../agents/predictive.js"
import { overview, type Dataset } from "../services.js"
import type { Actor, AgenticWorkspaceData } from "../agents/workspace.js"
import type { DeliveryStatus } from "../agents/alert-delivery.js"
import type { AgencyScope, Role } from "../auth.js"
import { hasPermission } from "../permissions.js"

export const SECTIONS = ["sales","finance","stock","forecast","operations"] as const
export const CADENCES = ["daily","weekly","monthly"] as const
export type Section = typeof SECTIONS[number]
export type Cadence = typeof CADENCES[number]
const date=z.iso.date()
const title=z.string().trim().min(1).max(100).refine(s=>!/[\x00-\x1f\x7f]/.test(s))
const agency=z.string().trim().min(1).max(80)
const sections=z.array(z.enum(SECTIONS)).min(1).max(SECTIONS.length).refine(s=>new Set(s).size===s.length)
export const reportInputSchema=z.object({title,agency,sections,from:date,to:date}).strict().refine(x=>x.from<=x.to&&Date.parse(x.to)-Date.parse(x.from)<=5*366*86400000)
export const scheduleInputSchema=z.object({title,agency,sections,cadence:z.enum(CADENCES),enabled:z.boolean(),emailEnabled:z.boolean()}).strict().refine(x=>!x.emailEnabled||x.agency!=="all")
export type ReportInput=z.infer<typeof reportInputSchema>
export type ScheduleInput=z.infer<typeof scheduleInputSchema>
export type ReportSchedule=ScheduleInput&{id:string;createdBy:string;createdAt:string;updatedAt:string;lastKey?:string;lastStatus?:"generated"|"source_incomplete"|"capacity_reached"|"agency_unavailable";lastRunAt?:string}
export type Metric={label:string;value:number|string|null;unit?:string;note?:string}
export type ReportSection={key:Section;title:string;metrics:Metric[]}
export type ReportEmail={id:string;status:DeliveryStatus;createdAt:string;updatedAt:string;leaseUntil?:string;code?:string}
export type SavedReport={id:string;title:string;createdBy:string;createdAt:string;scope:AgencyScope;agency:string;from:string;to:string;effectiveTo:string;asOf:string;source:string;snapshotId:string;synthetic:boolean;sections:ReportSection[];warnings:string[];scheduleId?:string;scheduleKey?:string;email?:ReportEmail
  /** REP-01: revision of the analytics dataset the report was computed from (null = unversioned source). */
  datasetRevision?:number|null
  /** REP-01: SHA-256 of the report content, see reportFingerprint. Absent on reports stored before it existed. */
  fingerprint?:string}
/** Canonical JSON: object keys sorted, arrays in order, undefined dropped. Same content → same text. */
export function canonicalJson(value:unknown):string{
  if(Array.isArray(value))return "["+value.map(v=>canonicalJson(v===undefined?null:v)).join(",")+"]"
  if(value&&typeof value==="object")return "{"+Object.entries(value as Record<string,unknown>).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+":"+canonicalJson(v)).join(",")+"}"
  return JSON.stringify(value)??"null"
}
/**
 * REP-01 — content fingerprint of a report: SHA-256 over the canonical JSON of its scope, period,
 * dataset identity (source, as-of date, revision) and every section, metric and warning.
 * The identifier, title, author and generation time are NOT part of it: two generations of the
 * same report on the same data carry the same fingerprint, and any changed figure changes it.
 */
export function reportFingerprint(r:Pick<SavedReport,"scope"|"agency"|"from"|"to"|"effectiveTo"|"asOf"|"source"|"synthetic"|"sections"|"warnings"|"datasetRevision">){
  return crypto.createHash("sha256").update(canonicalJson({version:1,scope:r.scope,agency:r.agency,from:r.from,to:r.to,effectiveTo:r.effectiveTo,
    dataset:{source:r.source,asOf:r.asOf,revision:r.datasetRevision??null,synthetic:r.synthetic},sections:r.sections,warnings:r.warnings})).digest("hex")
}
/** French names of the sections (workbook tabs); the keys stay the stable identifiers. */
export const SECTION_LABELS:Record<Section,string>={sales:"Ventes",finance:"Finance",stock:"Stock et achats",forecast:"Prévision",operations:"Activité agents"}
const FORECAST_STATUS:Record<string,string>={backtested_pilot:"Pilote admissible (backtest)",insufficient_history:"Historique insuffisant",rejected_backtest:"Backtest rejeté"}
export const isGlobalAdmin=(a:Actor)=>a.role==="admin"&&a.agencies.includes("*")
export function canSection(a:Actor,key:Section){
  const role=a.role as Role
  if(!hasPermission(role,"analytics.bi.read"))return false
  if(key==="forecast")return hasPermission(role,"analytics.ds.read")
  if(key==="operations")return ["admin","manager"].includes(role)&&hasPermission(role,"agentic.read")
  if(key==="finance"||key==="stock")return role!=="commercial"
  return true
}
export function canReadReport(a:Actor,r:SavedReport){
  return (r.createdBy===a.id||isGlobalAdmin(a))&&
    (a.agencies.includes("*")||(r.scope!=="*"&&r.scope.every(x=>a.agencies.includes(x))))&&
    r.sections.every(s=>canSection(a,s.key))
}
export function agencyExists(data:Dataset,agency:string){
  return agency==="all"||[data.sales,data.receivables,data.inventory,data.collections??[],data.supplierDocuments??[],data.stockMovements??[],data.procurementLines??[],data.customerProfiles??[]].some(rows=>rows.some(r=>r.agency===agency))
}
export function performance(w:AgenticWorkspaceData,scope:AgencyScope,from?:string,to?:string){
  const visible=(agency:string)=>scope==="*"||scope.includes(agency)
  const dateIn=(at:string)=>!from&&!to||(!from||at.slice(0,10)>=from)&&(!to||at.slice(0,10)<=to)
  const missions=w.missions.filter(m=>visible(m.agency)&&dateIn(m.createdAt))
  const approvals=w.approvals.filter(a=>visible(a.agency)&&dateIn(a.createdAt))
  const signals=w.signals.filter(s=>visible(s.agency)&&dateIn(s.createdAt))
  const messages=w.messages.filter(m=>visible(m.agency)&&m.role==="assistant"&&!!m.model&&m.model!=="rules-engine-v1"&&dateIn(m.createdAt))
  const durations=missions.flatMap(m=>{
    const e=m.execution
    if(!e?.completedAt||e.status!=="completed")return []
    const n=Date.parse(e.completedAt)-Date.parse(e.startedAt)
    return Number.isFinite(n)&&n>=0?[n]:[]
  })
  const reviews=approvals.flatMap(a=>{
    if(!a.reviewedAt)return []
    const n=Date.parse(a.reviewedAt)-Date.parse(a.createdAt)
    return Number.isFinite(n)&&n>=0?[n]:[]
  })
  const measured=messages.filter(m=>typeof m.usage?.totalTokens==="number")
  const agents=["revenue_growth","financial_strategy","supply_chain_intelligence","business_strategy","director"].map(agent=>({agent,missions:missions.filter(m=>m.agent===agent).length,reviewed:missions.filter(m=>m.agent===agent&&m.status==="reviewed").length}))
  const avg=(values:number[])=>values.length?Math.round(values.reduce((s,v)=>s+v,0)/values.length/1000):null
  return {missions:missions.length,reviewed:missions.filter(m=>m.status==="reviewed").length,
    pending:approvals.filter(a=>a.status==="pending").length,approved:approvals.filter(a=>a.status==="approved").length,
    rejected:approvals.filter(a=>a.status==="rejected").length,signals:signals.length,
    openSignals:signals.filter(s=>!s.acknowledgedAt&&!s.supersededAt&&!s.missionId).length,
    manualHandoffs:w.actions.filter(a=>visible(a.agency)&&dateIn(a.createdAt)).length,
    avgExecutionSeconds:avg(durations),avgReviewSeconds:avg(reviews),
    llmResponses:messages.length,tokenMeasuredResponses:measured.length,
    measuredTokens:measured.length?measured.reduce((n,m)=>n+(m.usage?.totalTokens??0),0):null,agents}
}
export function buildReport(org:string,actor:Actor,scope:AgencyScope,input:ReportInput,data:Dataset,w:AgenticWorkspaceData,at:string,synthetic:boolean):SavedReport{
  const asOf=data.metadata.asOf
  const effectiveTo=input.to<asOf?input.to:asOf
  if(!date.safeParse(asOf).success||input.from>effectiveTo)throw new Error("REPORT_PERIOD_UNAVAILABLE")
  const filters={agencies:scope,from:input.from,to:effectiveTo}
  const i=buildAnalyticsInsights(data,filters),k=overview(filters,data),m=i.modules
  const warnings:string[]=[
    ...(synthetic?["DÉMONSTRATION — données fictives ou pseudonymisées, non rapprochées de l’ERP."]:[]),
    "Lecture seule. Aucun ordre, relance ou transfert ERP exécuté.",
    "N/D = donnée non disponible ou non applicable, jamais remplacé par zéro.",
    ...(input.to>asOf?["Période partielle : la source s’arrête au "+asOf+"."]:[]),
    ...(i.summary.historyTruncated?["Historique mensuel limité aux 36 derniers mois observés."]:[]),
    ...(!i.coverage.agencyAttributionAvailable?["Extraits TND uniquement, ventilation agence non disponible."]:[]),
  ]
  const items:ReportSection[]=[]
  const add=(key:Section,t:string,metrics:Metric[])=>items.push({key,title:t,metrics})
  const row=(label:string,value:number|string|null,unit?:string,note?:string):Metric=>({label,value:typeof value==="number"&&!Number.isFinite(value)?null:value,unit,note})
  // A governed KPI of the contract: its own label and unit; the reason code is kept when it is N/D.
  const kpi=(g:{value:number|null;unit:string;label:string;reason:string|null},note?:string)=>row(g.label,g.value,g.unit==="nb"?undefined:g.unit==="j"?"jours":g.unit,g.value===null&&g.reason?"N/D : "+g.reason:note)
  for(const key of input.sections){
    if(key==="sales"){
      const available=i.summary.salesRows>0
      const scopedAvailable=available&&(scope==="*"||i.coverage.agencyAttributionAvailable)
      add(key,"Ventes & activité",[
        row("CA net HT",scopedAvailable?k.revenue:null,"TND"),row("Documents de vente",scopedAvailable?i.summary.documentCount:null),
        row("Clients observés",scopedAvailable?i.summary.customerCount:null),row("Variation mois clos",scopedAvailable?i.summary.monthlyChangePercent:null,"%"),
        row("Part des 5 premiers clients",scopedAvailable?i.summary.topFiveSharePercent:null,"%"),
        ...(scopedAvailable?[kpi(i.kpis.invoiceCount),kpi(i.kpis.creditNoteCount),kpi(i.kpis.creditNoteAmount),kpi(i.kpis.averageBasket,"Avoirs exclus")]:[]),
        ...i.months.map(x=>row("CA "+x.month,scopedAvailable?x.revenue:null,"TND",x.closed?"Mois clos":"Mois partiel"))])
    }else if(key==="finance"){
      const complete=i.summary.salesRows>0&&k.marginCoverage==="complete"&&i.coverage.costMissingRows===0&&i.coverage.receivablesAvailable
      add(key,"Finance & encaissements",[
        row("Marge brute HT",complete?k.grossMargin:null,"TND","Coûts complets requis"),
        row("Taux de marque",complete?k.grossMarginPercent:null,"%","Marge brute / CA HT"),
        row("Créances nées dans la période",m.receivables.status==="observed"?m.receivables.outstanding:null,"TND","Factures émises sur la période, solde au "+asOf),
        row("Créances nées dans la période — échu",m.receivables.status==="observed"?m.receivables.overdue:null,"TND","Arrêté au "+asOf),
        row("Encaissements clients constatés",m.cash.status==="observed"?m.cash.total:null,"TND","Pas un solde bancaire"),
        ...(m.receivables.status==="observed"?m.receivables.buckets.map(b=>row("Créances de la période — "+b.label,b.amount,"TND")):[]),
        row("Encours clients à la date d’arrêté",m.debtPortfolio.status==="observed_current_snapshot"?m.debtPortfolio.outstanding:null,"TND","Portefeuille ouvert au "+asOf),
        row("Encours clients échu à la date d’arrêté",m.debtPortfolio.status==="observed_current_snapshot"?m.debtPortfolio.overdue:null,"TND","Portefeuille ouvert au "+asOf),
        kpi(i.kpis.dsoDays,"Arrêté au "+asOf),kpi(i.kpis.averageSettlementDays,"Factures soldées, règlements de la période")
      ])
    }else if(key==="stock"){
      add(key,"Stock & achats",[
        row("Valeur du stock",m.stock.status==="observed_current_snapshot"?m.stock.totalValue:null,"TND","Photo au "+asOf),
        row("Positions de stock",m.stock.status==="observed_current_snapshot"?m.stock.positions:null),
        row("Positions sous seuil",m.stock.status==="observed_current_snapshot"?m.stock.belowReorder:null),
        kpi(i.kpis.stockOutCount),kpi(i.kpis.dormantStockValue,"Sans mouvement depuis "+DORMANT_STOCK_THRESHOLD_DAYS+" jours ou plus"),kpi(i.kpis.neverSoldStockValue),
        row("Factures fournisseurs (liées)",m.purchases.status==="observed"?m.purchases.invoiceAmount:null,"TND"),
        row("Nombre de factures fournisseurs",m.purchases.status==="observed"?m.purchases.invoiceCount:null),
        row("Délai commande → facture",m.purchases.status==="observed"?m.purchases.averageOrderToInvoiceDays:null,"jours")
      ])
    }else if(key==="forecast"){
      const pilot=evaluateAgenticForecast(data,filters)
      warnings.push(...pilot.warnings)
      add(key,"Data Science — prévision CA",[
        row("Statut",FORECAST_STATUS[pilot.status]??pilot.status),row("Version",pilot.model.version),row("Mois d’entraînement",pilot.trainingMonths),
        row("WAPE de backtest",pilot.backtest.wape===null?null:pilot.backtest.wape*100,"%"),
        row("Biais de backtest",pilot.backtest.bias===null?null:pilot.backtest.bias*100,"%"),
        ...pilot.predictions.flatMap(p=>[row("CA prévu "+p.month,p.revenueTnd,"TND"),row("Borne empirique basse",p.lowerTnd,"TND"),row("Borne empirique haute",p.upperTnd,"TND")])
      ])
    }else{
      const p=performance(w,scope,input.from,effectiveTo)
      add(key,"Activité Agentic AI",[
        row("Missions créées",p.missions),row("Missions revues (état actuel)",p.reviewed),
        row("Approbations en attente",p.pending),row("Approbations acceptées",p.approved),
        row("Approbations rejetées",p.rejected),row("Dossiers manuels approuvés",p.manualHandoffs),
        row("Alertes créées",p.signals),row("Alertes ouvertes (état actuel)",p.openSignals),
        row("Durée moyenne exécution terminée",p.avgExecutionSeconds,"s"),row("Durée moyenne revue",p.avgReviewSeconds,"s"),
        row("Réponses LLM enregistrées",p.llmResponses),row("Réponses avec tokens mesurés",p.tokenMeasuredResponses),
        row("Tokens mesurés uniquement",p.measuredTokens,"tokens")
      ])
      warnings.push("Activité filtrée par date de création (UTC), états actuels ; aucun ROI financier supposé. Historique conversationnel soumis à rétention.")
    }
  }
  const content={scope,agency:input.agency,from:input.from,to:input.to,effectiveTo,asOf,source:data.metadata.source,
    datasetRevision:data.metadata.snapshotRevision??null,synthetic,sections:items,warnings}
  return {id:crypto.randomUUID(),title:input.title,createdBy:actor.id,createdAt:at,...content,
    snapshotId:analyticsSnapshotId(org,scope,data,input.from,effectiveTo),fingerprint:reportFingerprint(content)}
}
/** One slot per calendar period, 08:00 Tunisia. No missed-slot backfill. */
export function scheduleWindow(cadence:Cadence,at:string){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Tunis",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(new Date(at))
  const part=(k:string)=>Number(parts.find(p=>p.type===k)?.value)
  const day=new Date(Date.UTC(part("year"),part("month")-1,part("day")))
  if(part("hour")<8)return null
  const end=new Date(day);const start=new Date(day)
  if(cadence==="weekly"){
    const offset=(day.getUTCDay()+6)%7
    end.setUTCDate(end.getUTCDate()-offset-1);start.setTime(end.getTime());start.setUTCDate(start.getUTCDate()-6)
  }else if(cadence==="monthly"){
    end.setUTCDate(0);start.setTime(end.getTime());start.setUTCDate(1)
  }else{end.setUTCDate(end.getUTCDate()-1);start.setTime(end.getTime())}
  const from=start.toISOString().slice(0,10),to=end.toISOString().slice(0,10)
  return {from,to,key:cadence+":"+to}
}
