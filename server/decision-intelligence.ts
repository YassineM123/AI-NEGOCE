/** Decision-support only. All results are derived from the authorized snapshot.
 * No autonomous ERP writes, invented labels, inferred bank cash, or receipt claims.
 */
import type { Dataset, Filters } from './services.js'
import { DS_POLICY } from './ds-policy.ts'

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
const limit=DS_POLICY.listLimit
const policyRef={version:DS_POLICY.version,validation:DS_POLICY.validation}
const status=(has:boolean)=>has?'available' as const:'not_available' as const
const snapshotSource=(data:Dataset)=>data.metadata.source.includes('Database/extractions')
const positive=(s:Dataset['sales'][number])=>s.kind!=='credit_note' && s.revenue>0

/** DS-05 — mutually exclusive stock statuses. An article has exactly one. */
export type StockStatus='never_sold'|'dormant'|'below_threshold'|'surplus'|'monitor'
type StockRow={agency:string;reference:string;product:string;quantity:number;threshold:number;shortage:number;surplus:number;unitCostTnd:number|null;observedDailySales:number|null;coverageDays:number|null;lastSale:string|null;dormantCandidate:boolean;stockStatus:StockStatus;stockStatusLabel:string;proposedTransfer:number;remainingGap:number;surplusValueTnd:number|null;action:string}
type Transfer={reference:string;product:string;fromAgency:string;toAgency:string;quantity:number;status:'review_required'}
const STOCK_LABEL:Record<StockStatus,string>={never_sold:'Stock jamais vendu sur l’historique disponible',dormant:'Stock dormant (aucune vente sur la fenêtre observée)',below_threshold:'Écart au seuil ERP',surplus:'Surplus au-delà de la réserve',monitor:'À surveiller'}
const STOCK_RANK:Record<StockStatus,number>={below_threshold:0,dormant:1,never_sold:2,surplus:3,monitor:4}
/** `history` = every admissible sale of the scope up to the as-of date: the sales rate and the
 * dormant / never-sold statuses must not change with the displayed period (DS-04, DS-05). */
