/** Deterministic, agency-scoped proactive signals; no LLM and no ERP actions. */
import crypto from "node:crypto"
import {buildAnalyticsInsights} from "../analytics-insights.js"
import {buildDecisionIntelligence} from "../decision-intelligence.js"
import {filteredSales,type Dataset} from "../services.js"
import type {AgentKey,MissionToolFact} from "./workspace.js"

export const ALERT_KINDS=["stock_below_reorder","overdue_receivables","revenue_decline","important_customer_inactive","low_margin"] as const
export type AlertKind=typeof ALERT_KINDS[number]
export type AlertPolicy={
  enabled:boolean;revenueDeclinePercent:number;overdueTnd:number;stockAlertEnabled:boolean;cooldownDays:number;
  inactiveDays?:number;importantCustomerMinTnd?:number;lowMarginPercent?:number;
  inactiveAlertEnabled?:boolean;marginAlertEnabled?:boolean;emailEnabled?:boolean;whatsappEnabled?:boolean;
}
export const ALERT_DEFAULTS:Required<AlertPolicy>={
  enabled:true,revenueDeclinePercent:20,overdueTnd:1000,stockAlertEnabled:true,cooldownDays:7,
  inactiveDays:90,importantCustomerMinTnd:1000,lowMarginPercent:10,
  inactiveAlertEnabled:true,marginAlertEnabled:true,emailEnabled:false,whatsappEnabled:false,
}
export const effectivePolicy=(policy?:AlertPolicy)=>({...ALERT_DEFAULTS,...policy})
export type AlertCandidate={kind:AlertKind;severity:"medium"|"high";agent:Exclude<AgentKey,"director">;fact:MissionToolFact}
export type AlertOrigin={version:"alert-handoff-v1";signalId:string;kind:AlertKind;source:string;asOf:string;
  fingerprint:string;policy:Required<AlertPolicy>;fact:MissionToolFact}
