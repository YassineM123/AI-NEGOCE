import { describe, expect, it } from "vitest"
import { evaluateAgenticForecast } from "./predictive.js"
import { defaultDataset, type Dataset } from "../services.js"
import { overview } from "../services.js"
function continuousFixture():Dataset {
  const source=defaultDataset()
  const sales=Array.from({length:17},(_,i)=>({
    id:"forecast-"+i,invoiceId:"forecast-"+i,
    date:new Date(Date.UTC(2025,i,15)).toISOString().slice(0,10),
    agency:i%2===0?"Sfax":"Tunis Centre",
    customer:"Client "+i,product:"Test",family:"Test",representative:"QA",
    revenue:10000+300*i,cost:null,status:"posted" as const,
  }))
  return {...source,sales,receivables:[],inventory:[],
    metadata:{...source.metadata,asOf:"2026-06-15",source:"synthetic-forecast-QA"}}
}
describe("agentic model gateway — closed months and no lookahead",()=>{
  it("holds predictions when no valid history exists",()=>{
    const result=evaluateAgenticForecast(defaultDataset(),{agencies:["Sfax"]})
    expect(result.status).toBe("insufficient_history")
    expect(result.predictions).toEqual([])
    expect(result.eligibleForAutonomousActions).toBe(false)
  })
  it("backtests strictly prior closed periods with recorded model version",()=>{
    const data=continuousFixture()
    const f=evaluateAgenticForecast(data,{agencies:"*"})
    expect(f.status).toBe("backtested_pilot")
    expect(f.model.trainedThrough).toBe("2026-05")
    // 17 closed months 10000 + 300 i: 11 rolling origins, 6 for selection and 5 for the test.
    expect(f.backtest.holdoutMonths).toBe(5)
    expect(f.backtest).toMatchObject({origins:11,selectionOrigins:6,testOrigins:5,wape:0,
      referenceName:"last_value",referenceWape:0.021,relativeGain:1,requiredRelativeGain:0.1})
    expect(f.admission.decision).toBe("model_admitted")
    expect(f.model.name).toBe("linear_trend")
    expect(f.predictions).toEqual([{month:"2026-06",revenueTnd:15100,lowerTnd:15100,upperTnd:15100}])
    expect(f.referenceForecast).toBeNull()
    expect(f.verifiedProduction).toBe(false)
    expect(f.eligibleForAutonomousActions).toBe(false)
  })
  it("respects agency/period restrictions and never predicts using another agency",()=>{
    const data=continuousFixture()
    const a=evaluateAgenticForecast(data,{agencies:["Sfax"]})
    expect(a.predictions).toEqual([]) // gaps must not be interpolated as zero
    const b=evaluateAgenticForecast(data,{agencies:"*",from:"2026-01-01",to:"2026-05-31"})
    expect(b.predictions).toEqual([])
    expect(overview({agencies:["Sfax"]},data).revenue).toBeGreaterThan(0)
  })
  it("rejects untrustworthy backtests instead of manufacturing good scores",()=>{
    const data=continuousFixture()
    data.sales=data.sales.map((r,i)=>({...r,revenue:i>=12?10000000:r.revenue}))
    const f=evaluateAgenticForecast(data,{agencies:"*"})
    expect(f.status).toBe("rejected_backtest")
    expect(f.predictions).toEqual([])
    expect(f.admission.decision).not.toBe("model_admitted")
  })
  it("DS-01: on a flat noisy series the trend is not admitted ahead of the naive reference",()=>{
    const noise=[120,-80,60,-150,90,-30,140,-110,20,-60,100,-130,70,-20,150,-90,40]
    const data=continuousFixture()
    data.sales=data.sales.map((r,i)=>({...r,revenue:10000+noise[i]}))
    const f=evaluateAgenticForecast(data,{agencies:"*"})
    expect(f.status).toBe("rejected_backtest")
    expect(f.admission.decision).toBe("naive_reference_retained")
    expect(f.admission.referenceName).toBe("historical_mean")
    expect(f.admission.displayedRole).toBe("naive_reference")
    // No model figure is published; the only figure is the labelled naive reference.
    expect(f.predictions).toEqual([])
    // Mean of the 17 months = 10000 + 120 / 17.
    expect(f.referenceForecast).toMatchObject({method:"naive_reference",name:"historical_mean",
      month:"2026-06",revenueTnd:10007.059})
    expect(f.referenceForecast!.label).toContain("Référence naïve")
    expect(f.backtest.relativeGain).toBeLessThan(f.backtest.requiredRelativeGain)
    expect(f.backtest.referenceWape).toBeLessThanOrEqual(f.backtest.wape!)
    expect(f.verifiedProduction).toBe(false)
  })
  it("DS-01: a model is never admitted with fewer than 8 rolling origins",()=>{
    const data=continuousFixture()
    // 12 closed months (2025-06 .. 2026-05): 6 origins only.
    const f=evaluateAgenticForecast(data,{agencies:"*",from:"2025-06-01"})
    expect(f.trainingMonths).toBe(12)
    expect(f.backtest.origins).toBe(6)
    expect(f.status).toBe("rejected_backtest")
    expect(f.admission.decision).toBe("naive_reference_retained")
    expect(f.predictions).toEqual([])
    expect(f.backtest.wape).toBeNull()
    // Last observed month (2026-05) = 10000 + 300 x 16.
    expect(f.referenceForecast).toMatchObject({name:"last_value",month:"2026-06",revenueTnd:14800})
  })
})
