import {useEffect,useMemo,useState,type FormEvent} from "react"
import {ApiError,fetchSharedOverview,type AnalyticsOverview,type PlatformContext,type SharedFilters} from "../../api"
import {toApiError} from "../../apiErrors"
import {ANALYSES,METRICS,alignedToCutoff,delta,describeMetric,joinRows,previousScope,referenceComparisons,salesByRepresentative,sameRevision,scopeCoverage,serverPreviousScope,sourceMissing,undocumentedStart,validScope,type Scope,type Unit} from "./model"
import {biGroupFor,type BiView} from "../navigation"
import {formatCount,formatDate,formatDays,formatPercent,formatPoints,formatSignedPercent,formatTnd,formatTndShort,formatUnits} from "../format"
import {agencyLabel,agencyOptions,coverageLabel,platformStatusLabel,reasonLabel} from "../labels"
import {Modal,TabList} from "../a11y"
import {CSV_MIME,toCsv} from "../csv"
import {SessionIssue,type IssueActions} from "../SessionIssue"

type Pair={A:Scope;B:Scope}
type Result={A:AnalyticsOverview;B:AnalyticsOverview;scopes:Pair}
type Detail={title:string;description:string;unit:Unit;A:number|null;B:number|null;reasonA?:string|null;reasonB?:string|null}
// "N/D (raison)" when the server says why a value is absent; the plain format otherwise.
const withReason=(text:string,value:number|null,reason:string|null|undefined)=>value===null&&reason?text+" ("+reasonLabel(reason)+")":text
// Tiles and bars round amounts (compact); tables, details and exports keep the three decimals.
const fmt=(v:number|null,u:Unit,compact=false)=>u==="TND"?(compact?formatTndShort(v):formatTnd(v)):
  u==="%"?formatPercent(v):u==="j"?formatDays(v,1):u==="u"?formatUnits(v):formatCount(v)
