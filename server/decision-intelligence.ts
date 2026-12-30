/** Decision-support only. All results are derived from the authorized snapshot.
 * No autonomous ERP writes, invented labels, inferred bank cash, or receipt claims.
 */
import type { Dataset, Filters } from './services.js'

const key = (...parts: string[]) => JSON.stringify(parts)
const round = (v: number) => Math.round(v * 1000) / 1000
const money = (v: number) => Math.round(v * 1000)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const date = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v
const day = (v: string) => Date.parse(v + 'T00:00:00Z') / 86400000
const minusDays = (v: string,n: number) => new Date((day(v)-n)*86400000).toISOString().slice(0,10)
const allowed = (agency: string,f: Filters) => !f.agencies || f.agencies === '*' || f.agencies.includes(agency)
const inWindow = (d: string,f: Filters,end: string) => date(d) && (!f.from || d >= f.from) && d <= end
const sortText = (a:string,b:string) => a.localeCompare(b)
const limit=100
const status=(has:boolean)=>has?'available' as const:'not_available' as const
const snapshotSource=(data:Dataset)=>data.metadata.source.includes('Database/extractions')
const positive=(s:Dataset['sales'][number])=>s.kind!=='credit_note' && s.revenue>0

type StockRow={agency:string;reference:string;product:string;quantity:number;threshold:number;shortage:number;surplus:number;unitCostTnd:number|null;observedDailySales:number|null;coverageDays:number|null;lastSale:string|null;dormantCandidate:boolean;proposedTransfer:number;remainingGap:number;surplusValueTnd:number|null;action:string}
type Transfer={reference:string;product:string;fromAgency:string;toAgency:string;quantity:number;status:'review_required'}
function stockIntelligence(data:Dataset,f:Filters,end:string,sales:Dataset['sales']){
 const asOf=data.metadata.asOf
 const applicable=end===asOf&&(!f.from||f.from<=asOf)&&!snapshotSource(data)
 const positions=applicable?data.inventory.filter(i=>allowed(i.agency,f)):[]
 // Duplicate agency/SKU positions cannot be safely aggregated without a depot contract.
 const counts=new Map<string,number>()
 for(const p of positions){const k=key(p.agency,p.reference);counts.set(k,(counts.get(k)??0)+1)}
 const linkedIds=new Map<string,Set<string>>()
 const link=(agency:string,sku:string,id:string)=>{const k=key(agency,sku),v=linkedIds.get(k)??new Set<string>();v.add(id);linkedIds.set(k,v)}
 for(const x of data.stockMovements??[])if(allowed(x.agency,f)&&x.date<=end)link(x.agency,x.sku,x.productId)
 for(const x of data.procurementLines??[])if(allowed(x.agency,f)&&x.orderDate<=end)link(x.agency,x.sku,x.productId)
 const salesByProduct=new Map<string,Dataset['sales']>()
 const historyStart=new Map<string,string>()
 const window=minusDays(end,89)
 for(const s of sales){if(positive(s)&&(!historyStart.has(s.agency)||s.date<historyStart.get(s.agency)!))historyStart.set(s.agency,s.date)
  if(!s.productId)continue;const k=key(s.agency,s.productId),r=salesByProduct.get(k)??[];r.push(s);salesByProduct.set(k,r)}
 const rows:StockRow[]=[]
 for(const p of positions){
  if(counts.get(key(p.agency,p.reference))!==1||!finite(p.quantity)||p.quantity<0||!finite(p.reorderPoint)||p.reorderPoint<=0)continue
  const ids=linkedIds.get(key(p.agency,p.reference));const id=ids?.size===1?[...ids][0]:ids?.size?null:p.reference
  const history=id?salesByProduct.get(key(p.agency,id))??[]:[]
  const recent=history.filter(s=>s.date>=window&&positive(s))
  const last=history.filter(positive).map(s=>s.date).sort().slice(-1)[0]??null
  // Sales rate is observed, not latent demand. No extrapolation from incomplete quantities.
  const observed=Boolean(id&&history.length&&historyStart.get(p.agency)&&historyStart.get(p.agency)!<=window&&(!f.from||f.from<=window)&&recent.every(s=>finite(s.quantity)&&s.quantity>=0))
  const daily=observed?recent.reduce((n,s)=>n+(s.quantity??0),0)/90:null
  const shortage=Math.max(0,p.reorderPoint-p.quantity)
  // Keep at least the configured threshold and 30 days of observed gross sales before proposing donor stock.
  const reserve=Math.max(p.reorderPoint,daily===null?p.reorderPoint:daily*30)
  const surplus=Math.max(0,p.quantity-reserve)
  const cost=finite(p.unitCost)&&p.unitCost>=0?p.unitCost:null
  rows.push({agency:p.agency,reference:p.reference,product:p.product,quantity:round(p.quantity),threshold:round(p.reorderPoint),shortage:round(shortage),surplus:round(surplus),unitCostTnd:cost,observedDailySales:daily===null?null:round(daily),coverageDays:daily!==null&&daily>0?round(p.quantity/daily):null,lastSale:last,dormantCandidate:observed&&daily===0&&last!==null&&last<window&&p.quantity>0,proposedTransfer:0,remainingGap:round(shortage),surplusValueTnd:cost===null?null:round(surplus*cost),action:shortage>0?'Examiner le réapprovisionnement':surplus>0?'Examiner le surplus':'Surveiller'})
 }
 const transfers:Transfer[]=[]
 const donors=new Map<string,StockRow[]>()
 for(const r of rows){if(r.surplus<=0)continue;const a=donors.get(r.reference)??[];a.push(r);donors.set(r.reference,a)}
 const remaining=new Map(rows.map(r=>[key(r.agency,r.reference),r.surplus]))
 for(const r of [...rows].sort((a,b)=>b.shortage-a.shortage||sortText(a.agency,b.agency)||sortText(a.reference,b.reference))){
  if(!r.shortage)continue
  for(const donor of (donors.get(r.reference)??[]).sort((a,b)=>b.surplus-a.surplus||sortText(a.agency,b.agency))){
   if(donor.agency===r.agency||donor.product!==r.product)continue
   // Require compatible product identity when both agencies expose an explicit link.
   const from=linkedIds.get(key(donor.agency,donor.reference)),to=linkedIds.get(key(r.agency,r.reference))
   if((from&&from.size!==1)||(to&&to.size!==1)||(from&&to&&[...from][0]!==[...to][0]))continue
   const k=key(donor.agency,donor.reference),q=round(Math.min(r.remainingGap,remaining.get(k)??0));if(q<=0)continue
   transfers.push({reference:r.reference,product:r.product,fromAgency:donor.agency,toAgency:r.agency,quantity:q,status:'review_required'})
   remaining.set(k,round((remaining.get(k)??0)-q));r.proposedTransfer=round(r.proposedTransfer+q);r.remainingGap=round(r.remainingGap-q)
   if(r.remainingGap<=0)break
  }
  r.action=r.proposedTransfer>0?(r.remainingGap>0?'Vérifier transfert et besoin résiduel':'Vérifier transfert proposé'):'Vérifier besoin au seuil'
 }
 const byPriority=[...rows].sort((a,b)=>Number(b.shortage>0)-Number(a.shortage>0)||Number(b.dormantCandidate)-Number(a.dormantCandidate)||b.shortage-a.shortage||(b.surplusValueTnd??0)-(a.surplusValueTnd??0)||sortText(a.reference,b.reference))
 return {status:status(rows.length>0),positions:positions.length,evaluated:rows.length,excluded:positions.length-rows.length,belowThreshold:rows.filter(r=>r.shortage>0).length,dormantCandidates:rows.filter(r=>r.dormantCandidate).length,surplusValueTnd:rows.some(r=>r.surplusValueTnd!==null)?round(rows.reduce((n,r)=>n+(r.surplusValueTnd??0),0)):null,rows:byPriority.slice(0,limit),transfers:transfers.slice(0,limit),transferCount:transfers.length,note:'Besoin = écart au seuil, non quantité optimale. Taux de ventes brut observé sur 90 jours, pas demande latente. Transferts à valider (réservations, unités, transport, réceptions et délais non prouvés). Aucune écriture ERP.'}
}
function cashIntelligence(data:Dataset,f:Filters,end:string){
 const applicable=end===data.metadata.asOf&&!snapshotSource(data)
 const raw=applicable?data.receivables.filter(r=>allowed(r.agency,f)&&inWindow(r.date,f,end)&&finite(r.outstanding)&&r.outstanding>0):[]
 const counts=new Map<string,number>();for(const r of raw){const k=key(r.agency,r.invoiceId);counts.set(k,(counts.get(k)??0)+1)}
 const rows=raw.filter(r=>date(r.dueDate)&&counts.get(key(r.agency,r.invoiceId))===1).map(r=>{
  const daysOverdue=Math.max(0,day(end)-day(r.dueDate)),daysUntilDue=Math.max(0,day(r.dueDate)-day(end))
  const priority=daysOverdue>90?'critical':daysOverdue>30?'high':daysOverdue>0?'medium':'scheduled'
  return {agency:r.agency,invoiceId:r.invoiceId,customerId:r.customerId??null,customer:r.customer,dueDate:r.dueDate,outstandingTnd:round(r.outstanding),daysOverdue,daysUntilDue,priority,action:daysOverdue>0?'Vérifier règlement puis préparer relance':'Surveiller échéance'}
 }).sort((a,b)=>b.daysOverdue-a.daysOverdue||b.outstandingTnd-a.outstandingTnd||sortText(a.invoiceId,b.invoiceId))
 const sum=(x:typeof rows)=>x.reduce((n,r)=>n+money(r.outstandingTnd),0)/1000
 const due=[{label:'Échues',amountTnd:sum(rows.filter(r=>r.daysOverdue>0))},{label:'0–30 jours',amountTnd:sum(rows.filter(r=>r.daysOverdue===0&&r.daysUntilDue<=30))},{label:'31–60 jours',amountTnd:sum(rows.filter(r=>r.daysUntilDue>30&&r.daysUntilDue<=60))},{label:'61–90 jours',amountTnd:sum(rows.filter(r=>r.daysUntilDue>60&&r.daysUntilDue<=90))},{label:'Après 90 jours',amountTnd:sum(rows.filter(r=>r.daysUntilDue>90))}]
 return {status:status(rows.length>0),documents:rows.length,excluded:raw.length-rows.length,overdueTnd:rows.length?due[0].amountTnd:null,outstandingTnd:rows.length?sum(rows):null,due:rows.length?due:[],rows:rows.slice(0,limit),note:'Portefeuille arrêté, limité aux factures émises dans la période. Échéancier contractuel, pas prédiction bancaire. Priorité descriptive par ancienneté puis montant.'}
}
function customerIntelligence(sales:Dataset['sales'],end:string){
 type Client={agency:string;customerId:string;name:string;last:string;net:number;docs:Set<string>}
 const clients=new Map<string,Client>();let missingIds=0
 for(const s of sales){if(!s.customerId){missingIds++;continue}const k=key(s.agency,s.customerId),c=clients.get(k)??{agency:s.agency,customerId:s.customerId,name:s.customer,last:'',net:0,docs:new Set<string>()};c.net+=money(s.revenue);if(positive(s)){c.docs.add(s.invoiceId);if(s.date>c.last)c.last=s.date}clients.set(k,c)}
 const valid=[...clients.values()].filter(c=>c.last&&c.docs.size>0)
 const byAgency=new Map<string,number[]>();for(const c of valid){const values=byAgency.get(c.agency)??[];values.push(c.net);byAgency.set(c.agency,values)}
 const thresholds=new Map<string,number>();for(const [a,v] of byAgency){v.sort((x,y)=>x-y);thresholds.set(a,v[Math.ceil(v.length*.75)-1])}
 const rows=valid.map(c=>{const days=day(end)-day(c.last),high=c.net>0&&c.net>=(thresholds.get(c.agency)??Infinity),frequency=c.docs.size
  const segment=days>=90?(high?'prioritaire_a_reactiver':'inactif'):days>=30?(high?'a_fideliser':'a_surveiller'):high&&frequency>=2?'fideles_a_valeur':frequency===1?'nouveau_ou_occasionnel':'actif'
  return {agency:c.agency,customerId:c.customerId,customer:c.name,lastPurchase:c.last,recencyDays:days,frequency,netRevenueTnd:c.net/1000,segment,action:days>=90?'Préparer réactivation':days>=30?'Vérifier besoin et préparer contact':high?'Fidéliser et étudier ventes croisées':'Suivre le portefeuille'}
 }).sort((a,b)=>Number(b.segment==='prioritaire_a_reactiver')-Number(a.segment==='prioritaire_a_reactiver')||b.recencyDays-a.recencyDays||b.netRevenueTnd-a.netRevenueTnd||sortText(a.customerId,b.customerId))
 const segments=[...new Set(rows.map(x=>x.segment))].sort().map(segment=>({segment,clients:rows.filter(x=>x.segment===segment).length,revenueTnd:round(rows.filter(x=>x.segment===segment).reduce((n,x)=>n+x.netRevenueTnd,0))}))
 return {status:status(rows.length>0),customers:rows.length,missingIdentityRows:missingIds,segments,rows:rows.slice(0,limit),note:'RFM descriptif : récence à fin de période, fréquence = factures positives distinctes, montant net après avoirs ; valeur haute = quartile supérieur par agence. Pas une probabilité de churn ni une valeur vie client.'}
}
function affinityIntelligence(sales:Dataset['sales']){
 const invoices=new Map<string,{agency:string;items:Map<string,string>;incomplete:boolean}>()
 let missing=0
 for(const s of sales){if(!positive(s))continue;const k=key(s.agency,s.invoiceId),b=invoices.get(k)??{agency:s.agency,items:new Map(),incomplete:false};if(!s.productId){missing++;b.incomplete=true}else b.items.set(s.productId,s.product);invoices.set(k,b)}
 const byAgency=new Map<string,number>(),singles=new Map<string,number>(),pairs=new Map<string,{agency:string;a:string;b:string;nameA:string;nameB:string;count:number}>();let excluded=0
 for(const basket of invoices.values()){
  const items=[...basket.items].sort(([a],[b])=>sortText(a,b));if(basket.incomplete||items.length>50){excluded++;continue}const ag=basket.agency;byAgency.set(ag,(byAgency.get(ag)??0)+1)
  for(const [id] of items){const k=key(ag,id);singles.set(k,(singles.get(k)??0)+1)}
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const [a,nameA]=items[i],[b,nameB]=items[j],k=key(ag,a,b);const p=pairs.get(k)??{agency:ag,a,b,nameA,nameB,count:0};p.count++;pairs.set(k,p)}
 }
 const rows=[]
 for(const p of pairs.values()){const n=byAgency.get(p.agency)??0,a=singles.get(key(p.agency,p.a))??0,b=singles.get(key(p.agency,p.b))??0;if(n<10||p.count<3||!a||!b)continue;const lift=p.count*n/(a*b);if(lift<=1)continue;rows.push({...p,baskets:n,support:round(p.count/n),confidenceAB:round(p.count/a),confidenceBA:round(p.count/b),lift:round(lift)})}
 rows.sort((a,b)=>b.count-a.count||b.lift-a.lift||sortText(a.a,b.a)||sortText(a.b,b.b))
 return {status:status(rows.length>0),baskets:[...byAgency.values()].reduce((a,b)=>a+b,0),excludedBaskets:excluded,missingProductRows:missing,rules:rows.length,rows:rows.slice(0,limit),note:'Associations descriptives par facture et agence (≥10 paniers, ≥3 co-occurrences, lift >1). Ne prouvent ni causalité ni achat futur. Vérifier stock et marge avant proposition.'}
}
function profitabilityIntelligence(sales:Dataset['sales']){
 type Group={agency:string;id:string;label:string;dimension:'client'|'product';revenue:number;cost:number;known:number;rows:number}
 const groups=new Map<string,Group>();for(const s of sales){for(const d of ['client','product'] as const){const id=d==='client'?s.customerId:s.productId;if(!id)continue;const k=key(s.agency,d,id),g=groups.get(k)??{agency:s.agency,id,label:d==='client'?s.customer:s.product,dimension:d,revenue:0,cost:0,known:0,rows:0};g.revenue+=money(s.revenue);g.rows++;if(finite(s.cost)){g.known++;g.cost+=money(s.cost)}groups.set(k,g)}}
 const rows=[...groups.values()].map(g=>{const complete=g.rows===g.known,margin=complete?g.revenue-g.cost:null;return {agency:g.agency,id:g.id,label:g.label,dimension:g.dimension,revenueTnd:g.revenue/1000,coveragePercent:round(g.known/g.rows*100),grossMarginTnd:margin===null?null:margin/1000,marginPercent:margin!==null&&g.revenue>0?round(margin/g.revenue*100):null,marginAtPlus3PercentTnd:margin!==null&&g.revenue>0?round((margin+g.revenue*.03)/1000):null}})
 const ordered=rows.filter(r=>r.grossMarginTnd!==null).sort((a,b)=>a.grossMarginTnd!-b.grossMarginTnd!||sortText(a.id,b.id))
 return {status:status(ordered.length>0),groups:rows.length,fullyCosted:ordered.length,excluded:rows.length-ordered.length,negativeMarginGroups:ordered.filter(r=>r.grossMarginTnd!<0).length,clients:ordered.filter(r=>r.dimension==='client').slice(0,limit),products:ordered.filter(r=>r.dimension==='product').slice(0,limit),note:'Marge brute, uniquement groupes à coûts exhaustifs. Sensibilité +3 % sur CA net à volume et coût constants : simulation arithmétique, pas optimisation prix ni prévision de comportement.'}
}
function supplierIntelligence(data:Dataset,f:Filters,end:string){
 const source=(data.supplierDocuments??[]).filter(r=>allowed(r.agency,f)&&inWindow(r.invoiceDate,f,end)&&finite(r.lagDays)&&r.lagDays>=0&&finite(r.amountTnd)&&r.amountTnd>=0)
 const groups=new Map<string,{agency:string;id:string;name:string;invoiceIds:Set<string>;amount:number;sumLag:number;duplicates:number}>()
 for(const r of source){const k=key(r.agency,r.supplierId),g=groups.get(k)??{agency:r.agency,id:r.supplierId,name:r.supplier,invoiceIds:new Set<string>(),amount:0,sumLag:0,duplicates:0};if(g.invoiceIds.has(r.invoiceId)){g.duplicates++;continue}g.invoiceIds.add(r.invoiceId);g.amount+=money(r.amountTnd);g.sumLag+=r.lagDays;groups.set(k,g)}
 const rows=[...groups.values()].map(g=>({agency:g.agency,supplierId:g.id,supplier:g.name,documentCount:g.invoiceIds.size,amountTnd:g.amount/1000,meanDocumentLagDays:round(g.sumLag/g.invoiceIds.size),duplicates:g.duplicates})).sort((a,b)=>b.amountTnd-a.amountTnd||sortText(a.supplierId,b.supplierId))
 const priceGroups=new Map<string,{agency:string;sku:string;productId:string;offers:Map<string,{supplier:string;supplierId:string;cost:number;date:string}>}>()
 for(const p of data.procurementLines??[]){if(!allowed(p.agency,f)||!inWindow(p.orderDate,f,end)||!finite(p.unitCostTnd)||p.unitCostTnd<=0)continue;const k=key(p.agency,p.productId,p.sku),g=priceGroups.get(k)??{agency:p.agency,sku:p.sku,productId:p.productId,offers:new Map()};const old=g.offers.get(p.supplierId);if(!old||p.orderDate>old.date||(p.orderDate===old.date&&p.unitCostTnd>old.cost))g.offers.set(p.supplierId,{supplier:p.supplier,supplierId:p.supplierId,cost:p.unitCostTnd,date:p.orderDate});priceGroups.set(k,g)}
 const prices=[...priceGroups.values()].filter(g=>g.offers.size>1).map(g=>{const offers=[...g.offers.values()].sort((a,b)=>a.cost-b.cost||sortText(a.supplierId,b.supplierId));const low=offers[0],high=offers[offers.length-1];return {agency:g.agency,sku:g.sku,productId:g.productId,suppliers:offers.length,lowestObservedTnd:round(low.cost),highestObservedTnd:round(high.cost),lowestSupplier:low.supplier,lowestDate:low.date,spreadTnd:round(high.cost-low.cost)}}).sort((a,b)=>b.spreadTnd-a.spreadTnd||sortText(a.sku,b.sku))
 return {status:status(rows.length>0||prices.length>0),suppliers:rows.length,comparableArticles:prices.length,rows:rows.slice(0,limit),prices:prices.slice(0,limit),note:'Délais commande → facture fournisseur, pas livraison ni OTIF. Prix unitaires documentaires par SKU et agence, références à vérifier (unité, date, conditions, disponibilité) avant tout arbitrage.'}
}
export function buildDecisionIntelligence(data:Dataset,f:Filters={}){
 const end=f.to&&f.to<data.metadata.asOf?f.to:data.metadata.asOf
 if(!date(end))throw new Error('Invalid snapshot reference date')
 const seen=new Set<string>();const sales=data.sales.filter(s=>{if(!allowed(s.agency,f)||!inWindow(s.date,f,end)||s.status==='cancelled'||!finite(s.revenue))return false;const k=key(s.agency,s.id);if(seen.has(k))return false;seen.add(k);return true})
 return {version:'ds-decision-intelligence-v1' as const,mode:'human_review_read_only' as const,asOf:data.metadata.asOf,referenceDate:end,source:data.metadata.source,stock:stockIntelligence(data,f,end,sales),cash:cashIntelligence(data,f,end),customers:customerIntelligence(sales,end),affinity:affinityIntelligence(sales),profitability:profitabilityIntelligence(snapshotSource(data)?[]:sales),suppliers:supplierIntelligence(data,f,end),limitations:['Les listes sont limitées à 100 éléments par vue ; les compteurs portent sur toutes les données admissibles.','Aucun modèle homologué ni écriture ERP. Une décision est une proposition humaine à valider.','Production, impact causal, trésorerie bancaire, délais de livraison et prix optimaux exigent des données supplémentaires.']}
}
