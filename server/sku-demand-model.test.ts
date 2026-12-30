import {describe,it,expect} from "vitest"
import {defaultDataset,type Dataset} from "./services.js"
import {forecastSkuDemand} from "./sku-demand-model.js"
import {buildDataScienceAnalysis} from "./data-science-platform.js"

function history():Dataset{
  const base=defaultDataset()
  const sales:Dataset["sales"]=Array.from({length:16},(_,i)=>({
    id:"qa-sku-"+i,invoiceId:"qa-sku-"+i,
    date:new Date(Date.UTC(2025,6+i,12)).toISOString().slice(0,10),
    agency:"Sfax",customer:"Client QA",customerId:"qa-c",
    product:"Test SKU",productId:"sku-a",quantity:10,
    family:"Tests",representative:"QA",revenue:100,cost:60,
    kind:"invoice" as const,status:"posted" as const,
  }))
  sales.push({...sales[0],id:"cancelled",invoiceId:"cancelled",quantity:1000,status:"cancelled"})
  return {...base,sales,receivables:[],inventory:[],
    metadata:{...base.metadata,source:"synthetic-sku-qa",asOf:"2026-11-21"}}
}
describe("Chronological SKU demand is calculated from the shared scoped dataset",()=>{
  it("backtests and never uses canceled invoices",()=>{
    const data=history(),output=forecastSkuDemand(data,{agencies:["Sfax"]})
    expect(output.quantityCoverage.withQuantity).toBe(16)
    expect(output.results).toHaveLength(1)
    // A constant series is predicted exactly by the naive reference: no model can show a
    // gain, so none is admitted and the labelled reference is the only figure (DS-01/DS-02).
    expect(output.results[0].status).toBe("rejected_backtest")
    expect(output.results[0].admission.decision).toBe("naive_reference_retained")
    expect(output.results[0].backtest).toEqual({holdoutMonths:5,wape:0,baselineWape:0,bias:0})
    expect(output.results[0].admission.origins).toBe(10)
    expect(output.results[0].admission.relativeGain).toBe(0)
    expect(output.results[0].forecast).toBeNull()
    expect(output.results[0].referenceForecast).toEqual({method:"naive_reference",name:"last_observation",
      label:"Référence naïve : dernière valeur observée",month:"2026-11",quantity:10,wape:0})
    expect(output.eligibleForAutonomousActions).toBe(false)
    // DS-03: the denominators come from server totals, not from the returned list.
    expect(output.totals).toEqual({evaluated:1,admitted:0,naiveReferenceRetained:1,rejected:0,insufficientHistory:0,returned:1})
    const analysis=buildDataScienceAnalysis(data,{agencies:["Sfax"]})
    expect(analysis.skuDemand.backtested).toBe(0)
    expect(analysis.skuDemand.totals.naiveReferenceRetained).toBe(1)
  })
  it("enforces agency scope and historical period",()=>{
    const data=history()
    expect(forecastSkuDemand(data,{agencies:["Tunis Centre"]}).results).toEqual([])
    const historical=forecastSkuDemand(data,{agencies:["Sfax"],from:"2025-07-01",to:"2026-03-31"})
    expect(historical.results[0].status).toBe("insufficient_history")
    expect(historical.results[0].forecast).toBeNull()
  })
  it("abstains if quantities are not provided",()=>{
    const data=history()
    data.sales=data.sales.map(r=>({...r,quantity:null}))
    const output=forecastSkuDemand(data,{agencies:["Sfax"]})
    expect(output.quantityCoverage.withQuantity).toBe(0)
    expect(output.results).toHaveLength(0)
    expect(output.backtested).toBe(0)
  })
  it("subtracts credit-note quantities, not their revenue",()=>{
    const data=history()
    data.sales.push({
      ...data.sales[0],id:"credit",invoiceId:"credit",kind:"credit_note",
      quantity:2,revenue:-20,cost:-12,
    })
    const output=forecastSkuDemand(data,{agencies:["Sfax"]})
    expect(output.quantityCoverage.withQuantity).toBe(17)
    expect(output.results[0].backtest.holdoutMonths).toBe(5)
  })
  it("DS-03: totals count every evaluated series even when the list is truncated",()=>{
    const data=history()
    const template=data.sales[0]
    // 59 more article x agency series with a single month of history each.
    for(let i=0;i<59;i++)data.sales.push({...template,id:"short-"+i,invoiceId:"short-"+i,
      productId:"short-"+String(i).padStart(2,"0"),product:"Court "+i,date:"2026-10-05"})
    const output=forecastSkuDemand(data,{agencies:["Sfax"]},10)
    expect(output.results).toHaveLength(10)
    expect(output.evaluated).toBe(60)
    expect(output.totals).toEqual({evaluated:60,admitted:0,naiveReferenceRetained:1,rejected:0,insufficientHistory:59,returned:10})
    expect(output.results[0].productId).toBe("sku-a")
  })
})
