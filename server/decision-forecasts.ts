/** Transparent chronological monthly forecast for sales and documented collections.
 * No point forecasts on inadmissible history; error bands are descriptive, not confidence intervals.
 */
import type { Dataset, Filters } from './services.js'
const month=(d:string)=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1
const stamp=(n:number)=>`${Math.floor(n/12)}-${String(n%12+1).padStart(2,'0')}`
const r3=(v:number)=>Math.round(v*1000)/1000
const permitted=(agency:string,f:Filters)=>!f.agencies||f.agencies==='*'||f.agencies.includes(agency)
const candidates=[{name:'last_month',predict:(h:number[])=>h[h.length-1]},{name:'mean_3',predict:(h:number[])=>h.slice(-3).reduce((n,v)=>n+v,0)/3},{name:'mean_6',predict:(h:number[])=>h.slice(-6).reduce((n,v)=>n+v,0)/6},{name:'seasonal_12',predict:(h:number[])=>h[h.length-12]}]
type Point={month:string;amountTnd:number;lowerTnd:number;upperTnd:number}
function forecast(values:Map<number,number>,cutoff:number,start:number){
 const actualMonths=[...values.keys()].filter(m=>m>=start&&m<=cutoff).sort((a,b)=>a-b)
 const first=actualMonths[0]??cutoff+1
 const n=Math.min(60,Math.max(0,cutoff-first+1)),begin=cutoff-n+1
 const ys=Array.from({length:n},(_,i)=>(values.get(begin+i)??0)/1000)
 const observed=actualMonths.filter(m=>m>=begin).length
 const common={trainingMonths:n,observedMonths:observed,holdoutMonths:0,model:null as string|null,wape:null as number|null,baselineWape:null as number|null,bias:null as number|null,predictions:[] as Point[]}
 const insufficient={...common,status:'insufficient_history' as const,reason:'Minimum 10 mois clos et 80 % de mois observés ; historique net non négatif requis.'}
 if(n<10||observed/n<.8||ys.some(y=>y<0))return insufficient
 const hold=4,truth=ys.slice(-hold),total=truth.reduce((a,b)=>a+Math.abs(b),0)
 if(total<=0)return insufficient
 const scored=candidates.filter(c=>c.name!=='seasonal_12'||n>=16).map(c=>{const errors=truth.map((v,i)=>c.predict(ys.slice(0,n-hold+i))-v),absolute=errors.reduce((a,b)=>a+Math.abs(b),0);return {c,wape:absolute/total,bias:errors.reduce((a,b)=>a+b,0)/total,mae:absolute/hold}}).sort((a,b)=>a.wape-b.wape||Math.abs(a.bias)-Math.abs(b.bias)||a.c.name.localeCompare(b.c.name))
 const best=scored[0],baseline=scored.find(x=>x.c.name==='last_month')!
 const out={...common,holdoutMonths:hold,model:best.c.name,wape:r3(best.wape),baselineWape:r3(baseline.wape),bias:r3(best.bias)}
 if(best.wape>.35||Math.abs(best.bias)>.30)return {...out,status:'rejected_backtest' as const,reason:'Erreur WAPE >35 % ou biais absolu >30 % ; prédiction non publiée.'}
 const history=[...ys],predictions:Point[]=[]
 for(let i=1;i<=3;i++){const predicted=Math.max(0,best.c.predict(history));history.push(predicted);predictions.push({month:stamp(cutoff+i),amountTnd:r3(predicted),lowerTnd:r3(Math.max(0,predicted-best.mae)),upperTnd:r3(predicted+best.mae)})}
 return {...out,status:'backtested_pilot' as const,predictions,reason:'Test chronologique walk-forward sur quatre mois clos ; la bande représente ± erreur moyenne absolue, non un intervalle probabiliste.'}
}
export function buildDecisionForecasts(data:Dataset,f:Filters={}){
 const end=f.to&&f.to<data.metadata.asOf?f.to:data.metadata.asOf
 const cutoff=month(end)-1 // even if date is last of month, never assume period closure
 const start=f.from?month(f.from)+(f.from.slice(8)!=='01'?1:0):cutoff-59
 const series=new Map<string,{kind:'sales'|'collections';dimension:'total'|'agency'|'family';label:string;agency:string|null;months:Map<number,number>}>()
 const add=(kind:'sales'|'collections',dimension:'total'|'agency'|'family',label:string,agency:string|null,d:string,v:number)=>{const m=month(d);if(!Number.isFinite(v)||!Number.isFinite(m)||m<start||m>cutoff)return;const k=JSON.stringify([kind,dimension,agency,label]);const x=series.get(k)??{kind,dimension,label,agency,months:new Map()};x.months.set(m,(x.months.get(m)??0)+Math.round(v*1000));series.set(k,x)}
 const seen=new Set<string>();for(const s of data.sales){if(!permitted(s.agency,f)||s.status==='cancelled'||s.date>end||(f.from&&s.date<f.from))continue;const k=JSON.stringify([s.agency,s.id]);if(seen.has(k))continue;seen.add(k);add('sales','total','Toutes agences autorisées',null,s.date,s.revenue);add('sales','agency',s.agency,s.agency,s.date,s.revenue);add('sales','family',s.family,s.agency,s.date,s.revenue)}
 const payments=new Set<string>();for(const p of data.collections??[]){if(!permitted(p.agency,f)||p.date>end||(f.from&&p.date<f.from))continue;const k=JSON.stringify([p.agency,p.id]);if(payments.has(k))continue;payments.add(k);add('collections','total','Toutes agences autorisées',null,p.date,p.amountTnd);add('collections','agency',p.agency,p.agency,p.date,p.amountTnd)}
 const rows=[...series.values()].map(({months,...x})=>({...x,...forecast(months,cutoff,start)})).sort((a,b)=>Number(b.status==='backtested_pilot')-Number(a.status==='backtested_pilot')||a.kind.localeCompare(b.kind)||a.dimension.localeCompare(b.dimension)||a.label.localeCompare(b.label))
 return {version:'ds-decision-forecast-v1' as const,verifiedProduction:false as const,evaluated:rows.length,admitted:rows.filter(r=>r.status==='backtested_pilot').length,rows:rows.slice(0,100),note:'Ventes HT et paiements documentaires, fenêtres et agences autorisées, jusqu’à 3 mois ; pas de trésorerie bancaire ni de demande latente. Les modèles sont pilotes ; données complètes et validation métier indispensables.'}
}
