import test from "node:test"
import assert from "node:assert/strict"
import type {AnalyticsOverview} from "../../api"
import {ANALYSES,METRICS,delta,ratio,validScope,previousScope,joinRows,sameRevision,scopeCoverage,alignedToCutoff} from "./model.ts"
import {BI_GROUPS,DS_GROUPS,isDsView} from "../navigation.ts"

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
