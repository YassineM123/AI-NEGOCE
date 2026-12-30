import {useEffect,useMemo,useState,type FormEvent} from "react"
import {fetchSharedOverview,type AnalyticsOverview,type PlatformContext,type SharedFilters} from "../../api"
import {ANALYSES,METRICS,alignedToCutoff,delta,joinRows,previousScope,sameRevision,scopeCoverage,validScope,type Scope,type Unit} from "./model"
import {biGroupFor,type BiView} from "../navigation"

const AGENCY_NAMES=["Tunis Centre","Sfax","Sousse","Bizerte","Nabeul","Non ventilée (extraction)"]
type Pair={A:Scope;B:Scope}
type Result={A:AnalyticsOverview;B:AnalyticsOverview;scopes:Pair}
type Detail={title:string;description:string;unit:Unit;A:number|null;B:number|null}
const fmt=(v:number|null,u:Unit,compact=false)=>v===null||!Number.isFinite(v)?"N/D":
  new Intl.NumberFormat("fr-FR",{minimumFractionDigits:u==="TND"&&!compact?3:0,maximumFractionDigits:u==="TND"?(compact?0:3):u==="%"||u==="j"?1:0}).format(v)+(u==="nb"?"":u==="TND"?" DT":" "+u)
const formatDelta=(v:number|null,u:Unit)=>u==="%"?(v===null?"N/D":new Intl.NumberFormat("fr-FR",{maximumFractionDigits:1}).format(v)+" pts"):fmt(v,u)
const frDate=(iso:string)=>iso.split("-").reverse().join("/")
const scopeText=(s:Scope)=> (s.agency==="all"?"Toutes agences autorisées":s.agency)+" · "+s.from+" → "+s.to
const csvCell=(v:unknown)=>{let s=String(v??"N/D");if(typeof v==="string"&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
function download(name:string,content:string,type:string) {
  const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement("a")
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Delta({a,b,unit}:{a:number|null;b:number|null;unit:Unit}) {
  const d=delta(a,b,unit),abs=d.absolute===null?"N/D":(d.absolute>0?"+":"")+formatDelta(d.absolute,unit)
  const pct=d.percent===null?"N/D":(d.percent>0?"+":"")+d.percent.toFixed(1)+" %"
  return <span className="suite-delta">{abs} <span>· {pct}</span></span>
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
export default function ComparisonWorkspace({view,onView,token,platform,initial,refresh,onConnect,onLegacy}:{view:BiView;onView:(v:BiView)=>void;token:string|null;platform:PlatformContext|null;initial:SharedFilters;refresh:number;onConnect:()=>void;onLegacy:()=>void}) {
  const [draft,setDraft]=useState<Pair>(()=>({A:{...initial},B:previousScope(initial)}))
  const [applied,setApplied]=useState<Pair>(()=>({A:{...initial},B:previousScope(initial)}))
  const [result,setResult]=useState<Result|null>(null)
  const [loading,setLoading]=useState(false),[error,setError]=useState("")
  const [dimensions,setDimensions]=useState<Partial<Record<BiView,string>>>({})
  const [measures,setMeasures]=useState<Partial<Record<BiView,string>>>({})
  const [expanded,setExpanded]=useState(false),[detail,setDetail]=useState<Detail|null>(null)
  const [search,setSearch]=useState(""),[page,setPage]=useState(0),[sort,setSort]=useState<{by:"label"|"a"|"b"|"delta";desc:boolean}>({by:"a",desc:true})
  const config=ANALYSES[view],group=biGroupFor(view)
  const authorized=Boolean(token&&platform?.permissions.includes("analytics.bi.read")&&platform.platforms.bi.status==="available")
  const agencies:string[]=platform?.principal.agencies==="*"?AGENCY_NAMES:platform?.principal.agencies??[]
  const agenciesKey=agencies.join("|")
  useEffect(()=>{
    // Reset unauthorized agency choices when switching identity; token never persisted.
    const allowed=(s:Scope):Scope=>s.agency==="all"||agencies.includes(s.agency)?s:{...s,agency:"all"}
    setDraft(p=>({A:allowed(p.A),B:allowed(p.B)}));setApplied(p=>({A:allowed(p.A),B:allowed(p.B)}))
    setResult(null);setDetail(null)
    // agenciesKey is a stable representation of the current principal's scope.
  },[token,agenciesKey])
  useEffect(()=>{
    setResult(null);setError("");setDetail(null)
    if(!token||!authorized){setLoading(false);return}
    if(!validScope(applied.A)||!validScope(applied.B)){setLoading(false);setError("Vérifiez les dates des deux périmètres.");return}
    if([applied.A,applied.B].some(s=>s.agency!=="all"&&!agencies.includes(s.agency))){setLoading(false);return}
    const abort=new AbortController()
    setLoading(true)
    Promise.all([fetchSharedOverview(token,applied.A,abort.signal),fetchSharedOverview(token,applied.B,abort.signal)]).then(([A,B])=>{
      if(abort.signal.aborted)return
      if(!sameRevision(A,B))throw new Error("Les deux réponses ne partagent pas la même révision / source. Actualisez pour éviter un écart incohérent.")
      setResult({A,B,scopes:applied})
    }).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:"Comparaison indisponible.")}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return()=>abort.abort()
  },[token,authorized,applied,refresh,agenciesKey])
  useEffect(()=>{setSearch("");setPage(0);setDetail(null)},[view])
  const dim=config.dimensions.find(d=>d.id===dimensions[view])??config.dimensions[0]
  const measure=dim?.measures.find(m=>m.id===measures[view])??dim?.measures[0]
  const metricRows=useMemo(()=>config.metrics.map(id=>{const m=METRICS[id];const A=result?m.read(result.A):null,B=result?m.read(result.B):null;return {...m,A,B}}),[view,result])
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
  const change=(side:"A"|"B",value:Scope)=>setDraft(p=>({...p,[side]:value}))
  const submit=(e:FormEvent)=>{e.preventDefault();setPage(0);setApplied({A:{...draft.A},B:{...draft.B}})}
  const openDetail=(m:Detail)=>setDetail(m)
  // Both responses share one revision, hence one cut-off date.
  const cutoff=result?.A.snapshot.asOf??""
  const coverage=result?{A:scopeCoverage(result.scopes.A,cutoff),B:scopeCoverage(result.scopes.B,cutoff)}:null
  const unequal=Boolean(coverage?.A&&coverage.B&&(coverage.A.partial||coverage.B.partial)&&coverage.A.observed!==coverage.B.observed)
  const aligned=result&&coverage?.A?.partial?alignedToCutoff(result.scopes.A,cutoff):null
  const coverageText=(side:"A"|"B")=>{const c=coverage?.[side];return c?"Périmètre "+side+" : "+c.observed+" jour"+(c.observed>1?"s":"")+" observé"+(c.observed>1?"s":"")+" sur "+c.days:""}
  const exportReport=(type:"csv"|"json")=>{
    if(!result)return
    const metadata={scopes:result.scopes,snapshotA:result.A.snapshotId,snapshotB:result.B.snapshotId,source:result.A.snapshot,readOnly:true,view,coverageA:result.A.insights?.coverage,coverageB:result.B.insights?.coverage}
    const values=metricRows.map(({id,label,unit,formula,A,B})=>({id,label,unit,formula,A,B,...delta(A,B,unit)}))
    if(type==="json")download("ai-negoce-"+view+"-comparaison.json",JSON.stringify({...metadata,metrics:values,dimension:dim?.label,measure:measure?.label,rows},null,2),"application/json")
    else {
      const csv:unknown[][]=[["Source",metadata.source.source],["Arrêté",metadata.source.asOf],["Révision",metadata.source.revision??"N/D"],["Périmètre A",scopeText(result.scopes.A)],["Périmètre B",scopeText(result.scopes.B)],["Indicateur","Unité","A","B","Écart","Variation %"],...values.map(m=>[m.label,m.unit,m.A,m.B,m.absolute,m.percent]),[],["Ventilation",dim?.label,measure?.label],["Groupe","A","B","Écart","Variation %"],...rows.map(r=>{const d=delta(r.a,r.b,measure?.unit??"nb");return [r.label,r.a,r.b,d.absolute,d.percent]})]
      download("ai-negoce-"+view+"-comparaison.csv","\uFEFF"+csv.map(r=>r.map(csvCell).join(";")).join("\n"),"text/csv;charset=utf-8")
    }
  }
  return <section className="suite-bi" aria-label="Analyse comparative A/B">
    <nav className="suite-local-tabs" aria-label="Analyses du domaine">{group.views.map(v=><button key={v.id} aria-current={view===v.id?"page":undefined} onClick={()=>onView(v.id)}>{v.label}</button>)}</nav>
    <form className="suite-panel suite-comparison-form" onSubmit={submit}>
      <header><h2>Comparer deux périmètres</h2><div className="suite-actions">
        <button type="button" onClick={()=>setDraft(p=>({A:{...p.B},B:{...p.A}}))}>Inverser A/B</button>
        <button type="button" onClick={()=>setDraft(p=>({...p,B:previousScope(p.A)}))}>Période précédente</button>
        <button type="button" onClick={()=>setDraft({A:{...initial},B:previousScope(initial)})}>Réinitialiser</button>
      </div></header>
      <div className="suite-scopes"><ScopeForm side="A" value={draft.A} agencies={agencies} onChange={v=>change("A",v)}/><ScopeForm side="B" value={draft.B} agencies={agencies} onChange={v=>change("B",v)}/></div>
      <div className="suite-form-foot"><span>{changed?"Modifications non appliquées":result?"Périmètres appliqués":"Les données sont calculées par le serveur autorisé."}</span><button className="suite-primary" type="submit" disabled={!authorized||loading||!validScope(draft.A)||!validScope(draft.B)}>Comparer</button></div>
    </form>
    {!token?<div className="suite-panel suite-empty"><h2>Connectez la session centrale</h2><p>Les résultats de production ne sont jamais remplacés par des chiffres de maquette.</p><button type="button" className="suite-primary" onClick={onConnect}>Connecter le sandbox local</button><a href="/platform/suite-preview/" target="_blank" rel="noreferrer">Découvrir la maquette fictive</a></div>:
     !authorized?<div className="suite-panel suite-empty" role="status">Vérification des droits BI ou accès indisponible.</div>:null}
    {error&&<div role="alert" className="suite-error">{error}</div>}
    {loading&&<div className="suite-panel suite-empty" role="status">Calcul des deux périmètres…</div>}
    {result&&<div className="suite-provenance" data-suite-snapshot-a={result.A.snapshotId} data-suite-snapshot-b={result.B.snapshotId}>
      <span>{result.A.snapshot.isSynthetic?"Données synthétiques du serveur":"Source non synthétique — vérifier la certification"} · {result.A.snapshot.source} · arrêté {result.A.snapshot.asOf} · révision {result.A.snapshot.revision??"N/D"}</span>
      <span>A : {scopeText(result.scopes.A)} — B : {scopeText(result.scopes.B)}</span>
      <span>Coûts A : {result.A.bi.data.marginCoverage} · Coûts B : {result.B.bi.data.marginCoverage}</span>
    </div>}
    {result&&coverage&&unequal&&<div className="suite-panel suite-cutoff" role="status" data-suite-cutoff={cutoff}>
      <div><b>Durées observées différentes</b>
        <p>Les données s’arrêtent au {frDate(cutoff)}. {coverageText("A")}. {coverageText("B")}. Les écarts ci-dessous comparent donc des durées différentes.</p></div>
      {aligned&&<button type="button" className="suite-primary" onClick={()=>{setPage(0);setDraft(aligned);setApplied(aligned)}}>Comparer à durée égale</button>}
    </div>}
    {config.note&&<p className="suite-note">{config.note}</p>}
    <div className="suite-kpis">{metricRows.slice(0,4).map(m=><button type="button" key={m.id} className="suite-kpi" onClick={()=>openDetail({title:m.label,description:m.formula,unit:m.unit,A:m.A,B:m.B})}>
      <span>{m.label}</span><div className="suite-value-a"><b>A</b><strong>{fmt(m.A,m.unit,true)}</strong></div>
      <div className="suite-value-b"><b>B</b>{fmt(m.B,m.unit,true)}</div><Delta a={m.A} b={m.B} unit={m.unit}/></button>)}</div>
    <div className="suite-analysis-toolbar suite-panel">
      {dim&&<><label>Ventiler par<select value={dim.id} onChange={e=>{setDimensions(p=>({...p,[view]:e.target.value}));setMeasures(p=>({...p,[view]:""}));setPage(0);setSearch("")}}>{config.dimensions.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
        {measure&&<label>Indicateur<select value={measure.id} onChange={e=>{setMeasures(p=>({...p,[view]:e.target.value}));setPage(0)}}>{dim.measures.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}</>}
      <div className="suite-actions"><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Réduire les KPI":"Tous les KPI"}</button><button type="button" onClick={()=>exportReport("csv")} disabled={!result}>CSV</button><button type="button" onClick={()=>exportReport("json")} disabled={!result}>JSON</button></div>
    </div>
    {dim&&measure&&<div className="suite-panel suite-chart"><header><h2>{measure.label} · {dim.label}</h2><div className="suite-legend"><span><i className="series-a"/>A</span><span><i className="series-b"/>B</span></div></header>
      {top.length===0?<div className="suite-empty">Aucune ventilation disponible pour ces périmètres.</div>:<div className="suite-bars" role="img" aria-label={"Comparaison des amplitudes "+measure.label+" par "+dim.label}>
        {top.map(row=><div key={row.key} className="suite-bar-group"><b>{row.label}</b>{([["A",row.a],["B",row.b]] as const).map(([side,value])=><div className="suite-bar-row" key={side}><span>{side}</span><div className="suite-bar-track"><div className={"series-"+side.toLowerCase()} style={{width:Math.abs(value??0)/maximum*100+"%"}}/></div><span>{fmt(value,measure.unit,true)}</span></div>)}</div>)}
      </div>}
      <p className="suite-note">Longueur des barres : valeur absolue ; les montants restent signés. {dim.note}</p>
    </div>}
    {dim&&measure&&<section className="suite-panel"><header><h2>Comparatif détaillé</h2><input aria-label="Rechercher dans le comparatif" type="search" placeholder="Rechercher" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></header>
      <div className="suite-table-wrap"><table><thead><tr>{([["label","Groupe"],["a","Valeur A"],["b","Valeur B"],["delta","Écart"]] as const).map(([by,label])=><th key={by}><button type="button" onClick={()=>setSort(p=>({by,desc:p.by===by?!p.desc:by!=="label"}))}>{label} {sort.by===by?(sort.desc?"↓":"↑"):"↕"}</button></th>)}<th>Variation</th></tr></thead>
      <tbody>{filtered.slice(currentPage*10,currentPage*10+10).map(r=>{const d=delta(r.a,r.b,measure.unit);return <tr key={r.key}><td><button className="suite-text-button" onClick={()=>openDetail({title:r.label,description:dim.note??measure.label,unit:measure.unit,A:r.a,B:r.b})}>{r.label}</button></td><td>{fmt(r.a,measure.unit)}</td><td>{fmt(r.b,measure.unit)}</td><td>{formatDelta(d.absolute,measure.unit)}</td><td>{fmt(d.percent,"%")}</td></tr>})}
      {!filtered.length&&<tr><td colSpan={5}>Aucun résultat disponible.</td></tr>}</tbody></table></div>
      <div className="suite-table-footer"><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Précédent</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage>=pages-1} onClick={()=>setPage(currentPage+1)}>Suivant</button></div>
    </section>}
    {expanded&&<section className="suite-panel"><header><h2>Tous les indicateurs</h2></header><div className="suite-table-wrap"><table><thead><tr><th>Indicateur</th><th>A</th><th>B</th><th>Écart</th><th>Variation</th></tr></thead><tbody>{metricRows.map(m=>{const d=delta(m.A,m.B,m.unit);return <tr key={m.id}><td><button className="suite-text-button" onClick={()=>openDetail({title:m.label,description:m.formula,unit:m.unit,A:m.A,B:m.B})}>{m.label}</button></td><td>{fmt(m.A,m.unit)}</td><td>{fmt(m.B,m.unit)}</td><td>{formatDelta(d.absolute,m.unit)}</td><td>{fmt(d.percent,"%")}</td></tr>})}</tbody></table></div></section>}
    <button className="suite-text-button" onClick={onLegacy}>Ouvrir les analyses détaillées existantes (BI 360 / V6)</button>
    {detail&&<div className="modal-overlay" onMouseDown={()=>setDetail(null)}><section className="modal" role="dialog" aria-modal="true" aria-label={detail.title} onMouseDown={e=>e.stopPropagation()}><div className="modal-header"><h2>{detail.title}</h2><button type="button" onClick={()=>setDetail(null)}>Fermer</button></div><p>{detail.description}</p><p>A : {fmt(detail.A,detail.unit)} · B : {fmt(detail.B,detail.unit)}</p><Delta a={detail.A} b={detail.B} unit={detail.unit}/>{result&&<p className="suite-note">Source : {result.A.snapshot.source}, révision {result.A.snapshot.revision??"N/D"}, arrêtée au {result.A.snapshot.asOf}. Aucun write-back ERP.</p>}</section></div>}
  </section>
}
