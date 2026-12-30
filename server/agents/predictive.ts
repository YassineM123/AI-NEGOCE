/**
 * Agentic v2 experimental model gateway (audit DS-01).
 * Monthly revenue pilot: an ordinary least-squares linear trend, trained solely
 * on CLOSED monthly revenue from the tenant/agency/date-scoped analytics dataset.
 * It is admitted only when it beats the best naive reference (last value,
 * historical mean, seasonal-naive with ≥ 24 months) by a documented relative
 * margin on a rolling-origin test window; otherwise the naive reference is the
 * figure, labelled as such. The method was previously published under the name
 * "ridge_trend": it never was a ridge regression.
 * Not a certified LAI model and NEVER an authorization for ERP writes.
 */
import type { Dataset, Filters } from "../services.js"
import { buildAnalyticsInsights } from "../analytics-insights.js"
import { DS_POLICY } from "../ds-policy.ts"
import {
  admissionSummary, evaluateSeries, historicalMean, lastValue, legacyStatus, linearTrend, seasonalNaive,
  type AdmissionSummary,
} from "../forecast-evaluation.ts"
export const FORECAST_MODEL_VERSION = "linear-trend-naive-gated-v2.0.0"
export const FORECAST_MODEL_LABEL = "Tendance linéaire (moindres carrés ordinaires), admise seulement si elle bat la référence naïve"
export type PilotForecast = {
  status: "backtested_pilot" | "insufficient_history" | "rejected_backtest"
  verifiedProduction: false
  eligibleForAutonomousActions: false
  model: { name: "linear_trend"; label: string; version: typeof FORECAST_MODEL_VERSION; trainedThrough: string | null }
  scope: Filters
  source: string
  asOf: string
  currency: "TND"
  trainingMonths: number
  /** wape/bias = the linear trend on the TEST window; null when it could not be evaluated. */
  backtest: {
    holdoutMonths: number; wape: number | null; bias: number | null; thresholdWape: number
    origins: number; selectionOrigins: number; testOrigins: number
    referenceName: string | null; referenceWape: number | null
    relativeGain: number | null; requiredRelativeGain: number
  }
  /** Why the model is, or is not, admitted. `decision` refines the three-value `status`. */
  admission: AdmissionSummary
  /** Admitted model only. Empty whenever the model is not admitted. */
  predictions: Array<{ month: string; revenueTnd: number; lowerTnd: number; upperTnd: number }>
  /** Shown instead of a model figure when no model is admitted; null when nothing may be shown. */
  referenceForecast: {
    method: "naive_reference"; name: string; label: string
    month: string; revenueTnd: number; lowerTnd: number | null; upperTnd: number | null
    bandReason: string | null; wape: number
  } | null
  policyVersion: string
  warnings: string[]
}
const nextMonth=(month:string,n=1)=>{
  const y=Number(month.slice(0,4)),m=Number(month.slice(5,7))
  return new Date(Date.UTC(y,m-1+n,1)).toISOString().slice(0,7)
}
const round = (x:number) => Math.round(x*1000)/1000
const policy=DS_POLICY.forecast
const REFERENCES=[lastValue("last_value"),historicalMean("historical_mean"),seasonalNaive("seasonal_naive_12")]
const CANDIDATES=[linearTrend("linear_trend")]
export function evaluateAgenticForecast(dataset:Dataset, filters:Filters={}):PilotForecast {
  const insights=buildAnalyticsInsights(dataset,filters)
  // Only a contiguous sequence of complete, nonnegative observations is allowed.
  const all=insights.months.filter(m=>m.closed && Number.isFinite(m.revenue) && m.revenue>=0)
  const trailing:typeof all=[]
  for(let i=all.length-1;i>=0;i--){
    if(trailing.length && nextMonth(all[i].month)!==trailing[0].month)break
    trailing.unshift(all[i])
  }
  const y=trailing.map(m=>m.revenue)
  const evaluation=evaluateSeries(y,{references:REFERENCES,candidates:CANDIDATES,horizons:1,maxWape:policy.maxWapeRevenue})
  const admission=admissionSummary(evaluation)
  const base: PilotForecast={
    status:legacyStatus(evaluation.decision),
    verifiedProduction:false,eligibleForAutonomousActions:false,
    model:{name:"linear_trend",label:FORECAST_MODEL_LABEL,version:FORECAST_MODEL_VERSION,trainedThrough:trailing.at(-1)?.month??null},
    scope:filters,source:dataset.metadata.source,asOf:insights.referenceDate,currency:"TND",
    trainingMonths:trailing.length,
    backtest:{holdoutMonths:evaluation.decision==="insufficient_history"?0:evaluation.testOrigins,
      wape:evaluation.model?round(evaluation.model.wape):null,
      bias:evaluation.model?round(evaluation.model.bias):null,
      thresholdWape:policy.maxWapeRevenue,
      origins:evaluation.origins,selectionOrigins:evaluation.selectionOrigins,testOrigins:evaluation.testOrigins,
      referenceName:admission.referenceName,referenceWape:admission.referenceWape,
      relativeGain:admission.relativeGain,requiredRelativeGain:admission.requiredRelativeGain},
    admission,predictions:[],referenceForecast:null,policyVersion:DS_POLICY.version,
    warnings:["Modèle expérimental, non certifié LAI. Aucun effet automatique ni écriture ERP.",evaluation.reason],
  }
  const shown=evaluation.displayed?.horizons[0]
  if(!evaluation.displayed||!shown)return base
  const month=nextMonth(trailing[trailing.length-1].month)
  if(evaluation.decision==="model_admitted"&&shown.lower!==null&&shown.upper!==null){
    base.predictions=[{month,revenueTnd:round(shown.value),lowerTnd:round(shown.lower),upperTnd:round(shown.upper)}]
    base.warnings.push("Évaluation à origine glissante, un mois d'avance ; bande = quantiles empiriques 5–95 % des erreurs observées, descriptive et non calibrée.")
    return base
  }
  if(evaluation.decision==="naive_reference_retained"&&evaluation.reference){
    base.referenceForecast={method:"naive_reference",name:evaluation.displayed.name,label:evaluation.displayed.label,
      month,revenueTnd:round(shown.value),
      lowerTnd:shown.lower===null?null:round(shown.lower),upperTnd:shown.upper===null?null:round(shown.upper),
      bandReason:shown.bandReason,wape:round(evaluation.reference.wape)}
    base.warnings.push("Le chiffre disponible est une RÉFÉRENCE NAÏVE, pas une prévision de modèle : aucun modèle n'a démontré de gain.")
  }
  return base
}
