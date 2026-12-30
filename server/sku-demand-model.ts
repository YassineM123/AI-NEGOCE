/**
 * Read-only, chronological SKU x agency demand pilot.
 * Learns only from posted invoice-line quantities; credits reverse quantity.
 * Missing quantity is NOT inferred from revenue or unit price.
 * No production certification or ERP write permissions.
 */
import type { Dataset, Filters } from "./services.js"
import { DS_POLICY } from "./ds-policy.ts"
import {
  admissionSummary, evaluateSeries, historicalMean, lastValue, legacyStatus, movingAverage, seasonalNaive,
  type AdmissionSummary,
} from "./forecast-evaluation.ts"

export const SKU_DEMAND_MODEL_VERSION = "sku-demand-rolling-origin-v2"
type ModelName = "last_observation"|"moving_average_3"|"seasonal_12"
const monthNumber=(s:string)=>Number(s.slice(0,4))*12+Number(s.slice(5,7))-1
const monthString=(n:number)=>`${Math.floor(n/12)}-${String(n%12+1).padStart(2,"0")}`
const allowed=(agency:string,f:Filters)=>!f.agencies||f.agencies==="*"||f.agencies.includes(agency)
// DS-02: naive references (last observation, historical mean, seasonal-naive with 24 months
// and measured seasonality) are never "models". The only candidate is the 3-month moving
// average; it is admitted only when it beats the best reference on a distinct test window.
const policy=DS_POLICY.forecast
const REFERENCES=[lastValue("last_observation"),historicalMean("historical_mean"),seasonalNaive("seasonal_12")]
const CANDIDATES=[movingAverage(3,"moving_average_3")]
const round=(n:number)=>Math.round(n*1000)/1000
export type SkuDemandResult={
  status:"backtested_pilot"|"insufficient_history"|"rejected_backtest"
  agency:string;productId:string;product:string;modelVersion:string;model:ModelName|null
  trainedThrough:string|null;historyMonths:number
  backtest:{holdoutMonths:number;wape:number|null;baselineWape:number|null;bias:number|null}
  /** Admitted model only; null whenever no model is admitted. */
  forecast:{month:string;quantity:number}|null
  /** Why the model is, or is not, admitted. `decision` refines the three-value `status`. */
  admission:AdmissionSummary
  /** Labelled naive reference, provided when no model is admitted and its error is within the ceilings. */
  referenceForecast:{method:"naive_reference";name:string;label:string;month:string;quantity:number;wape:number}|null
  reason:string
}
export type SkuDemandTotals={
  evaluated:number;admitted:number;naiveReferenceRetained:number;rejected:number;insufficientHistory:number;returned:number
}
export function forecastSkuDemand(dataset:Dataset,filters:Filters={},limit=10):{
  status:"pilot_not_certified";eligibleForAutonomousActions:false
  quantityCoverage:{salesRows:number;withQuantity:number}
  evaluated:number;backtested:number;results:SkuDemandResult[]
  /** DS-03: totals over EVERY evaluated series; `results` is only the first `returned` rows. */
  totals:SkuDemandTotals;policyVersion:string
  warnings:string[]
}{
  const end=filters.to && filters.to<dataset.metadata.asOf?filters.to:dataset.metadata.asOf
  const lastClosed=new Date(Date.UTC(Number(end.slice(0,4)),Number(end.slice(5,7))-1,1))
  const cutoff=monthNumber(lastClosed.toISOString().slice(0,7))-1
  const values=new Map<string,{agency:string;productId:string;product:string;months:Map<number,number>}>()
  let salesRows=0,withQuantity=0
  for(const sale of dataset.sales){
    if(sale.status==="cancelled"||sale.date>end||sale.date<(filters.from??"0000-01-01")||!allowed(sale.agency,filters))continue
    // The data model contains one row per posted invoice line.
    salesRows++
    const quantity=(sale as typeof sale & {quantity?:number}).quantity
    if(typeof quantity!=="number"||!Number.isFinite(quantity))continue
    withQuantity++
    const m=monthNumber(sale.date.slice(0,7))
    if(m>cutoff)continue
    const productId=sale.productId||sale.product
    const key=JSON.stringify([sale.agency,productId])
    const record=values.get(key)??{agency:sale.agency,productId,product:sale.product,months:new Map<number,number>()}
    const signed=(sale.kind==="credit_note"?-Math.abs(quantity):quantity)
    record.months.set(m,(record.months.get(m)??0)+signed)
    values.set(key,record)
  }
  const results:SkuDemandResult[]=[]
  for(const record of values.values()){
    const months=[...record.months.keys()].sort((a,b)=>a-b)
    const first=months[0]
    const quantities=first===undefined?[]:Array.from({length:cutoff-first+1},(_,i)=>record.months.get(first+i)??0)
    const base={
      agency:record.agency,productId:record.productId,product:record.product,
      modelVersion:SKU_DEMAND_MODEL_VERSION,trainedThrough:months.length?monthString(cutoff):null,
      historyMonths:quantities.length,
    }
    const minimum=policy.minTrainMonths+policy.minOriginsForReference
    const blocked=quantities.length<minimum||quantities.filter(n=>n>0).length<policy.skuMinPositiveMonths||quantities.some(n=>n<0)
    const evaluation=evaluateSeries(blocked?[]:quantities,{references:REFERENCES,candidates:CANDIDATES,horizons:1,maxWape:policy.maxWapeSkuDemand})
    const summary=admissionSummary(evaluation)
    if(evaluation.decision==="insufficient_history"){
      const reason=blocked?`${minimum} mois complets, au moins ${policy.skuMinPositiveMonths} mois de demande positive et aucune demande nette négative requis`:evaluation.reason
      results.push({...base,status:"insufficient_history",model:null,
        backtest:{holdoutMonths:0,wape:null,baselineWape:null,bias:null},forecast:null,
        admission:{...summary,reason},referenceForecast:null,reason})
      continue
    }
    const shown=evaluation.displayed?.horizons[0],month=monthString(cutoff+1)
    const admitted=evaluation.decision==="model_admitted"&&shown!==undefined
    results.push({...base,status:legacyStatus(evaluation.decision),
      model:(evaluation.model?.name??null) as ModelName|null,
      backtest:{holdoutMonths:evaluation.testOrigins,
        wape:evaluation.model?round(evaluation.model.wape):null,
        baselineWape:evaluation.reference?round(evaluation.reference.wape):null,
        bias:evaluation.model?round(evaluation.model.bias):null},
      forecast:admitted?{month,quantity:round(shown.value)}:null,
      admission:summary,
      referenceForecast:evaluation.decision==="naive_reference_retained"&&evaluation.displayed&&shown&&evaluation.reference?
        {method:"naive_reference",name:evaluation.displayed.name,label:evaluation.displayed.label,month,
          quantity:round(shown.value),wape:round(evaluation.reference.wape)}:null,
      reason:evaluation.reason})
  }
  const rank=(r:SkuDemandResult)=>r.admission.decision==="model_admitted"?0:r.admission.decision==="naive_reference_retained"?1:
    r.admission.decision==="rejected"?2:3
  results.sort((a,b)=>rank(a)-rank(b)||a.agency.localeCompare(b.agency)||a.productId.localeCompare(b.productId))
  const returned=results.slice(0,Math.max(1,Math.min(limit,50)))
  const tally=(decision:AdmissionSummary["decision"])=>results.filter(r=>r.admission.decision===decision).length
  const totals:SkuDemandTotals={evaluated:results.length,admitted:tally("model_admitted"),
    naiveReferenceRetained:tally("naive_reference_retained"),rejected:tally("rejected"),
    insufficientHistory:tally("insufficient_history"),returned:returned.length}
  return {
    status:"pilot_not_certified",eligibleForAutonomousActions:false,
    quantityCoverage:{salesRows,withQuantity},evaluated:totals.evaluated,
    backtested:totals.admitted,results:returned,totals,policyVersion:DS_POLICY.version,
    warnings:[
      "Quantités issues des lignes de ventes postées et avoirs; aucun stock historique reconstitué.",
      "Mois sans ligne traités comme zéro demande, seulement dans une série déjà commencée; vérifier la complétude des exports.",
      "Évaluation à origine glissante : un modèle n'est admis que s'il bat la meilleure référence naïve sur une fenêtre de test distincte de la sélection ; sinon la référence naïve est fournie, libellée comme telle.",
      "Modèle pilote, non homologué ERP et interdit d'écriture autonome ; aucune méthode pour la demande intermittente.",
    ],
  }
}
