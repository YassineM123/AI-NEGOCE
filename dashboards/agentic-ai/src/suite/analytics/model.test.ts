import test from "node:test"
import assert from "node:assert/strict"
import type {AnalyticsOverview} from "../../api"
import {ANALYSES,METRICS,delta,ratio,validScope,previousScope,joinRows,sameRevision,scopeCoverage,alignedToCutoff,undocumentedStart} from "./model.ts"
import {BI_GROUPS,DS_GROUPS,isDsView} from "../navigation.ts"
// The npm script runs this file and the Data Science one: the tests of the shared helpers
// (formats, labels, default period, CSV, failures) are registered from here.
import "../shared.test.ts"

const a={from:"2026-10-01",to:"2026-12-31",agency:"Tunis Centre"}
const b={from:"2026-07-01",to:"2026-09-30",agency:"Sfax"}
const snapshot={source:"test",sourceKind:"fixture",isSynthetic:true,asOf:"2026-12-31",storage:"postgres",revision:1}
const overview=(revision=1,modules:object={})=>({snapshot:{...snapshot,revision},insights:{modules},bi:{data:{revenue:100,inventoryValue:777}}} as unknown as AnalyticsOverview)
test("navigation covers every BI view and uses defined KPIs",()=>{
  assert.equal(BI_GROUPS.reduce((n,g)=>n+g.views.length,0),13)
  for(const group of BI_GROUPS)for(const view of group.views){
    assert.ok(ANALYSES[view.id].metrics.length)
    for(const id of ANALYSES[view.id].metrics)assert.ok(METRICS[id],id)
  }
  assert.equal(DS_GROUPS.reduce((n,g)=>n+g.views.length,0),16)
  assert.ok(isDsView("forecast"));assert.equal(isDsView("unknown"),false)
})
test("comparisons retain signed values and missing denominators",()=>{
  assert.deepEqual(delta(125,100,"TND"),{absolute:25,percent:25,points:false})
  assert.deepEqual(delta(5,0,"nb"),{absolute:5,percent:null,points:false})
  assert.deepEqual(delta(null,10,"TND"),{absolute:null,percent:null,points:false})
  assert.equal(delta(12.5,10,"%").absolute,2.5)
  assert.equal(ratio(5,0),null)
})
test("scope dates are valid and predecessor has equal inclusive duration",()=>{
  assert.ok(validScope(a));assert.equal(validScope({...a,from:"2026-02-30"}),false)
  assert.equal(validScope({...a,from:"2027-01-01"}),false)
  assert.deepEqual(previousScope({from:"2026-01-01",to:"2026-01-03",agency:"all"}),{from:"2025-12-29",to:"2025-12-31",agency:"all"})
})
test("top-list joins do not invent zero for missing entities",()=>{
  const r=joinRows([{key:"a",label:"A",value:10}],[{key:"b",label:"B",value:8}],a,b)
  assert.equal(r.find(x=>x.key==="a")?.b,null);assert.equal(r.find(x=>x.key==="b")?.a,null)
})
test("monthly comparison aligns relative month and ignores outside dates",()=>{
  const r=joinRows([{key:"2026-10",label:"Oct",value:10},{key:"2027-01",label:"Jan",value:99}],[{key:"2026-07",label:"Juil",value:5}],a,b,true)
  assert.equal(r.length,1);assert.equal(r[0].label,"Oct / Juil");assert.equal(r[0].b,5)
})
test("mixed source revisions must not be compared",()=>{
  assert.ok(sameRevision(overview(),overview()));assert.equal(sameRevision(overview(),overview(2)),false)
})
test("unknown and unavailable business indicators stay null",()=>{
  assert.equal(METRICS.inventory.read(overview()),null)
  assert.equal(METRICS.otif.read(overview()),null)
  assert.equal(METRICS.inventory.read(overview(1,{stock:{status:"observed_current_snapshot",totalValue:123}})),123)
  assert.equal(METRICS.inventory.read(overview(1,{stock:{status:"unavailable",totalValue:123}})),null)
})
test("a scope running past the data cut-off is partly observed and can be aligned to equal length",()=>{
  const quarter={from:"2026-10-01",to:"2026-12-31",agency:"all"}
  assert.deepEqual(scopeCoverage(quarter,"2026-10-20"),{days:92,observed:20,partial:true})
  assert.deepEqual(scopeCoverage({...quarter,to:"2026-10-20"},"2026-10-20"),{days:20,observed:20,partial:false})
  assert.deepEqual(scopeCoverage(quarter,"2026-09-30"),{days:92,observed:0,partial:true})
  assert.equal(scopeCoverage(quarter,"not-a-date"),null)
  assert.deepEqual(alignedToCutoff(quarter,"2026-10-20"),{
    A:{from:"2026-10-01",to:"2026-10-20",agency:"all"},B:{from:"2026-09-11",to:"2026-09-30",agency:"all"}})
  assert.equal(alignedToCutoff(quarter,"2026-09-30"),null)
  const full={from:"2026-07-01",to:"2026-09-30",agency:"Sfax"}
  assert.deepEqual(alignedToCutoff(full,"2026-10-20"),{A:full,B:previousScope(full)})
})