export const ALERT_REVIEW_TOOL="alerts.recommendation_review"
const fmt=(n:number)=>n.toFixed(3)+" TND"
const valid=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)
const msDay=86400000
const day=(s:string)=>Date.parse(s+"T00:00:00Z")
const oldest=(s:string,days:number)=>new Date(day(s)-days*msDay).toISOString().slice(0,10)
const milli=(v:number)=>Math.round(v*1000)
const ref=(prefix:string,agency:string,id:string)=>prefix+":"+agency+":"+id
const hash=(x:unknown)=>crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex")
export const factKey=(fact:MissionToolFact)=>hash(fact)
export function alertFingerprint(data:Dataset,agency:string){
  const h=crypto.createHash("sha256").update(JSON.stringify({source:data.metadata.source,asOf:data.metadata.asOf,
    lastUpdated:data.metadata.lastUpdated,revision:data.metadata.snapshotRevision??null,agency}))
  for(const [name,rows] of Object.entries({sales:data.sales,receivables:data.receivables,inventory:data.inventory,
    collections:data.collections??[],supplierDocuments:data.supplierDocuments??[],stockMovements:data.stockMovements??[],
    procurementLines:data.procurementLines??[],customerProfiles:data.customerProfiles??[]})){
    h.update(name)
    for(const r of rows)if(r.agency===agency)h.update(JSON.stringify(r))
  }
  return h.digest("hex")
}
export function alertSourceFresh(data:Dataset,at:string){
  const age=Date.parse(at)-day(data.metadata.asOf)
  return Number.isFinite(age)&&age>=0&&age<=90*msDay
}
export function evaluateAgencyAlerts(data:Dataset,agency:string,input:AlertPolicy):AlertCandidate[]{
  const p=effectivePolicy(input),asOf=data.metadata.asOf
  if(!p.enabled||!Number.isFinite(day(asOf)))return []
  const candidates:AlertCandidate[]=[]
  const push=(kind:AlertKind,severity:AlertCandidate["severity"],agent:AlertCandidate["agent"],title:string,explanation:string,actionType:string,evidence:string[])=>{
    candidates.push({kind,severity,agent,fact:{title,explanation,actionType,evidence:[...new Set(evidence)].sort().slice(0,15).map(x=>x.slice(0,240))}})
  }
  const filters={agencies:[agency],to:asOf}
  // Shared DS engines omit non-admissible/ambiguous stock and receivable records.
  const d=buildDecisionIntelligence(data,filters)
  if(p.stockAlertEnabled&&d.stock.status==="available"&&d.stock.belowThreshold>0){
    // Exclusive status: a dormant or never-sold article below its threshold is not a rupture risk.
    const rows=d.stock.rows.filter(r=>r.stockStatus==="below_threshold")
    push("stock_below_reorder","high","supply_chain_intelligence","Risque de rupture · stock sous seuil",
      d.stock.belowThreshold+" référence(s) sous le seuil ; vérifier réservations, délais et transfert éventuel. Écart au seuil ERP, pas une prévision de rupture.",
      "review_stock_replenishment",rows.map(r=>ref("stock",agency,r.reference)))
  }
  if(d.cash.status==="available"&&valid(d.cash.overdueTnd)&&d.cash.overdueTnd>0&&d.cash.overdueTnd>=p.overdueTnd){
    push("overdue_receivables","high","financial_strategy","Créances échues à vérifier",
      fmt(d.cash.overdueTnd)+" échus à l’arrêté ; contrôler règlements et litiges avant une relance manuelle.",
      "review_receivables",d.cash.rows.filter(r=>r.daysOverdue>0).map(r=>ref("invoice",agency,r.invoiceId)))
  }
  const insights=buildAnalyticsInsights(data,filters)
  const change=insights.summary.monthlyChangePercent
  const closed=insights.months.filter(m=>m.closed).slice(-2)
  if(change!==null&&change<=-p.revenueDeclinePercent&&closed.length===2){
    push("revenue_decline","medium","revenue_growth","Baisse du CA entre mois clos",
      "Variation "+change.toFixed(2)+" % entre "+closed[0].month+" ("+fmt(closed[0].revenue)+") et "+closed[1].month+
      " ("+fmt(closed[1].revenue)+") ; examiner volumes, mix et portefeuille, sans présumer la cause.",
      "review_revenue_decline",closed.map(m=>ref("sales_month",agency,m.month)))
  }
  const from=oldest(asOf,365)
  const sales=filteredSales({...filters,from},data).filter(r=>valid(r.revenue)&&r.date<=asOf)
  if(p.inactiveAlertEnabled){
    const clients=new Map<string,{net:number;last:string}>()
    for(const r of sales){
      if(!r.customerId)continue
      const c=clients.get(r.customerId)??{net:0,last:""}
      c.net+=milli(r.revenue)
      if(r.revenue>0&&r.date>c.last)c.last=r.date
      clients.set(r.customerId,c)
    }
    const inactive=[...clients].filter(([,c])=>c.last&&c.net>0&&c.net>=milli(p.importantCustomerMinTnd)&&day(asOf)-day(c.last)>=p.inactiveDays*msDay)
      .sort((a,b)=>b[1].net-a[1].net||a[0].localeCompare(b[0]))
    if(inactive.length){
      const total=inactive.reduce((n,[,c])=>n+c.net,0)/1000
      push("important_customer_inactive","high","revenue_growth","Clients importants inactifs",
        inactive.length+" client(s) sans vente positive observée depuis au moins "+p.inactiveDays+" j ; CA net historique cumulé "+fmt(total)+
        " sur 12 mois glissants. Seuil "+fmt(p.importantCustomerMinTnd)+" par client. Activité observée, pas probabilité de churn.",
        "review_customer_reactivation",inactive.slice(0,15).map(([id])=>ref("customer",agency,id)))
    }
  }
  if(p.marginAlertEnabled&&!data.metadata.source.includes("Database/extractions")){
    const products=new Map<string,{revenue:number;cost:number;complete:boolean}>()
    for(const r of sales){
      if(!r.productId)continue
      const g=products.get(r.productId)??{revenue:0,cost:0,complete:true}
      g.revenue+=milli(r.revenue)
      if(valid(r.cost))g.cost+=milli(r.cost);else g.complete=false
      products.set(r.productId,g)
    }
    const low=[...products].filter(([,g])=>g.complete&&g.revenue>0&&(g.revenue-g.cost)/g.revenue*100<=p.lowMarginPercent)
      .sort((a,b)=>(a[1].revenue-a[1].cost)/a[1].revenue-(b[1].revenue-b[1].cost)/b[1].revenue||a[0].localeCompare(b[0]))
    if(low.length)push("low_margin","medium","business_strategy","Articles à marge faible",
      low.length+" article(s) avec marge brute ≤ "+p.lowMarginPercent+" % et coûts complets sur 12 mois glissants ; vérifier coûts, remises et avoirs. Aucun prix modifié.",
      "review_low_margin",low.slice(0,15).map(([id])=>ref("product",agency,id)))
  }
  return candidates
}
