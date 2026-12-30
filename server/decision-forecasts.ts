/** Transparent chronological monthly forecast for sales and documented collections.
 * No point forecasts on inadmissible history; error bands are descriptive, not confidence intervals.
 * Admission rule and thresholds: forecast-evaluation.ts and DS_POLICY (ds-policy.ts).
 */
import type { Dataset, Filters } from './services.js'
import { DS_POLICY } from './ds-policy.ts'
import { admissionSummary, evaluateSeries, historicalMean, lastValue, legacyStatus, linearTrend, movingAverage, seasonalNaive } from './forecast-evaluation.ts'
const month=(d:string)=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1
const stamp=(n:number)=>`${Math.floor(n/12)}-${String(n%12+1).padStart(2,'0')}`
const r3=(v:number)=>Math.round(v*1000)/1000
const permitted=(agency:string,f:Filters)=>!f.agencies||f.agencies==='*'||f.agencies.includes(agency)
// DS-02: naive references and candidates are distinct roles. A candidate is chosen on a
// selection window and admitted on a later test window, only if it beats the best naive
// reference by the documented margin; seasonal methods need 24 months and measured seasonality.
const policy=DS_POLICY.forecast
export const FORECAST_REFERENCES=[lastValue('last_month'),historicalMean('historical_mean'),seasonalNaive('seasonal_12')]
export const FORECAST_CANDIDATES=[movingAverage(3,'mean_3'),movingAverage(6,'mean_6'),linearTrend('linear_trend')]
type Point={month:string;amountTnd:number;lowerTnd:number;upperTnd:number}
type ReferencePoint={month:string;amountTnd:number;lowerTnd:number|null;upperTnd:number|null;bandReason:string|null}
type ReferenceForecast={method:'naive_reference';name:string;label:string;wape:number;predictions:ReferencePoint[]}
function forecast(values:Map<number,number>,cutoff:number,start:number){
 const actualMonths=[...values.keys()].filter(m=>m>=start&&m<=cutoff).sort((a,b)=>a-b)
 const first=actualMonths[0]??cutoff+1
 const n=Math.min(policy.maxHistoryMonths,Math.max(0,cutoff-first+1)),begin=cutoff-n+1
 const ys=Array.from({length:n},(_,i)=>(values.get(begin+i)??0)/1000)
 const observed=actualMonths.filter(m=>m>=begin).length
 const common={trainingMonths:n,observedMonths:observed,holdoutMonths:0,model:null as string|null,wape:null as number|null,baselineWape:null as number|null,bias:null as number|null,predictions:[] as Point[],referenceForecast:null as ReferenceForecast|null}
 const minimum=policy.minTrainMonths+policy.minOriginsForReference
 const blocked=n<minimum||observed/n<policy.minObservedShare||ys.some(y=>y<0)
 const e=evaluateSeries(blocked?[]:ys,{references:FORECAST_REFERENCES,candidates:FORECAST_CANDIDATES,horizons:3,maxWape:policy.maxWapeRevenue})
 const admission=admissionSummary(e)
 if(e.decision==='insufficient_history'){const reason=blocked?`Minimum ${minimum} mois clos et ${policy.minObservedShare*100} % de mois observés ; historique net non négatif requis.`:e.reason;return {...common,status:'insufficient_history' as const,admission:{...admission,reason},reason}}
 const out={...common,holdoutMonths:e.testOrigins,model:e.model?.name??null,wape:e.model?r3(e.model.wape):null,baselineWape:e.reference?r3(e.reference.wape):null,bias:e.model?r3(e.model.bias):null,status:legacyStatus(e.decision),admission}
 if(e.decision==='model_admitted'&&e.displayed&&e.displayed.horizons.every(h=>h.lower!==null&&h.upper!==null))
  return {...out,predictions:e.displayed.horizons.map(h=>({month:stamp(cutoff+h.horizon),amountTnd:r3(h.value),lowerTnd:r3(h.lower!),upperTnd:r3(h.upper!)})),reason:e.reason+' Bande = quantiles empiriques 5–95 % des erreurs observées à chaque horizon, descriptive et non calibrée.'}
 if(e.decision==='naive_reference_retained'&&e.displayed&&e.reference)
  return {...out,referenceForecast:{method:'naive_reference' as const,name:e.displayed.name,label:e.displayed.label,wape:r3(e.reference.wape),predictions:e.displayed.horizons.map(h=>({month:stamp(cutoff+h.horizon),amountTnd:r3(h.value),lowerTnd:h.lower===null?null:r3(h.lower),upperTnd:h.upper===null?null:r3(h.upper),bandReason:h.bandReason}))},reason:e.reason}
 return {...out,status:'rejected_backtest' as const,reason:e.reason}
}
export function buildDecisionForecasts(data:Dataset,f:Filters={}){
 const end=f.to&&f.to<data.metadata.asOf?f.to:data.metadata.asOf
 const cutoff=month(end)-1 // even if date is last of month, never assume period closure
 const start=f.from?month(f.from)+(f.from.slice(8)!=='01'?1:0):cutoff-59
 const series=new Map<string,{kind:'sales'|'collections';dimension:'total'|'agency'|'family';label:string;agency:string|null;months:Map<number,number>}>()
 const add=(kind:'sales'|'collections',dimension:'total'|'agency'|'family',label:string,agency:string|null,d:string,v:number)=>{const m=month(d);if(!Number.isFinite(v)||!Number.isFinite(m)||m<start||m>cutoff)return;const k=JSON.stringify([kind,dimension,agency,label]);const x=series.get(k)??{kind,dimension,label,agency,months:new Map()};x.months.set(m,(x.months.get(m)??0)+Math.round(v*1000));series.set(k,x)}
 const seen=new Set<string>();for(const s of data.sales){if(!permitted(s.agency,f)||s.status==='cancelled'||s.date>end||(f.from&&s.date<f.from))continue;const k=JSON.stringify([s.agency,s.id]);if(seen.has(k))continue;seen.add(k);add('sales','total','Toutes agences autorisées',null,s.date,s.revenue);add('sales','agency',s.agency,s.agency,s.date,s.revenue);add('sales','family',s.family,s.agency,s.date,s.revenue)}
 const payments=new Set<string>();for(const p of data.collections??[]){if(!permitted(p.agency,f)||p.date>end||(f.from&&p.date<f.from))continue;const k=JSON.stringify([p.agency,p.id]);if(payments.has(k))continue;payments.add(k);add('collections','total','Toutes agences autorisées',null,p.date,p.amountTnd);add('collections','agency',p.agency,p.agency,p.date,p.amountTnd)}
 const rank=(d:string)=>d==='model_admitted'?0:d==='naive_reference_retained'?1:d==='rejected'?2:3
 const rows=[...series.values()].map(({months,...x})=>({...x,...forecast(months,cutoff,start)})).sort((a,b)=>rank(a.admission.decision)-rank(b.admission.decision)||a.kind.localeCompare(b.kind)||a.dimension.localeCompare(b.dimension)||a.label.localeCompare(b.label))
 // DS-03: true totals over every evaluated series, independent of the 100-row list.
 const returned=rows.slice(0,DS_POLICY.listLimit),tally=(d:string)=>rows.filter(r=>r.admission.decision===d).length
 const totals={evaluated:rows.length,admitted:tally('model_admitted'),naiveReferenceRetained:tally('naive_reference_retained'),rejected:tally('rejected'),insufficientHistory:tally('insufficient_history'),returned:returned.length}
 return {version:'ds-decision-forecast-v1' as const,verifiedProduction:false as const,policyVersion:DS_POLICY.version,evaluated:totals.evaluated,admitted:totals.admitted,totals,rows:returned,note:'Ventes HT et paiements documentaires, fenêtres et agences autorisées, jusqu’à 3 mois ; pas de trésorerie bancaire ni de demande latente. Un modèle n’est admis que s’il bat la meilleure référence naïve sur une fenêtre de test distincte de la sélection ; sinon la référence naïve est fournie et libellée comme telle. Les modèles sont pilotes ; données complètes et validation métier indispensables.'}
}