// ---------------------------------------------------------------------------------------------
// Every reader against one small payload whose expected values are written by hand (audit
// TST-01). Each source field holds a different number, and the rate fields are deliberately
// not the quotient of their neighbours: a reader that picks another field, or that recomputes
// what the server already computed, fails here.
const PAYLOAD={
  snapshot,
  bi:{data:{revenue:1200,cost:600,grossMargin:300,grossMarginPercent:24.5,marginCoverage:"partial",receivables:77,inventoryValue:999}},
  insights:{
    summary:{documentCount:8,salesRows:40,customerCount:6,topFiveSharePercent:62.5,monthlyChangePercent:-4.5},
    topCustomers:[
      {id:"c1",name:"Client 1",revenue:500,documents:3,sharePercent:41.7,daysSinceLastPurchase:12},
      {id:"c2",name:"Client 2",revenue:200,documents:1,sharePercent:16.7,daysSinceLastPurchase:95},
    ],
    months:[{month:"2026-08",revenue:700,documents:5,customers:4,closed:true},{month:"2026-09",revenue:500,documents:3,customers:2,closed:true}],
    coverage:{costKnownRows:30,costMissingRows:10},
    warnings:["a","b","c"],
    modules:{
      articles:{status:"observed",productCount:24,topProducts:[{id:"p1",label:"Article 1",revenue:310,quantity:15,marginPercent:20,documents:4}]},
      margin:{status:"observed",
        byFamily:[{family:"Bureaux",margin:120,revenue:480,marginPercent:26,missingCostRows:2},{family:"Sièges",margin:80,revenue:320,marginPercent:27,missingCostRows:0}],
        months:[{month:"2026-08",margin:70,marginPercent:10},{month:"2026-09",margin:50,marginPercent:11}]},
      debtPortfolio:{status:"observed_current_snapshot",outstanding:900,overdue:360,overduePercent:41,customerCount:7,documents:11,weightedOverdueDays:33.5,
        buckets:[{key:"not_due",label:"Non échu",amount:540,documents:6},{key:"late_1_30",label:"1–30 j",amount:135,documents:3},{key:"late_91_plus",label:"> 90 j",amount:225,documents:2}],
        topDebtors:[{id:"d1",agency:"Sfax",name:"Débiteur 1",outstanding:400,overdue:150}]},
      receivables:{status:"observed",outstanding:210,overdue:84},
      cash:{status:"observed",total:1500,count:12,months:[{month:"2026-08",amount:900,count:7},{month:"2026-09",amount:600,count:5}]},
      purchases:{status:"observed",invoiceAmount:640,invoiceCount:16,supplierCount:5,orderCount:9,averageInvoice:43,averageOrderToInvoiceDays:6.5,
        months:[{month:"2026-08",amount:410,documents:10}],
        topSuppliers:[{id:"s1",label:"Fournisseur 1",amount:320,documents:8,sharePercent:50,averageOrderToInvoiceDays:4}]},
      stock:{status:"observed_current_snapshot",totalValue:5000,positions:130,belowReorder:17,
        topByValue:[{reference:"R1",agency:"Sfax",product:"Produit 1",value:800,quantity:42}]},
    },
  },
  dataScience:{analysis:{portfolio:{inactive90:19},linkedEvidence:{
    stock:{movementRows:211,inflowUnits:480,outflowUnits:-455,reconciledPositions:96},
    procurement:{orders:21,invoiceDocuments:18,incompleteLines:4,overInvoicedLines:2}}}},
} as unknown as AnalyticsOverview

