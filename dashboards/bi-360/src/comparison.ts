import type { AnalyticsOverview } from "../../../shared/contracts/analytics-platform"
type Unit = "TND" | "%" | "nb" | "jours"
export type ComparisonMetric = { title:string; unit:Unit; get:(x:AnalyticsOverview)=>number|null|undefined }
type Module = Record<string,unknown>
function mod(x:AnalyticsOverview, name:string):Module|undefined {
  return (x.insights?.modules as unknown as Record<string,Module>|undefined)?.[name]
}
function field(x:AnalyticsOverview,module:string,key:string,status="observed"):number|null {
  const m=mod(x,module), v=m?.[key]
  return m?.status===status&&typeof v==="number"&&Number.isFinite(v)?v:null
}
function define(title:string,unit:Unit,get:ComparisonMetric["get"]):ComparisonMetric{return{title,unit,get}}
const count=(x:AnalyticsOverview)=>x.insights?.summary.documentCount
const clients=(x:AnalyticsOverview)=>x.insights?.summary.customerCount
const margin=(x:AnalyticsOverview)=>x.bi.data.marginCoverage==="complete"?x.bi.data.grossMargin:null
export const metricDefinitions:ComparisonMetric[]=[
  define("Chiffre d'affaires HT","TND",x=>x.bi.data.revenue),
  define("Marge brute","TND",margin),
  define("Taux de marge","%",x=>x.bi.data.marginCoverage==="complete"?x.bi.data.grossMarginPercent:null),
  define("Créances clients","TND",x=>x.insights?.coverage.receivablesAvailable===true?x.bi.data.receivables:null),
  define("Documents de vente","nb",count),
  define("Factures distinctes","nb",count),
  define("Clients distincts","nb",clients),
  define("Clients actifs","nb",clients),
  define("Concentration Top 5","%",x=>x.insights?.summary.topFiveSharePercent),
  define("Variation mensuelle","%",x=>x.insights?.summary.monthlyChangePercent),
  define("Panier moyen HT","TND",x=>{const n=count(x);return n?x.bi.data.revenue/n:null}),
  define("Articles distincts","nb",x=>field(x,"articles","productCount")),
  define("Lignes avec coût connu","nb",x=>x.insights?.coverage.costKnownRows),
  define("Couverture des coûts","%",x=>{const n=x.insights?.summary.salesRows;return n?100*(x.insights?.coverage.costKnownRows??0)/n:null}),
  define("Familles analysées","nb",x=>{const m=mod(x,"margin");return m?.status==="observed"&&Array.isArray(m.byFamily)?m.byFamily.length:null}),
  define("Achats fournisseurs HT","TND",x=>field(x,"purchases","invoiceAmount")),
  define("Fournisseurs actifs","nb",x=>field(x,"purchases","supplierCount")),
  define("Commandes documentées","nb",x=>field(x,"purchases","orderCount")),
  define("Délai commande → facture","jours",x=>field(x,"purchases","averageOrderToInvoiceDays")),
  define("Valorisation du stock","TND",x=>field(x,"stock","totalValue","observed_current_snapshot")),
  define("Alertes réapprovisionnement","nb",x=>field(x,"stock","belowReorder","observed_current_snapshot")),
  define("Positions suivies","nb",x=>field(x,"stock","positions","observed_current_snapshot")),
  define("Créances sur la période","TND",x=>field(x,"receivables","outstanding")),
  define("Créances échues","TND",x=>field(x,"receivables","overdue")),
  define("Encaissements enregistrés","TND",x=>field(x,"cash","total")),
  define("Nombre d’encaissements","nb",x=>field(x,"cash","count")),
  define("Lignes de vente analysées","nb",x=>x.bi.data.recordCount),
  define("Coûts manquants","nb",x=>x.bi.data.missingCostRecords)
]
const format=(value:number,unit:Unit|"pts")=>value.toLocaleString("fr-FR",{minimumFractionDigits:unit==="TND"?3:0,maximumFractionDigits:unit==="TND"?3:unit==="%"||unit==="pts"?2:0})+(unit==="nb"?"":" "+unit)
function valid(n:number|null|undefined):n is number{return typeof n==="number"&&Number.isFinite(n)}
export function metricValue(metric:ComparisonMetric,x:AnalyticsOverview):string {const v=metric.get(x);return valid(v)?format(v,metric.unit):"N/D"}
export function comparisonText(title:string,a:AnalyticsOverview,b:AnalyticsOverview):string{
  const metric=metricDefinitions.find(m=>m.title===title)
  if(!metric)return "B : N/D · comparaison non définie pour cet indicateur."
  // Current stock positions cannot stand in for historical period balances.
  if(["Valorisation du stock","Alertes réapprovisionnement","Positions suivies"].includes(title))return "B : N/D · stock à l’arrêté, pas une série historique."
  const av=metric.get(a),bv=metric.get(b)
  if(!valid(av)||!valid(bv))return "B : "+(valid(bv)?format(bv,metric.unit):"N/D")+" · écart N/D"
  const delta=av-bv,sign=delta>0?"+":""
  const relative=metric.unit==="%"||bv===0?null:100*delta/Math.abs(bv)
  return "B : "+format(bv,metric.unit)+" · Δ "+sign+format(delta,metric.unit==="%"?"pts":metric.unit)+(relative===null?"":" ("+(relative>0?"+":"")+format(relative,"%")+")")
}
export function compatibleSnapshots(a:AnalyticsOverview,b:AnalyticsOverview):boolean{
  return a.snapshot.source===b.snapshot.source&&a.snapshot.asOf===b.snapshot.asOf&&a.snapshot.sourceKind===b.snapshot.sourceKind&&a.snapshot.isSynthetic===b.snapshot.isSynthetic&&a.snapshot.revision===b.snapshot.revision&&JSON.stringify(a.scope)===JSON.stringify(b.scope)
}
export function previousRange(from:string,to:string):{from:string;to:string}{
  const start=Date.parse(from+"T00:00:00Z"),end=Date.parse(to+"T00:00:00Z")
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return{from:"",to:""}
  // For complete calendar months, retain month boundaries rather than moving by days.
  const first=new Date(start),last=new Date(end)
  const day=86400000
  const iso=(n:number)=>new Date(n).toISOString().slice(0,10)
  if(first.getUTCDate()===1&&new Date(end+day).getUTCDate()===1){
    const n=(last.getUTCFullYear()-first.getUTCFullYear())*12+last.getUTCMonth()-first.getUTCMonth()+1
    return{from:iso(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()-n,1)),to:iso(start-day)}
  }
  return{from:iso(start-(end-start+day)),to:iso(start-day)}
}