function stockIntelligence(data:Dataset,f:Filters,end:string,history:Dataset['sales']){
 const asOf=data.metadata.asOf,stockPolicy=DS_POLICY.stock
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
 const window=minusDays(end,stockPolicy.salesRateWindowDays-1)
 for(const s of history){if(positive(s)&&(!historyStart.has(s.agency)||s.date<historyStart.get(s.agency)!))historyStart.set(s.agency,s.date)
  if(!s.productId)continue;const k=key(s.agency,s.productId),r=salesByProduct.get(k)??[];r.push(s);salesByProduct.set(k,r)}
 // A reference used as product identity is trusted for "never sold" only when the same
 // convention demonstrably matches sales for another position of the agency.
 const referenceIdentityProven=new Set<string>()
 for(const p of positions)if(!linkedIds.has(key(p.agency,p.reference))&&salesByProduct.has(key(p.agency,p.reference)))referenceIdentityProven.add(p.agency)
 const rows:StockRow[]=[]
 for(const p of positions){
  if(counts.get(key(p.agency,p.reference))!==1||!finite(p.quantity)||p.quantity<0||!finite(p.reorderPoint)||p.reorderPoint<=0)continue
  const ids=linkedIds.get(key(p.agency,p.reference));const id=ids?.size===1?[...ids][0]:ids?.size?null:p.reference
  const productHistory=id?salesByProduct.get(key(p.agency,id))??[]:[]
  const recent=productHistory.filter(s=>s.date>=window&&positive(s))
  const last=productHistory.filter(positive).map(s=>s.date).sort().slice(-1)[0]??null
  const agencyObserved=Boolean(historyStart.get(p.agency)&&historyStart.get(p.agency)!<=window)
  // Sales rate is observed, not latent demand. No extrapolation from incomplete quantities.
  const observed=Boolean(id&&productHistory.length&&agencyObserved&&recent.every(s=>finite(s.quantity)&&s.quantity>=0))
  const daily=observed?recent.reduce((n,s)=>n+(s.quantity??0),0)/stockPolicy.salesRateWindowDays:null
  const shortage=Math.max(0,p.reorderPoint-p.quantity)
  // Donor reserve = ERP threshold, or `donorReserveDays` of observed gross sales when larger.
  // The number of days is DS_POLICY.stock.donorReserveDays: a named, unvalidated parameter.
  const reserve=Math.max(p.reorderPoint,daily===null?p.reorderPoint:daily*stockPolicy.donorReserveDays)
  const surplus=Math.max(0,p.quantity-reserve)
  const cost=finite(p.unitCost)&&p.unitCost>=0?p.unitCost:null
  const dormant=observed&&daily===0&&last!==null&&last<window&&p.quantity>0
  const identityTrusted=Boolean(id)&&(ids?.size===1||referenceIdentityProven.has(p.agency))
  const neverSold=!dormant&&identityTrusted&&agencyObserved&&last===null&&p.quantity>0
  const stockStatus:StockStatus=neverSold?'never_sold':dormant?'dormant':shortage>0?'below_threshold':surplus>0?'surplus':'monitor'
  const action=stockStatus==='never_sold'?'Stock jamais vendu : vérifier référencement et assortiment ; aucun réapprovisionnement proposé'
   :stockStatus==='dormant'?(shortage>0?'Article dormant sous le seuil ERP : aucun réapprovisionnement proposé ; revoir le seuil':'Examiner le stock dormant')
   :stockStatus==='below_threshold'?'Écart au seuil ERP à examiner':stockStatus==='surplus'?'Examiner le surplus':'Surveiller'
  rows.push({agency:p.agency,reference:p.reference,product:p.product,quantity:round(p.quantity),threshold:round(p.reorderPoint),shortage:round(shortage),surplus:round(surplus),unitCostTnd:cost,observedDailySales:daily===null?null:round(daily),coverageDays:daily!==null&&daily>0?round(p.quantity/daily):null,lastSale:last,dormantCandidate:dormant,stockStatus,stockStatusLabel:STOCK_LABEL[stockStatus],proposedTransfer:0,remainingGap:round(shortage),surplusValueTnd:cost===null?null:round(surplus*cost),action})
 }
 const transfers:Transfer[]=[]
 const donors=new Map<string,StockRow[]>()
 for(const r of rows){if(r.surplus<=0)continue;const a=donors.get(r.reference)??[];a.push(r);donors.set(r.reference,a)}
 const remaining=new Map(rows.map(r=>[key(r.agency,r.reference),r.surplus]))
 for(const r of [...rows].sort((a,b)=>b.shortage-a.shortage||sortText(a.agency,b.agency)||sortText(a.reference,b.reference))){
  // Only an article that still sells receives a replenishment or transfer proposal.
  if(r.stockStatus!=='below_threshold')continue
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
  r.action=r.proposedTransfer>0?(r.remainingGap>0?'Vérifier transfert et écart résiduel au seuil ERP':'Vérifier transfert proposé'):'Écart au seuil ERP : vérifier le besoin'
 }
 const byPriority=[...rows].sort((a,b)=>STOCK_RANK[a.stockStatus]-STOCK_RANK[b.stockStatus]||b.shortage-a.shortage||(b.surplusValueTnd??0)-(a.surplusValueTnd??0)||sortText(a.reference,b.reference))
 const tally=(x:StockStatus)=>rows.filter(r=>r.stockStatus===x).length
 const statusCounts={below_threshold:tally('below_threshold'),dormant:tally('dormant'),never_sold:tally('never_sold'),surplus:tally('surplus'),monitor:tally('monitor')}
 return {status:status(rows.length>0),positions:positions.length,evaluated:rows.length,excluded:positions.length-rows.length,belowThreshold:statusCounts.below_threshold,dormantCandidates:statusCounts.dormant,neverSold:statusCounts.never_sold,dormantOrNeverSoldBelowThreshold:rows.filter(r=>(r.stockStatus==='dormant'||r.stockStatus==='never_sold')&&r.shortage>0).length,statusCounts,surplusValueTnd:rows.some(r=>r.surplusValueTnd!==null)?round(rows.reduce((n,r)=>n+(r.surplusValueTnd??0),0)):null,rows:byPriority.slice(0,limit),transfers:transfers.slice(0,limit),transferCount:transfers.length,
  policy:{...policyRef,salesRateWindowDays:stockPolicy.salesRateWindowDays,donorReserveDays:stockPolicy.donorReserveDays},
  note:`Statuts exclusifs : jamais vendu, dormant, écart au seuil ERP, surplus, à surveiller. Écart au seuil ERP = seuil saisi dans l’ERP moins stock, non quantité optimale ; aucun point de commande, stock de sécurité ni quantité économique n’est calculé. Un article dormant ou jamais vendu ne reçoit aucune proposition de réapprovisionnement. Taux de ventes brut observé sur ${stockPolicy.salesRateWindowDays} jours avant la date d’arrêté, indépendant de la période affichée, pas demande latente. Réserve donneur de ${stockPolicy.donorReserveDays} jours : paramètre non validé par le métier. Transferts à valider (réservations, unités, transport, réceptions et délais non prouvés). Aucune écriture ERP.`}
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
type AnchoredWindow={from:string;to:string;days:number;anchoredOn:'dataset_as_of';independentOfDisplayPeriod:true}
/** DS-04 — `sales` is the fixed window anchored on the as-of date, never the displayed period. */
function customerIntelligence(sales:Dataset['sales'],window:AnchoredWindow){
 const rules=DS_POLICY.customers,end=window.to
 type Client={agency:string;customerId:string;name:string;last:string;net:number;docs:Set<string>}
 const clients=new Map<string,Client>();let missingIds=0
 for(const s of sales){if(!s.customerId){missingIds++;continue}const k=key(s.agency,s.customerId),c=clients.get(k)??{agency:s.agency,customerId:s.customerId,name:s.customer,last:'',net:0,docs:new Set<string>()};c.net+=money(s.revenue);if(positive(s)){c.docs.add(s.invoiceId);if(s.date>c.last)c.last=s.date}clients.set(k,c)}
 const valid=[...clients.values()].filter(c=>c.last&&c.docs.size>0)
 const byAgency=new Map<string,number[]>();for(const c of valid){const values=byAgency.get(c.agency)??[];values.push(c.net);byAgency.set(c.agency,values)}
 const thresholds=new Map<string,number>();for(const [a,v] of byAgency){v.sort((x,y)=>x-y);thresholds.set(a,v[Math.ceil(v.length*rules.highValueQuantile)-1])}
 const rows=valid.map(c=>{const days=day(end)-day(c.last),high=c.net>0&&c.net>=(thresholds.get(c.agency)??Infinity),frequency=c.docs.size
  const segment=days>=rules.inactiveRecencyDays?(high?'prioritaire_a_reactiver':'inactif'):days>=rules.watchRecencyDays?(high?'a_fideliser':'a_surveiller'):high&&frequency>=rules.loyalMinInvoices?'fideles_a_valeur':frequency===1?'nouveau_ou_occasionnel':'actif'
  return {agency:c.agency,customerId:c.customerId,customer:c.name,lastPurchase:c.last,recencyDays:days,frequency,netRevenueTnd:c.net/1000,segment,action:days>=rules.inactiveRecencyDays?'Préparer réactivation':days>=rules.watchRecencyDays?'Vérifier besoin et préparer contact':high?'Fidéliser et étudier ventes croisées':'Suivre le portefeuille'}
 }).sort((a,b)=>Number(b.segment==='prioritaire_a_reactiver')-Number(a.segment==='prioritaire_a_reactiver')||b.recencyDays-a.recencyDays||b.netRevenueTnd-a.netRevenueTnd||sortText(a.customerId,b.customerId))
 const segments=[...new Set(rows.map(x=>x.segment))].sort().map(segment=>({segment,clients:rows.filter(x=>x.segment===segment).length,revenueTnd:round(rows.filter(x=>x.segment===segment).reduce((n,x)=>n+x.netRevenueTnd,0))}))
 return {status:status(rows.length>0),customers:rows.length,missingIdentityRows:missingIds,segments,rows:rows.slice(0,limit),window,
  policy:{...policyRef,windowDays:rules.windowDays,watchRecencyDays:rules.watchRecencyDays,inactiveRecencyDays:rules.inactiveRecencyDays,highValueQuantile:rules.highValueQuantile,loyalMinInvoices:rules.loyalMinInvoices},
  note:`RFM descriptif sur une fenêtre fixe de ${window.days} jours se terminant à la date d’arrêté (${window.from} → ${window.to}), indépendante de la période affichée : un client garde le même segment quel que soit le filtre. Récence à la date d’arrêté, fréquence = factures positives distinctes, montant net après avoirs ; valeur haute = quartile supérieur par agence. Un client sans achat dans la fenêtre n’apparaît pas. Pas une probabilité de churn ni une valeur vie client.`}
}
const logFactorials=[0]
const logFactorial=(n:number)=>{for(let i=logFactorials.length;i<=n;i++)logFactorials.push(logFactorials[i-1]+Math.log(i));return logFactorials[n]}
const logChoose=(n:number,k:number)=>k<0||k>n?-Infinity:logFactorial(n)-logFactorial(k)-logFactorial(n-k)
/** P(X ≥ count) when `a` and `b` baskets are placed independently among `n`: one-sided Fisher exact test. */
export function hypergeometricUpperTail(n:number,a:number,b:number,count:number){
 const top=Math.min(a,b),denominator=logChoose(n,b);let total=0
 for(let k=Math.max(count,0,a+b-n);k<=top;k++)total+=Math.exp(logChoose(a,k)+logChoose(n-a,b-k)-denominator)
 return Math.min(1,total)
}
/** P(X ≥ count) for X ~ Binomial(n, p): conservative tail used when basket sizes inflate co-occurrence. */
export function binomialUpperTail(n:number,p:number,count:number){
 if(count<=0)return 1;if(p<=0)return 0;if(p>=1)return 1
 let total=0;const lp=Math.log(p),lq=Math.log(1-p)
 for(let k=count;k<=n;k++){const term=Math.exp(logChoose(n,k)+k*lp+(n-k)*lq);total+=term;if(k>n*p&&term<total*1e-17)break}
 return Math.min(1,total)
}
/** DS-06 — an association is published only with minimal absolute AND relative support, and a
 * one-sided exact test surviving Benjamini–Hochberg control over EVERY possible product pair of
 * the agency. `sales` is the fixed window anchored on the as-of date (DS-04). */
function affinityIntelligence(sales:Dataset['sales'],window:AnchoredWindow){
 const rules=DS_POLICY.affinity
 const invoices=new Map<string,{agency:string;items:Map<string,string>;incomplete:boolean}>()
 let missing=0
 for(const s of sales){if(!positive(s))continue;const k=key(s.agency,s.invoiceId),b=invoices.get(k)??{agency:s.agency,items:new Map(),incomplete:false};if(!s.productId){missing++;b.incomplete=true}else b.items.set(s.productId,s.product);invoices.set(k,b)}
 const byAgency=new Map<string,number>(),singles=new Map<string,number>(),pairs=new Map<string,{agency:string;a:string;b:string;nameA:string;nameB:string;count:number}>();let excluded=0
 const sizes=new Map<string,{items:number;orderedPairs:number;products:Set<string>}>()
 for(const basket of invoices.values()){
  const items=[...basket.items].sort(([a],[b])=>sortText(a,b));if(basket.incomplete||items.length>rules.maxBasketItems){excluded++;continue}const ag=basket.agency;byAgency.set(ag,(byAgency.get(ag)??0)+1)
  const size=sizes.get(ag)??{items:0,orderedPairs:0,products:new Set<string>()};size.items+=items.length;size.orderedPairs+=items.length*(items.length-1);sizes.set(ag,size)
  for(const [id] of items){const k=key(ag,id);singles.set(k,(singles.get(k)??0)+1);size.products.add(id)}
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const [a,nameA]=items[i],[b,nameB]=items[j],k=key(ag,a,b);const p=pairs.get(k)??{agency:ag,a,b,nameA,nameB,count:0};p.count++;pairs.set(k,p)}
 }
 type Tested={agency:string;a:string;b:string;nameA:string;nameB:string;count:number;baskets:number;support:number;confidenceAB:number;confidenceBA:number;lift:number;expectedCooccurrences:number;pValue:number;qValue:number}
 const tested=new Map<string,Tested[]>()
 for(const p of pairs.values()){
  const n=byAgency.get(p.agency)??0,a=singles.get(key(p.agency,p.a))??0,b=singles.get(key(p.agency,p.b))??0
  if(n<rules.minBaskets||p.count<rules.minCooccurrences||p.count/n<rules.minSupport||!a||!b)continue
  // Heterogeneous basket sizes make any two articles co-occur more often than independence of
  // the margins predicts: the expectation is inflated by that factor before testing.
  const size=sizes.get(p.agency)!,inflation=Math.max(1,size.items>0?n*size.orderedPairs/(size.items*size.items):1)
  const expected=inflation*a*b/n,lift=p.count/expected
  if(!(lift>rules.minLift))continue
  const pValue=Math.max(hypergeometricUpperTail(n,a,b,p.count),inflation>1?binomialUpperTail(n,Math.min(1,expected/n),p.count):0)
  const list=tested.get(p.agency)??[];list.push({...p,baskets:n,support:round(p.count/n),confidenceAB:round(p.count/a),confidenceBA:round(p.count/b),lift:round(lift),expectedCooccurrences:round(expected),pValue,qValue:1});tested.set(p.agency,list)
 }
 const rows:Tested[]=[];let hypotheses=0,testedPairs=0
 for(const [agency,size] of sizes){
  if((byAgency.get(agency)??0)<rules.minBaskets)continue
  // Family = every product pair that could have been reported for the agency.
  const list=tested.get(agency)??[],products=size.products.size,m=products*(products-1)/2;hypotheses+=m;testedPairs+=list.length
  list.sort((x,y)=>x.pValue-y.pValue||sortText(x.a,y.a)||sortText(x.b,y.b))
  let running=1
  for(let i=list.length-1;i>=0;i--){running=Math.min(running,list[i].pValue*m/(i+1));list[i].qValue=running}
  for(const r of list)if(r.qValue<=rules.falseDiscoveryRate)rows.push({...r,pValue:Number(r.pValue.toExponential(3)),qValue:Number(r.qValue.toExponential(3))})
 }
 rows.sort((a,b)=>b.count-a.count||b.lift-a.lift||sortText(a.a,b.a)||sortText(a.b,b.b))
 return {status:status(rows.length>0),baskets:[...byAgency.values()].reduce((a,b)=>a+b,0),excludedBaskets:excluded,missingProductRows:missing,rules:rows.length,testedPairs,hypotheses,rows:rows.slice(0,limit),window,
  policy:{...policyRef,minBaskets:rules.minBaskets,minCooccurrences:rules.minCooccurrences,minSupport:rules.minSupport,minLift:rules.minLift,falseDiscoveryRate:rules.falseDiscoveryRate,test:'hypergeometric_upper_tail_benjamini_hochberg' as const},
  note:`Associations descriptives par facture et agence sur la fenêtre fixe ${window.from} → ${window.to} (≥${rules.minBaskets} paniers, ≥${rules.minCooccurrences} co-occurrences, support ≥${rules.minSupport*100} %, lift >${rules.minLift}). Chaque règle passe un test exact unilatéral avec contrôle du taux de fausses découvertes (Benjamini–Hochberg, ${rules.falseDiscoveryRate*100} %) sur toutes les paires possibles de l’agence ; sans association mesurable, aucune règle n’est publiée. Ne prouvent ni causalité ni achat futur. Vérifier stock et marge avant proposition.`}
}
function profitabilityIntelligence(sales:Dataset['sales']){
 type Group={agency:string;id:string;label:string;dimension:'client'|'product';revenue:number;cost:number;known:number;rows:number}
 const groups=new Map<string,Group>();for(const s of sales){for(const d of ['client','product'] as const){const id=d==='client'?s.customerId:s.productId;if(!id)continue;const k=key(s.agency,d,id),g=groups.get(k)??{agency:s.agency,id,label:d==='client'?s.customer:s.product,dimension:d,revenue:0,cost:0,known:0,rows:0};g.revenue+=money(s.revenue);g.rows++;if(finite(s.cost)){g.known++;g.cost+=money(s.cost)}groups.set(k,g)}}
 const rows=[...groups.values()].map(g=>{const complete=g.rows===g.known,margin=complete?g.revenue-g.cost:null;return {agency:g.agency,id:g.id,label:g.label,dimension:g.dimension,revenueTnd:g.revenue/1000,coveragePercent:round(g.known/g.rows*100),grossMarginTnd:margin===null?null:margin/1000,marginPercent:margin!==null&&g.revenue>0?round(margin/g.revenue*100):null,marginAtPlus3PercentTnd:margin!==null&&g.revenue>0?round((margin+g.revenue*DS_POLICY.profitability.priceSensitivityShare)/1000):null}})
 const ordered=rows.filter(r=>r.grossMarginTnd!==null).sort((a,b)=>a.grossMarginTnd!-b.grossMarginTnd!||sortText(a.id,b.id))
 return {status:status(ordered.length>0),groups:rows.length,fullyCosted:ordered.length,excluded:rows.length-ordered.length,negativeMarginGroups:ordered.filter(r=>r.grossMarginTnd!<0).length,clients:ordered.filter(r=>r.dimension==='client').slice(0,limit),products:ordered.filter(r=>r.dimension==='product').slice(0,limit),policy:{...policyRef,priceSensitivityShare:DS_POLICY.profitability.priceSensitivityShare},note:'Marge brute, uniquement groupes à coûts exhaustifs. Sensibilité +3 % (paramètre non validé par le métier) sur CA net à volume et coût constants : simulation arithmétique, pas optimisation prix ni prévision de comportement.'}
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
 const asOf=data.metadata.asOf
 const end=f.to&&f.to<asOf?f.to:asOf
 if(!date(end)||!date(asOf))throw new Error('Invalid snapshot reference date')
 const admissible=(keep:(d:string)=>boolean)=>{const seen=new Set<string>();return data.sales.filter(s=>{if(!allowed(s.agency,f)||!date(s.date)||!keep(s.date)||s.status==='cancelled'||!finite(s.revenue))return false;const k=key(s.agency,s.id);if(seen.has(k))return false;seen.add(k);return true})}
 // Displayed period: profitability only (a period measure by nature).
 const sales=admissible(d=>inWindow(d,f,end))
 // DS-04: customers and affinity use a fixed window anchored on the as-of date, so that the
 // same customer keeps the same segment whatever period the screen displays.
 const window:AnchoredWindow={from:minusDays(asOf,DS_POLICY.customers.windowDays-1),to:asOf,days:DS_POLICY.customers.windowDays,anchoredOn:'dataset_as_of',independentOfDisplayPeriod:true}
 const anchored=admissible(d=>d>=window.from&&d<=asOf)
 // Stock statuses need the whole available history up to the as-of date.
 const history=admissible(d=>d<=asOf)
 return {version:'ds-decision-intelligence-v1' as const,mode:'human_review_read_only' as const,asOf,referenceDate:end,source:data.metadata.source,policy:policyRef,stock:stockIntelligence(data,f,end,history),cash:cashIntelligence(data,f,end),customers:customerIntelligence(anchored,window),affinity:affinityIntelligence(anchored,window),profitability:profitabilityIntelligence(snapshotSource(data)?[]:sales),suppliers:supplierIntelligence(data,f,end),limitations:['Les listes sont limitées à 100 éléments par vue ; les compteurs portent sur toutes les données admissibles.','Aucun modèle homologué ni écriture ERP. Une décision est une proposition humaine à valider.','Segments clients et associations de produits : fenêtre fixe ancrée sur la date d’arrêté, indépendante de la période affichée.','Les seuils utilisés sont regroupés dans une politique versionnée et ne sont pas validés par le métier.','Production, impact causal, trésorerie bancaire, délais de livraison et prix optimaux exigent des données supplémentaires.']}
}