const EXPECTED_METRICS:Record<string,number|null>={
  revenue:1200,documents:8,salesRows:40,customers:6,
  basket:150,          // 1200 / 8 invoices
  avgCustomer:200,     // 1200 / 6 customers
  top5:62.5,monthChange:-4.5,firstCustomer:41.7,months:2,
  ttc:null,stamp:null,ttcGap:null,series:null,
  margin:300,
  marginRate:24.5,     // taux de marque: the rate the server computed on revenue, not 300 / 1200
  cost:600,
  markup:50,           // taux de marge: 300 / 600 of cost
  knownCost:30,missingCost:10,
  costCoverage:75,     // 30 / 40 lines
  families:2,products:24,
  avgProduct:50,       // 1200 / 24 references
  quantity:null,articleLinks:null,quotes:null,orders:null,conversion:null,quotesOpen:null,toDeliver:null,
  debt:900,debtLate:360,debtRate:41,debtNotDue:540,debtOld:225,
  debtOldRate:25,      // 225 / 900
  debtClients:7,debtDocs:11,debtDelay:33.5,
  cohortDebt:210,cohortLate:84,dso:null,
  cash:1500,cashDocs:12,
  cashAvg:125,         // 1500 / 12 payments
  collectionRate:null,
  purchase:640,purchaseDocs:16,suppliers:5,purchaseOrders:9,purchaseAvg:43,purchaseLag:6.5,
  otif:null,receiptRate:null,lateDeliveries:null,
  inventory:5000,positions:130,belowReorder:17,
  zeroStock:null,negativeStock:null,stockQty:null,pmpCoverage:null,rotation:null,
  movements:211,inflows:480,outflows:-455,reconciled:96,
  linkedOrders:21,linkedInvoices:18,incompleteLines:4,overInvoiced:2,
  warnings:3,recency:19,
}
test("every metric reader returns the hand-computed value of the reference payload",()=>{
  assert.deepEqual(Object.keys(METRICS).sort(),Object.keys(EXPECTED_METRICS).sort(),"one expected value per metric, no more, no less")
  for(const [id,expected] of Object.entries(EXPECTED_METRICS))assert.equal(METRICS[id].read(PAYLOAD),expected,id)
})