const signed=(v:number|null,text:string)=>v!==null&&v>0?"+"+text:text
// The gap between two rates is read in points; a relative variation of a rate would mislead.
const formatDelta=(v:number|null,u:Unit)=>u==="%"?formatPoints(v):fmt(v,u)
const formatVariation=(percent:number|null,u:Unit)=>u==="%"?"—":formatSignedPercent(percent)
const scopeText=(s:Scope)=>agencyLabel(s.agency)+" · "+s.from+" → "+s.to
const headerPair=(scope:Scope):Pair=>({A:{...scope},B:previousScope(scope)})
function download(name:string,content:string,type:string) {
  const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement("a")
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Delta({a,b,unit}:{a:number|null;b:number|null;unit:Unit}) {
  const d=delta(a,b,unit),abs=signed(d.absolute,formatDelta(d.absolute,unit))
  return <span className="suite-delta">{abs} {unit!=="%"&&<span>· {formatSignedPercent(d.percent)}</span>}</span>
}
function ScopeForm({side,value,agencies,onChange}:{side:"A"|"B";value:Scope;agencies:string[];onChange:(s:Scope)=>void}) {
  return <div className={"suite-scope scope-"+side.toLowerCase()}><b><i/>Périmètre {side}</b>
    <div className="suite-scope-fields">
      <label>Du<input aria-label={"Début "+side} type="date" value={value.from} onChange={e=>onChange({...value,from:e.target.value})}/></label>
      <label>Au<input aria-label={"Fin "+side} type="date" value={value.to} onChange={e=>onChange({...value,to:e.target.value})}/></label>
      <label>Agence<select aria-label={"Agence "+side} value={value.agency} onChange={e=>onChange({...value,agency:e.target.value})}>
        <option value="all">Toutes autorisées</option>{agencies.map(a=><option key={a}>{a}</option>)}
      </select></label>
    </div>
  </div>
}
/**
 * `scope` is the agency and period chosen in the header: it is perimeter A, and B is the period
 * of equal length just before it. Changing the header re-synchronises both; the form below can
 * then adjust them until the header changes again. `pending` is true while the default period
 * waits for the data cut-off of the server: nothing is requested with a provisional range.
 */
export default function ComparisonWorkspace({view,onView,token,platform,checking,contextFailure,scope,pending,refresh,onConnect,onLegacy,issue}:{view:BiView;onView:(v:BiView)=>void;token:string|null;platform:PlatformContext|null;checking:boolean;
  /** Why the rights of the session could not be read; shown with its remedy instead of a generic message. */
  contextFailure:ApiError|null;scope:SharedFilters;pending:boolean;refresh:number;onConnect:()=>void;onLegacy:()=>void;issue:IssueActions}) {
  const [draft,setDraft]=useState<Pair>(()=>headerPair(scope))
  const [applied,setApplied]=useState<Pair>(()=>headerPair(scope))
  // True while B is "the period before A": its dates are then taken from the comparison block the
  // server returns with A (audit BI-26), the browser rule being only the fallback of an older payload.
  const [autoB,setAutoB]=useState(true),[draftAutoB,setDraftAutoB]=useState(true)
  const [result,setResult]=useState<Result|null>(null)
  const [loading,setLoading]=useState(false),[error,setError]=useState(""),[failure,setFailure]=useState<ApiError|null>(null)
  const headerKey=JSON.stringify([scope.agency,scope.from,scope.to])
  const [syncedHeader,setSyncedHeader]=useState(headerKey)
  const [dimensions,setDimensions]=useState<Partial<Record<BiView,string>>>({})
  const [measures,setMeasures]=useState<Partial<Record<BiView,string>>>({})
  const [expanded,setExpanded]=useState(false),[detail,setDetail]=useState<Detail|null>(null)
  const [search,setSearch]=useState(""),[page,setPage]=useState(0),[sort,setSort]=useState<{by:"label"|"a"|"b"|"delta";desc:boolean}>({by:"a",desc:true})
  // Adjusted while rendering, not in an effect: the request below must never leave with the
  // scopes of the previous header (for instance a provisional period, before the data cut-off is known).
  if(syncedHeader!==headerKey){
    const next=headerPair({agency:scope.agency,from:scope.from,to:scope.to})
    setSyncedHeader(headerKey);setDraft(next);setApplied(next);setAutoB(true);setDraftAutoB(true);setPage(0)
  }
  const config=ANALYSES[view],group=biGroupFor(view)
  const authorized=Boolean(token&&platform?.permissions.includes("analytics.bi.read")&&platform.platforms.bi.status==="available")
  const agencies=agencyOptions(platform?.principal.agencies)
  const agenciesKey=agencies.join("|")
  useEffect(()=>{
    // Reset unauthorized agency choices when switching identity; token never persisted.
    const allowed=(s:Scope):Scope=>s.agency==="all"||agencies.includes(s.agency)?s:{...s,agency:"all"}
    setDraft(p=>({A:allowed(p.A),B:allowed(p.B)}));setApplied(p=>({A:allowed(p.A),B:allowed(p.B)}))
    setResult(null);setDetail(null)
    // agenciesKey is a stable representation of the current principal's scope.
  },[token,agenciesKey])
  useEffect(()=>{
    setResult(null);setError("");setFailure(null);setDetail(null)
    if(!token||!authorized||pending){setLoading(false);return}
    if(!validScope(applied.A)||!validScope(applied.B)){setLoading(false);setError("Vérifiez les dates des deux périmètres.");return}
    if([applied.A,applied.B].some(s=>s.agency!=="all"&&!agencies.includes(s.agency))){setLoading(false);return}
    const abort=new AbortController()
    setLoading(true)
    const read=async():Promise<Result>=>{
      if(!autoB){
        const [A,B]=await Promise.all([fetchSharedOverview(token,applied.A,abort.signal),fetchSharedOverview(token,applied.B,abort.signal)])
        return {A,B,scopes:applied}
      }
      const A=await fetchSharedOverview(token,applied.A,abort.signal)
      const scopeB=serverPreviousScope(A,applied.A)??applied.B
      return {A,B:await fetchSharedOverview(token,scopeB,abort.signal),scopes:{A:applied.A,B:scopeB}}
    }
    read().then(next=>{
      if(abort.signal.aborted)return
      if(!sameRevision(next.A,next.B)){setError("Les deux réponses ne partagent pas la même révision / source. Actualisez pour éviter un écart incohérent.");return}
      setResult(next)
    }).catch(e=>{if(!abort.signal.aborted)setFailure(toApiError(e,"source analytique commune"))}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return()=>abort.abort()
  },[token,authorized,pending,applied,autoB,refresh,agenciesKey])
  useEffect(()=>{setSearch("");setPage(0);setDetail(null)},[view])
  const dim=config.dimensions.find(d=>d.id===dimensions[view])??config.dimensions[0]
  const measure=dim?.measures.find(m=>m.id===measures[view])??dim?.measures[0]
  const allMetricRows=useMemo(()=>config.metrics.map(id=>{const m=METRICS[id];const A=result?m.read(result.A):null,B=result?m.read(result.B):null
    // Label and formula are those the server wrote for perimeter A; each side keeps its own absence reason.
    const a=describeMetric(m,result?.A??null),b=describeMetric(m,result?.B??null)
    return {...m,label:a.label,formula:a.formula,A,B,reasonA:a.reason,reasonB:b.reason,governed:Boolean(m.kpi)}}),[view,result])
  // An indicator whose source is absent from the dataset on both sides is named on one line, not shown as an empty tile.
  const missingRows=allMetricRows.filter(m=>m.A===null&&m.B===null&&sourceMissing(m.reasonA)&&sourceMissing(m.reasonB))
  const metricRows=allMetricRows.filter(m=>!missingRows.includes(m))
  const governedRows=metricRows.filter(m=>m.governed)
  const references=referenceComparisons(result?.A??null)
  const representatives=view==="sales"?salesByRepresentative(result?.A??null):null
  // B is the server's previous period when its dates are those of the comparison block of A.
  const previousReference=result?references.find(r=>r.key==="previousPeriod"&&r.from===result.scopes.B.from&&r.to===result.scopes.B.to&&result.scopes.A.agency===result.scopes.B.agency):undefined
  const variationLabel=previousReference?.shortLabel??"Variation A / B"
  const rows=useMemo(()=>result&&measure?joinRows(measure.read(result.A),measure.read(result.B),result.scopes.A,result.scopes.B,dim?.monthly):[],[result,measure,dim])
  const filtered=useMemo(()=>rows.filter(r=>r.label.toLocaleLowerCase("fr").includes(search.toLocaleLowerCase("fr"))).sort((x,y)=>{
    if(sort.by==="label")return x.label.localeCompare(y.label,"fr")*(sort.desc?-1:1)
    const value=(r:typeof x)=>sort.by==="delta"?delta(r.a,r.b,measure?.unit??"nb").absolute:sort.by==="a"?r.a:r.b
    const a=value(x),b=value(y)
    if(a===null)return b===null?0:1;if(b===null)return -1
    return (a-b)*(sort.desc?-1:1)
  }),[rows,search,sort,measure])
  const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(page,pages-1)
  const top=rows.slice(0,6),maximum=Math.max(1,...top.flatMap(r=>[Math.abs(r.a??0),Math.abs(r.b??0)]))
  const changed=JSON.stringify(draft)!==JSON.stringify(applied)
  // Editing either perimeter by hand makes B an explicit choice; the two buttons above restore "the period before A".
  const change=(side:"A"|"B",value:Scope)=>{setDraftAutoB(false);setDraft(p=>({...p,[side]:value}))}
  const submit=(e:FormEvent)=>{e.preventDefault();setPage(0);setAutoB(draftAutoB);setApplied({A:{...draft.A},B:{...draft.B}})}
  const openDetail=(m:Detail)=>setDetail(m)
  // Both responses share one revision, hence one cut-off date.
  const cutoff=result?.A.snapshot.asOf??""
  const coverage=result?{A:scopeCoverage(result.scopes.A,cutoff),B:scopeCoverage(result.scopes.B,cutoff)}:null
  const unequal=Boolean(coverage?.A&&coverage.B&&(coverage.A.partial||coverage.B.partial)&&coverage.A.observed!==coverage.B.observed)
  const aligned=result&&coverage?.A?.partial?alignedToCutoff(result.scopes.A,cutoff):null
  // A scope that starts before the first documented month covers fewer months than it spans.
  const history=result?(["A","B"] as const).flatMap(side=>{const first=undocumentedStart(result[side],result.scopes[side]);return first?[{side,first}]:[]}):[]
  const coverageText=(side:"A"|"B")=>{const c=coverage?.[side];return c?"Périmètre "+side+" : "+c.observed+" jour"+(c.observed>1?"s":"")+" observé"+(c.observed>1?"s":"")+" sur "+c.days:""}
  const exportReport=(type:"csv"|"json")=>{
    if(!result)return
    const metadata={scopes:result.scopes,snapshotA:result.A.snapshotId,snapshotB:result.B.snapshotId,source:result.A.snapshot,readOnly:true,view,coverageA:result.A.insights?.coverage,coverageB:result.B.insights?.coverage}
    const values=allMetricRows.map(({id,label,unit,formula,A,B,reasonA,reasonB})=>({id,label,unit,formula,A,B,reasonA,reasonB,...delta(A,B,unit)}))
    if(type==="json")download("ai-negoce-"+view+"-comparaison.json",JSON.stringify({...metadata,metrics:values,dimension:dim?.label,measure:measure?.label,rows},null,2),"application/json")
    else {
      const csv:unknown[][]=[["Source",metadata.source.source],["Arrêté",metadata.source.asOf],["Révision",metadata.source.revision??"N/D"],["Périmètre A",scopeText(result.scopes.A)],["Périmètre B",scopeText(result.scopes.B)],["Indicateur","Unité","Formule","A","B","Écart","Variation %","Absence A","Absence B"],...values.map(m=>[m.label,m.unit,m.formula,m.A,m.B,m.absolute,m.percent,m.reasonA?reasonLabel(m.reasonA):"",m.reasonB?reasonLabel(m.reasonB):""]),[],["Ventilation",dim?.label,measure?.label],["Groupe","A","B","Écart","Variation %"],...rows.map(r=>{const d=delta(r.a,r.b,measure?.unit??"nb");return [r.label,r.a,r.b,d.absolute,d.percent]})]
      download("ai-negoce-"+view+"-comparaison.csv",toCsv(csv),CSV_MIME)
    }
  }
  return <section className="suite-bi" aria-label="Analyse comparative A/B">
    <TabList label="Analyses du domaine" tabs={group.views} selected={view} onSelect={onView}/>
    <form className="suite-panel suite-comparison-form" onSubmit={submit}>
      <header><h2>Comparer deux périmètres</h2><div className="suite-actions">
        <button type="button" onClick={()=>{setDraftAutoB(false);setDraft(p=>({A:{...p.B},B:{...p.A}}))}}>Inverser A/B</button>
        <button type="button" onClick={()=>{setDraftAutoB(true);setDraft(p=>({...p,B:previousScope(p.A)}))}}>Période précédente</button>
        <button type="button" onClick={()=>{setDraftAutoB(true);setDraft(headerPair(scope))}}>Réinitialiser</button>
      </div></header>
      <div className="suite-scopes"><ScopeForm side="A" value={draft.A} agencies={agencies} onChange={v=>change("A",v)}/><ScopeForm side="B" value={draft.B} agencies={agencies} onChange={v=>change("B",v)}/></div>
      <div className="suite-form-foot"><span>{changed?"Modifications non appliquées":result?"Périmètres appliqués":"Les données sont calculées par le serveur autorisé."} · Le périmètre A reprend l’agence et la période du bandeau ; B est la période précédente de même durée.</span><button className="suite-primary" type="submit" disabled={!authorized||loading||!validScope(draft.A)||!validScope(draft.B)}>Comparer</button></div>
    </form>
    {!token?<div className="suite-panel suite-empty"><h2>Connectez la session centrale</h2><p>Les résultats de production ne sont jamais remplacés par des chiffres de maquette.</p><button type="button" className="suite-primary" onClick={onConnect}>Connecter le sandbox local</button>{import.meta.env.DEV&&<a href="/platform/suite-preview/" target="_blank" rel="noreferrer">Découvrir la maquette fictive</a>}</div>:
     !platform?(contextFailure?<SessionIssue failure={contextFailure} {...issue}/>:checking?<div className="suite-panel suite-empty" role="status">Vérification des droits d’accès…</div>:null):
     !platform.permissions.includes("analytics.bi.read")?<div className="suite-error" role="alert" data-session-issue="forbidden">Accès refusé : votre profil n’est pas autorisé à consulter les analyses Data Analytics.</div>:
     !authorized?<div className="suite-error" role="alert" data-session-issue="unavailable">Source indisponible : le module Data Analytics n’est pas disponible pour cette session ({platformStatusLabel(platform.platforms.bi.status).toLowerCase()}).</div>:
     pending?<div className="suite-panel suite-empty" role="status">Lecture de la date d’arrêté des données…</div>:null}
    {error&&<div role="alert" className="suite-error">{error}</div>}
    {failure&&<SessionIssue failure={failure} {...issue}/>}
    {loading&&<div className="suite-panel suite-empty" role="status">Calcul des deux périmètres…</div>}
    {result&&<div className="suite-provenance" data-suite-snapshot-a={result.A.snapshotId} data-suite-snapshot-b={result.B.snapshotId}>
      <span>{result.A.snapshot.isSynthetic?"Données synthétiques du serveur":"Source non synthétique — vérifier la certification"} · {result.A.snapshot.source} · arrêté {result.A.snapshot.asOf} · révision {result.A.snapshot.revision??"N/D"}</span>
      <span>A : {scopeText(result.scopes.A)} — B : {scopeText(result.scopes.B)}{previousReference?" · B = "+previousReference.label:""}</span>
      <span>Couverture des coûts — A : {coverageLabel(result.A.bi.data.marginCoverage)} · B : {coverageLabel(result.B.bi.data.marginCoverage)}</span>
    </div>}
    {result&&coverage&&unequal&&<div className="suite-panel suite-cutoff" role="status" data-suite-cutoff={cutoff}>
      <div><b>Durées observées différentes</b>
        <p>Les données s’arrêtent au {formatDate(cutoff)}. {coverageText("A")}. {coverageText("B")}. Les écarts ci-dessous comparent donc des durées différentes.</p></div>
      {aligned&&<button type="button" className="suite-primary" onClick={()=>{setPage(0);setDraftAutoB(true);setAutoB(true);setDraft(aligned);setApplied(aligned)}}>Comparer à durée égale</button>}
    </div>}
    {history.map(h=><p className="suite-note" role="note" key={h.side} data-suite-history={h.side}>Périmètre {h.side} : aucune vente enregistrée avant {h.first.slice(5)}/{h.first.slice(0,4)}, alors qu’il commence le {formatDate(result!.scopes[h.side].from)}. Ses totaux couvrent donc moins de mois que sa durée : lisez les écarts avec cette réserve.</p>)}
    {config.note&&<p className="suite-note">{config.note}</p>}
    <div className="suite-kpis">{metricRows.slice(0,4).map(m=><button type="button" key={m.id} className="suite-kpi" data-suite-kpi={m.id} title={result?m.formula+" — A : "+withReason(fmt(m.A,m.unit),m.A,m.reasonA)+" · B : "+withReason(fmt(m.B,m.unit),m.B,m.reasonB):undefined} onClick={()=>openDetail({title:m.label,description:m.formula,unit:m.unit,A:m.A,B:m.B,reasonA:m.reasonA,reasonB:m.reasonB})}>
      <span>{m.label}</span><div className="suite-value-a"><b>A</b><strong>{fmt(m.A,m.unit,true)}</strong></div>
      <div className="suite-value-b"><b>B</b>{fmt(m.B,m.unit,true)}</div><Delta a={m.A} b={m.B} unit={m.unit}/></button>)}</div>
    {result&&references.length>0&&<section className="suite-panel" data-suite-references aria-label="Comparaisons de référence calculées par le serveur"><header><h2>Chiffre d’affaires HT : comparaisons de référence</h2></header>
      <div className="suite-table-wrap"><table><thead><tr><th>Comparaison</th><th>CA HT de référence</th><th>Variation du CA HT</th></tr></thead>
      <tbody>{references.map(r=><tr key={r.key} data-suite-reference={r.key}><td title={r.label}>{r.shortLabel}</td>
        <td>{r.revenue===null?"N/D"+(r.reason?" — "+reasonLabel(r.reason):""):formatTnd(r.revenue)}</td>
        <td>{r.changePercent===null?"N/D"+(r.revenue!==null&&r.reason?" — "+reasonLabel(r.reason):""):formatSignedPercent(r.changePercent)}</td></tr>)}</tbody></table></div>
      <p className="suite-note">Périodes de référence et variations calculées par le serveur pour le périmètre A ({result.A.insights?.comparison?.current?.label??scopeText(result.scopes.A)}).</p>
    </section>}
    {result&&governedRows.length>0&&<section className="suite-panel" data-suite-governed aria-label="Indicateurs gouvernés"><header><h2>Indicateurs gouvernés par le serveur</h2></header>
      <div className="suite-table-wrap"><table><thead><tr><th>Indicateur</th><th>A</th><th>B</th><th>Écart</th><th>Formule</th></tr></thead>
      <tbody>{governedRows.map(m=>{const d=delta(m.A,m.B,m.unit);return <tr key={m.id} data-suite-governed-kpi={m.id}><td><button type="button" className="suite-text-button" title={m.formula} onClick={()=>openDetail({title:m.label,description:m.formula,unit:m.unit,A:m.A,B:m.B,reasonA:m.reasonA,reasonB:m.reasonB})}>{m.label}</button></td>
        <td data-suite-reason={m.reasonA??undefined}>{withReason(fmt(m.A,m.unit),m.A,m.reasonA)}</td><td data-suite-reason={m.reasonB??undefined}>{withReason(fmt(m.B,m.unit),m.B,m.reasonB)}</td>
        <td>{signed(d.absolute,formatDelta(d.absolute,m.unit))}</td><td className="suite-formula">{m.formula}</td></tr>})}</tbody></table></div>
    </section>}
    {result&&missingRows.map(m=><p className="suite-note" role="note" key={m.id} data-suite-unavailable={m.id}>Non disponible : {m.label} — {reasonLabel(m.reasonA)}.</p>)}
    {representatives&&(representatives.status==="observed"?<section className="suite-panel" data-suite-representatives aria-label={representatives.label}><header><h2>{representatives.label} · périmètre A</h2></header>
      <div className="suite-table-wrap"><table><thead><tr><th>Commercial</th><th>CA HT</th><th>Factures</th><th>Part du CA</th></tr></thead>
      <tbody>{representatives.rows.map(r=><tr key={r.representative}><td>{r.representative}</td><td>{formatTnd(r.revenue)}</td><td>{formatCount(r.invoices)}</td><td>{formatPercent(r.sharePercent)}</td></tr>)}
      {!representatives.rows.length&&<tr><td colSpan={4}>Aucun commercial sur ce périmètre.</td></tr>}</tbody></table></div>
      <p className="suite-note">{representatives.formula} {formatCount(representatives.representativeCount)} commercial(aux) sur le périmètre · CA sans commercial renseigné : {formatTnd(representatives.unassignedRevenue)}.</p>
    </section>:<p className="suite-note" role="note" data-suite-unavailable="representatives">Non disponible : ventes par commercial — {representatives.reasonCode?reasonLabel(representatives.reasonCode):representatives.reason}.</p>)}
    <div className="suite-analysis-toolbar suite-panel">
      {dim&&<><label>Ventiler par<select value={dim.id} onChange={e=>{setDimensions(p=>({...p,[view]:e.target.value}));setMeasures(p=>({...p,[view]:""}));setPage(0);setSearch("")}}>{config.dimensions.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
        {measure&&<label>Indicateur<select value={measure.id} onChange={e=>{setMeasures(p=>({...p,[view]:e.target.value}));setPage(0)}}>{dim.measures.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}</>}
      <div className="suite-actions"><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Réduire les KPI":"Tous les KPI"}</button><button type="button" onClick={()=>exportReport("csv")} disabled={!result}>CSV</button><button type="button" onClick={()=>exportReport("json")} disabled={!result}>JSON</button></div>
    </div>
    {dim&&measure&&<div className="suite-panel suite-chart"><header><h2>{measure.label} · {dim.label}</h2><div className="suite-legend"><span><i className="series-a"/>A</span><span><i className="series-b"/>B</span></div></header>
      {top.length===0?<div className="suite-empty">Aucune ventilation disponible pour ces périmètres.</div>:<div className="suite-bars" role="img" aria-label={"Comparaison des amplitudes "+measure.label+" par "+dim.label}>
        {top.map(row=><div key={row.key} className="suite-bar-group"><b>{row.label}</b>{([["A",row.a],["B",row.b]] as const).map(([side,value])=><div className="suite-bar-row" key={side}><span>{side}</span><div className="suite-bar-track"><div className={"series-"+side.toLowerCase()} style={{width:Math.abs(value??0)/maximum*100+"%"}}/></div><span>{fmt(value,measure.unit,true)}</span></div>)}</div>)}
      </div>}
      <p className="suite-note">Longueur des barres : valeur absolue ; les montants restent signés. Les écarts de taux se lisent en points (pts). {dim.note}</p>
    </div>}
    {dim&&measure&&<section className="suite-panel"><header><h2>Comparatif détaillé</h2><input aria-label="Rechercher dans le comparatif" type="search" placeholder="Rechercher" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></header>
      <div className="suite-table-wrap"><table><thead><tr>{([["label","Groupe"],["a","Valeur A"],["b","Valeur B"],["delta","Écart"]] as const).map(([by,label])=><th key={by}><button type="button" onClick={()=>setSort(p=>({by,desc:p.by===by?!p.desc:by!=="label"}))}>{label} {sort.by===by?(sort.desc?"↓":"↑"):"↕"}</button></th>)}<th title={previousReference?.label}>{variationLabel}</th></tr></thead>
      <tbody>{filtered.slice(currentPage*10,currentPage*10+10).map(r=>{const d=delta(r.a,r.b,measure.unit);return <tr key={r.key}><td><button className="suite-text-button" onClick={()=>openDetail({title:r.label,description:dim.note??measure.label,unit:measure.unit,A:r.a,B:r.b})}>{r.label}</button></td><td>{fmt(r.a,measure.unit)}</td><td>{fmt(r.b,measure.unit)}</td><td>{signed(d.absolute,formatDelta(d.absolute,measure.unit))}</td><td>{formatVariation(d.percent,measure.unit)}</td></tr>})}
      {!filtered.length&&<tr><td colSpan={5}>Aucun résultat disponible.</td></tr>}</tbody></table></div>
      <div className="suite-table-footer"><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Précédent</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage>=pages-1} onClick={()=>setPage(currentPage+1)}>Suivant</button></div>
    </section>}
    {expanded&&<section className="suite-panel"><header><h2>Tous les indicateurs</h2></header><div className="suite-table-wrap"><table><thead><tr><th>Indicateur</th><th>A</th><th>B</th><th>Écart</th><th title={previousReference?.label}>{variationLabel}</th></tr></thead><tbody>{metricRows.map(m=>{const d=delta(m.A,m.B,m.unit);return <tr key={m.id}><td><button className="suite-text-button" title={m.formula} onClick={()=>openDetail({title:m.label,description:m.formula,unit:m.unit,A:m.A,B:m.B,reasonA:m.reasonA,reasonB:m.reasonB})}>{m.label}</button></td><td>{withReason(fmt(m.A,m.unit),m.A,m.reasonA)}</td><td>{withReason(fmt(m.B,m.unit),m.B,m.reasonB)}</td><td>{signed(d.absolute,formatDelta(d.absolute,m.unit))}</td><td>{formatVariation(d.percent,m.unit)}</td></tr>})}</tbody></table></div></section>}
    <button className="suite-text-button" onClick={onLegacy}>Ouvrir les analyses détaillées existantes (BI 360 / V6)</button>
    {detail&&<Modal label={detail.title} onClose={()=>setDetail(null)}><div className="modal-header"><h2>{detail.title}</h2><button type="button" onClick={()=>setDetail(null)}>Fermer</button></div><p>{detail.description}</p><p>A : {withReason(fmt(detail.A,detail.unit),detail.A,detail.reasonA)} · B : {withReason(fmt(detail.B,detail.unit),detail.B,detail.reasonB)}</p><Delta a={detail.A} b={detail.B} unit={detail.unit}/>{result&&<p className="suite-note">Source : {result.A.snapshot.source}, révision {result.A.snapshot.revision??"N/D"}, arrêtée au {result.A.snapshot.asOf}. Aucun write-back ERP.</p>}</Modal>}
  </section>
}