// [key, label, value] of each row, per "dimension.measure".
const EXPECTED_ROWS:Record<string,[string,string,number|null][]>={
  "month.revenue":[["2026-08","2026-08",700],["2026-09","2026-09",500]],
  "month.docs":[["2026-08","2026-08",5],["2026-09","2026-09",3]],
  "month.clients":[["2026-08","2026-08",4],["2026-09","2026-09",2]],
  "clients.revenue":[["c1","Client 1",500],["c2","Client 2",200]],
  "clients.docs":[["c1","Client 1",3],["c2","Client 2",1]],
  "clients.share":[["c1","Client 1",41.7],["c2","Client 2",16.7]],
  "clients.recency":[["c1","Client 1",12],["c2","Client 2",95]],
  "products.revenue":[["p1","Article 1",310]],
  "products.qty":[["p1","Article 1",15]],
  "products.margin":[["p1","Article 1",20]],
  "products.docs":[["p1","Article 1",4]],
  "family.margin":[["Bureaux","Bureaux",120],["Sièges","Sièges",80]],
  "family.revenue":[["Bureaux","Bureaux",480],["Sièges","Sièges",320]],
  "family.rate":[["Bureaux","Bureaux",26],["Sièges","Sièges",27]],
  "family.missing":[["Bureaux","Bureaux",2],["Sièges","Sièges",0]],
  "marginMonths.margin":[["2026-08","2026-08",70],["2026-09","2026-09",50]],
  "marginMonths.rate":[["2026-08","2026-08",10],["2026-09","2026-09",11]],
  "aging.amount":[["not_due","Non échu",540],["late_1_30","1–30 j",135],["late_91_plus","> 90 j",225]],
  "aging.docs":[["not_due","Non échu",6],["late_1_30","1–30 j",3],["late_91_plus","> 90 j",2]],
  "debtors.outstanding":[['["Sfax","d1"]',"Débiteur 1 · Sfax",400]],
  "debtors.overdue":[['["Sfax","d1"]',"Débiteur 1 · Sfax",150]],
  "cashMonths.cash":[["2026-08","2026-08",900],["2026-09","2026-09",600]],
  "cashMonths.count":[["2026-08","2026-08",7],["2026-09","2026-09",5]],
  "purchaseMonths.amount":[["2026-08","2026-08",410]],
  "purchaseMonths.documents":[["2026-08","2026-08",10]],
  "suppliers.amount":[["s1","Fournisseur 1",320]],
  "suppliers.documents":[["s1","Fournisseur 1",8]],
  "suppliers.share":[["s1","Fournisseur 1",50]],
  "suppliers.lag":[["s1","Fournisseur 1",4]],
  "stock.value":[['["Sfax","R1"]',"Produit 1 · Sfax",800]],
  "stock.quantity":[['["Sfax","R1"]',"Produit 1 · Sfax",42]],
}
test("every breakdown reader returns the hand-written rows of the reference payload",()=>{
  const readers=new Map<string,(x:AnalyticsOverview)=>{key:string;label:string;value:number|null}[]>()
  for(const analysis of Object.values(ANALYSES))for(const dimension of analysis.dimensions)for(const measure of dimension.measures)
    readers.set(dimension.id+"."+measure.id,measure.read)
  assert.deepEqual([...readers.keys()].sort(),Object.keys(EXPECTED_ROWS).sort(),"one expected table per breakdown, no more, no less")
  for(const [id,expected] of Object.entries(EXPECTED_ROWS))
    assert.deepEqual(readers.get(id)!(PAYLOAD).map(r=>[r.key,r.label,r.value]),expected,id)
})
test("a margin without any known cost is absent, never zero",()=>{
  const none={...PAYLOAD,bi:{data:{...PAYLOAD.bi.data,marginCoverage:"none"}}} as unknown as AnalyticsOverview
  for(const id of ["margin","marginRate","cost","markup"])assert.equal(METRICS[id].read(none),null,id)
  assert.equal(METRICS.revenue.read(none),1200)
})
test("a module the server did not observe yields no value and no row",()=>{
  const modules=Object.fromEntries(Object.keys((PAYLOAD.insights as unknown as {modules:object}).modules).map(key=>[key,{status:"not_available",reason:"hors périmètre"}]))
  const absent={...PAYLOAD,insights:{...PAYLOAD.insights,modules}} as unknown as AnalyticsOverview
  for(const id of ["products","families","debt","debtNotDue","debtOldRate","cohortDebt","cash","cashAvg","purchase","inventory","positions"])
    assert.equal(METRICS[id].read(absent),null,id)
  for(const analysis of Object.values(ANALYSES))for(const dimension of analysis.dimensions)for(const measure of dimension.measures)
    if(!["month","clients"].includes(dimension.id))assert.deepEqual(measure.read(absent),[],dimension.id+"."+measure.id)
})
test("one label per margin formula: taux de marque on revenue, taux de marge on cost",()=>{
  assert.match(METRICS.marginRate.label,/^Taux de marque/);assert.match(METRICS.marginRate.formula,/CA HT/)
  assert.match(METRICS.markup.label,/^Taux de marge/);assert.match(METRICS.markup.formula,/coût/)
  const rateLabels=Object.values(ANALYSES).flatMap(a=>a.dimensions).flatMap(d=>d.measures).filter(m=>["margin","rate"].includes(m.id)&&m.unit==="%").map(m=>m.label)
  assert.ok(rateLabels.length>=3);for(const label of rateLabels)assert.equal(label,"Taux de marque")
  assert.equal(ANALYSES.receivables.label,"Créances")
})
test("a scope that starts before the first documented month is reported, a documented one is not",()=>{
  const scope={from:"2026-08-01",to:"2026-09-30",agency:"all"}
  assert.equal(undocumentedStart(PAYLOAD,scope),null)
  assert.equal(undocumentedStart(PAYLOAD,{...scope,from:"2026-08-31"}),null)
  assert.equal(undocumentedStart(PAYLOAD,{...scope,from:"2026-05-10"}),"2026-08")
  const noMonths={...PAYLOAD,insights:{...PAYLOAD.insights,months:[]}} as unknown as AnalyticsOverview
  assert.equal(undocumentedStart(noMonths,{...scope,from:"2026-05-10"}),null)
  // A list of 36 months may have been truncated by the server: nothing is concluded from it.
  const long={...PAYLOAD,insights:{...PAYLOAD.insights,months:Array.from({length:36},(_,i)=>({month:"20"+String(24+Math.floor(i/12))+"-"+String(i%12+1).padStart(2,"0")}))}} as unknown as AnalyticsOverview
  assert.equal(undocumentedStart(long,{...scope,from:"2020-01-01"}),null)
})
