import {useCallback,useEffect,useState} from "react"
import type {FormEvent} from "react"
import Icon from "./Icon"
import "./P2Centers.css"

const ROOT=(import.meta.env.VITE_AGENTIC_API_BASE||"").replace(/\/$/,"")+"/api/v1"
const titles={sales:"Ventes & activité",finance:"Finance & encaissements",stock:"Stock & achats",forecast:"Data Science",operations:"Activité Agentic AI"}
type Section=keyof typeof titles
type Context={sections:Section[];globalAdmin:boolean;schedulesAvailable:boolean;workerEnabled:boolean;persistence:string;historyLimit:number}
type Metric={label:string;value:string|number|null;unit?:string;note?:string}
type Report={id:string;title:string;scope:"*"|string[];agency:string;from:string;to:string;effectiveTo:string;asOf:string;source:string;snapshotId:string;createdAt:string;synthetic:boolean;sections:{key:Section;title:string;metrics:Metric[]}[];warnings:string[];email?:{status:string;code?:string};emailConfigured?:boolean}
type Schedule={id:string;title:string;agency:string;sections:Section[];cadence:"daily"|"weekly"|"monthly";enabled:boolean;emailEnabled:boolean;lastRunAt?:string;lastStatus?:string;emailConfigured?:boolean}
const cadenceLabels={daily:"Quotidien",weekly:"Hebdomadaire",monthly:"Mensuel"}
const states:Record<string,string>={generated:"Généré",source_incomplete:"Source incomplète",capacity_reached:"Capacité atteinte",agency_unavailable:"Agence indisponible",queued:"En file",sending:"Transmission",accepted:"Accepté par relais (livraison non confirmée)",failed:"Refusé",unknown:"Résultat incertain",unconfigured:"Relais non configuré",cancelled:"Annulé"}
const labelState=(status?:string)=>status?states[status]??status:"Pas encore exécuté"
const dateTime=(s?:string)=>s?new Date(s).toLocaleString("fr-TN",{timeZone:"Africa/Tunis"}):"—"
const metric=(m:Metric)=>m.value===null?"N/D":typeof m.value==="number"?new Intl.NumberFormat("fr-TN",{minimumFractionDigits:m.unit==="TND"?3:0,maximumFractionDigits:m.unit==="TND"?3:2}).format(m.value)+(m.unit?" "+m.unit:""):m.value
async function request(token:string,path:string,method="GET",body?:unknown){
  const r=await fetch(ROOT+path,{method,headers:{Authorization:"Bearer "+token,...(body!==undefined?{"Content-Type":"application/json"}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})})
  if(!r.ok){const json=await r.json().catch(()=>null);throw Error(json?.error?.message||json?.error?.code||"API indisponible ("+r.status+")")}
  return r
}
async function api<T>(token:string,path:string,method="GET",body?:unknown):Promise<T>{
  const r=await request(token,path,method,body)
  return (r.status===204?null:await r.json()) as T
}
function saveBlob(blob:Blob,name:string){
  const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Notice({error,message}:{error:string;message:string}){return <>{error&&<div className="p2-notice p2-error" role="alert">{error}</div>}{message&&<div className="p2-notice" role="status">{message}</div>}</>}
function SectionPicker({allowed,selected,onChange}:{allowed:Section[];selected:Section[];onChange:(s:Section[])=>void}){
  return <fieldset className="p2-sections"><legend>Sections du rapport</legend>{allowed.map(s=><label key={s}><input type="checkbox" checked={selected.includes(s)} onChange={e=>onChange(e.target.checked?[...selected,s]:selected.filter(x=>x!==s))}/>{titles[s]}</label>)}</fieldset>
}
const initialSchedule=(agency:string)=>({title:"Rapport périodique",agency,sections:["sales"] as Section[],cadence:"weekly" as Schedule["cadence"],enabled:false,emailEnabled:false})
export function ReportingCenter({token,agency,from,to,refresh}:{token:string;agency:string;from:string;to:string;refresh:number}){
  const [context,setContext]=useState<Context|null>(null),[reports,setReports]=useState<Report[]>([]),[schedules,setSchedules]=useState<Schedule[]>([])
  const [title,setTitle]=useState("Rapport de pilotage"),[range,setRange]=useState({from,to}),[sections,setSections]=useState<Section[]>(["sales"])
  const [selected,setSelected]=useState(""),[search,setSearch]=useState(""),[tab,setTab]=useState<"reports"|"schedules">("reports")
  const [schedule,setSchedule]=useState(initialSchedule(agency)),[editId,setEditId]=useState("")
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("")
  useEffect(()=>setRange({from,to}),[from,to])
  useEffect(()=>{if(!editId)setSchedule(s=>({...s,agency,emailEnabled:false}))},[agency,editId])
  const reload=useCallback(async()=>{
    const [ctx,r]=await Promise.all([api<Context>(token,"/reporting/context"),api<{reports:Report[]}>(token,"/reporting/reports")])
    setContext(ctx);setReports(r.reports);setSections(s=>s.filter(x=>ctx.sections.includes(x)))
    setSelected(id=>r.reports.some(x=>x.id===id)?id:r.reports[0]?.id??"")
    if(ctx.globalAdmin){const data=await api<{schedules:Schedule[]}>(token,"/reporting/schedules");setSchedules(data.schedules)}else setSchedules([])
  },[token])
  useEffect(()=>{setError("");void reload().catch(e=>setError(e.message))},[reload,refresh])
  async function run(fn:()=>Promise<void>){setBusy(true);setError("");setMessage("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Opération impossible.")}finally{setBusy(false)}}
  const create=(e:FormEvent)=>{e.preventDefault();void run(async()=>{
    const r=await api<Report>(token,"/reporting/reports","POST",{title,agency,sections,...range})
    await reload();setSelected(r.id);setMessage("Rapport enregistré. Les chiffres sont figés dans son snapshot.")
  })}
  const download=(r:Report,format:"pdf"|"xlsx")=>void run(async()=>{
    const response=await request(token,"/reporting/reports/"+r.id+"/"+format)
    saveBlob(await response.blob(),"AI-NEGOCE-"+r.id+"."+format)
  })
  const remove=(r:Report)=>{if(window.confirm("Supprimer définitivement ce rapport ?"))void run(async()=>{await api(token,"/reporting/reports/"+r.id,"DELETE");await reload();setMessage("Rapport supprimé.")})}
  const email=(r:Report)=>{if(window.confirm("Mettre en file le PDF sandbox vers le destinataire configuré de cette agence ?"))void run(async()=>{
    await api(token,"/reporting/reports/"+r.id+"/email","POST",{confirm:true});await reload();setMessage("Envoi mis en file. La livraison n’est pas encore confirmée.")
  })}
  const saveSchedule=(e:FormEvent)=>{e.preventDefault();void run(async()=>{
    await api(token,"/reporting/schedules"+(editId?"/"+editId:""),editId?"PUT":"POST",schedule)
    setEditId("");setSchedule(initialSchedule(agency));await reload();setMessage("Planning enregistré.")
  })}
  const edit=(s:Schedule)=>{setEditId(s.id);setSchedule({title:s.title,agency:s.agency,sections:s.sections,cadence:s.cadence,enabled:s.enabled,emailEnabled:s.emailEnabled})}
  const report=reports.find(r=>r.id===selected)
  const filtered=reports.filter(r=>(agency==="all"||r.scope!=="*"&&r.scope.length===1&&r.scope[0]===agency)&&[r.title,r.from,r.to,r.agency].join(" ").toLowerCase().includes(search.toLowerCase()))
  return <div className="p2-center">
    <Notice error={error} message={message}/>
    {!context?<section className="p2-panel"><p>{error?"Impossible de charger les droits.":"Chargement des rapports…"}</p></section>:<>
      <div className="p2-toolbar"><button className={tab==="reports"?"active":""} onClick={()=>setTab("reports")}><Icon name="chart" size={18}/> Rapports & historique</button>{context.globalAdmin&&<button className={tab==="schedules"?"active":""} onClick={()=>setTab("schedules")}><Icon name="history" size={18}/> Planification</button>}<span className="p2-muted">{context.persistence==="postgres"?"Historique persistant":"Mémoire temporaire"} · {reports.length} rapport(s) accessible(s)</span></div>
      {tab==="reports"?<>
        <section className="p2-panel"><div className="p2-head"><div><h2>Nouveau rapport</h2><p>Choisissez les indicateurs, la période et le périmètre. Le rendu est calculé côté serveur.</p></div><span className="p2-tag">{agency==="all"?"Périmètre autorisé":agency}</span></div>
          <form onSubmit={create}>
            <div className="p2-form"><label>Nom du rapport<input required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Du<input required type="date" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></label><label>Au<input required type="date" min={range.from} value={range.to} onChange={e=>setRange({...range,to:e.target.value})}/></label></div>
            <SectionPicker allowed={context.sections} selected={sections} onChange={setSections}/>
            <button className="p2-primary" disabled={busy||!sections.length} type="submit"><Icon name="plus" size={16}/> Générer le rapport</button>
          </form>
        </section>
        <div className="p2-report-layout"><section className="p2-panel"><div className="p2-head"><h2>Historique</h2><span className="p2-tag">{filtered.length}</span></div><input aria-label="Rechercher un rapport" placeholder="Rechercher un rapport" value={search} onChange={e=>setSearch(e.target.value)}/>
          {filtered.length===0?<p className="p2-muted">Aucun rapport sur ce périmètre.</p>:<div className="p2-history">{filtered.map(r=><button key={r.id} className={r.id===selected?"selected":""} onClick={()=>setSelected(r.id)}><strong>{r.title}</strong><small>{r.from} → {r.to}</small><small>{r.scope==="*"?"Toutes agences":r.scope.join(", ")} · {dateTime(r.createdAt)}</small></button>)}</div>}
        </section>
        <section className="p2-panel p2-preview">
          {!report||!filtered.some(r=>r.id===report.id)?<p className="p2-muted">Sélectionnez un rapport pour afficher son contenu et ses exports.</p>:<>
            <div className="p2-head"><div><h2>{report.title}</h2><p>{report.synthetic?"Sandbox · ":""}Lecture seule · Généré le {dateTime(report.createdAt)}</p></div><span className="p2-tag">Snapshot figé</span></div>
            <div className="p2-export"><button disabled={busy} onClick={()=>download(report,"pdf")}><Icon name="download" size={15}/> PDF</button><button disabled={busy} onClick={()=>download(report,"xlsx")}><Icon name="download" size={15}/> Excel</button>
              {context.globalAdmin&&report.emailConfigured&&context.workerEnabled&&!report.email&&<button disabled={busy} onClick={()=>email(report)}>Envoyer PDF (sandbox)</button>}<button className="p2-danger" disabled={busy} onClick={()=>remove(report)}>Supprimer</button></div>
            {report.email&&<p className="p2-notice">Email : {report.email.code==="PSEUDONYMIZED_SOURCE_DENIED"?"Envoi bloqué — extraits clients pseudonymisés":labelState(report.email.status)}</p>}
            <dl className="p2-meta"><dt>Périmètre</dt><dd>{report.scope==="*"?"Toutes les agences":report.scope.join(", ")}</dd><dt>Période</dt><dd>{report.from} → {report.to}</dd><dt>Fin effective / arrêté</dt><dd>{report.effectiveTo} / {report.asOf}</dd><dt>Source</dt><dd>{report.source}</dd><dt>Snapshot</dt><dd><code>{report.snapshotId}</code></dd></dl>
            {report.sections.map(s=><div className="p2-report-section" key={s.key}><h3>{s.title}</h3><table><tbody>{s.metrics.map((m,i)=><tr key={i}><td>{m.label}{m.note&&<small>{m.note}</small>}</td><td className="p2-value">{metric(m)}</td></tr>)}</tbody></table></div>)}
            <details open><summary>Qualité & limites</summary><ul>{report.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>
          </>}
        </section></div>
      </>:<>
        <section className="p2-panel"><div className="p2-head"><div><h2>{editId?"Modifier le planning":"Nouveau planning"}</h2><p>À partir de 08:00 (Tunis) : dernière journée, semaine ou mois complet. Les périodes sans source suffisante ne sont pas générées.</p></div><span className="p2-tag">{context.workerEnabled?"Worker activé (configuration)":"Worker non activé"}</span></div>
          {!context.schedulesAvailable?<p className="p2-notice">Planification automatique disponible uniquement dans le sandbox autorisé.</p>:<form onSubmit={saveSchedule}>
            <div className="p2-form"><label>Nom<input required maxLength={100} value={schedule.title} onChange={e=>setSchedule({...schedule,title:e.target.value})}/></label><label>Fréquence<select value={schedule.cadence} onChange={e=>setSchedule({...schedule,cadence:e.target.value as Schedule["cadence"]})}>{Object.entries(cadenceLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Agence (filtre central)<input readOnly value={schedule.agency==="all"?"Toutes les agences":schedule.agency}/></label></div>
            <SectionPicker allowed={context.sections} selected={schedule.sections} onChange={s=>setSchedule({...schedule,sections:s})}/>
            <div className="p2-checks"><label><input type="checkbox" checked={schedule.enabled} onChange={e=>setSchedule({...schedule,enabled:e.target.checked})}/> Activer la génération automatique</label><label><input type="checkbox" disabled={schedule.agency==="all"} checked={schedule.emailEnabled} onChange={e=>setSchedule({...schedule,emailEnabled:e.target.checked})}/> Envoyer le PDF au relais email sandbox configuré (mono-agence)</label></div>
            <button className="p2-primary" type="submit" disabled={busy||!schedule.sections.length}>Enregistrer</button>{editId&&<button type="button" onClick={()=>{setEditId("");setSchedule(initialSchedule(agency))}}>Annuler</button>}
          </form>}
        </section>
        <section className="p2-panel"><h2>Plannings enregistrés</h2>{!schedules.length?<p className="p2-muted">Aucune planification.</p>:<div className="p2-scroll"><table><thead><tr><th>Rapport</th><th>Agence / fréquence</th><th>Statut</th><th>Dernière tentative</th><th>Actions</th></tr></thead><tbody>{schedules.map(s=><tr key={s.id}><td><b>{s.title}</b><small>{s.sections.map(x=>titles[x]).join(", ")}</small></td><td>{s.agency==="all"?"Toutes":s.agency}<small>{cadenceLabels[s.cadence]}</small></td><td>{s.enabled?"Activé":"En pause"}<small>{s.emailEnabled?"Email prévu":"Email désactivé"}</small></td><td>{labelState(s.lastStatus)}<small>{dateTime(s.lastRunAt)}</small></td><td className="p2-actions"><button disabled={busy} onClick={()=>edit(s)}>Modifier</button>{s.enabled&&<button disabled={busy} onClick={()=>void run(async()=>{await api(token,"/reporting/schedules/"+s.id+"/pause","POST",{});await reload()})}>Pause</button>}<button disabled={busy} className="p2-danger" onClick={()=>{if(window.confirm("Supprimer le planning ? Les rapports existants seront conservés."))void run(async()=>{await api(token,"/reporting/schedules/"+s.id,"DELETE");await reload()})}}>Supprimer</button></td></tr>)}</tbody></table></div>}</section>
      </>}
    </>}
  </div>
}

type LlmPolicy={userDailyLimit:number|null;organizationDailyLimit:number|null;disabledAgents:string[]}
type Admin={llmPolicy?:LlmPolicy;users:{id:string;displayName:string;role:string;agencies:string[];lastSeenAt:string}[];events:{actorId:string;action:string;resourceType:string;resourceId:string;createdAt:string}[];roles:{role:string;permissions:string[]}[];performance:{missions:number;reviewed:number;pending:number;approved:number;rejected:number;signals:number;openSignals:number;manualHandoffs:number;avgExecutionSeconds:number|null;avgReviewSeconds:number|null;llmResponses:number;tokenMeasuredResponses:number;measuredTokens:number|null;agents:{agent:string;missions:number;reviewed:number}[]};alertPolicy:Record<string,boolean|number>;reports:number;schedules:number;quotaToday:number;persistence:string;storageHealthy:boolean;llmConfigured:boolean;synthetic:boolean;reportingWorkerConfigured:boolean;userLimit:number;auditLimit:number}
type Source={source:string;asOf:string;lastUpdated:string;revision:number|null;snapshotId:string;salesRows:number;stockRows:number;receivableRows:number}
const agents:Record<string,string>={revenue_growth:"Revenue Growth",financial_strategy:"Financial Strategy",supply_chain_intelligence:"Supply Chain",business_strategy:"Business Strategy",director:"AI Director"}
const rights:Record<string,string>={admin:"Administrateur",manager:"Manager",accountant:"Comptable",commercial:"Commercial"}
export function AdministrationCenter({token,refresh,canConfigure,onActions}:{token:string;refresh:number;canConfigure:boolean;onActions:()=>void}){
  const [admin,setAdmin]=useState<Admin|null>(null),[source,setSource]=useState<Source|null>(null),[sourceError,setSourceError]=useState("")
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("")
  const [tab,setTab]=useState<"overview"|"users"|"audit"|"backup">("overview"),[search,setSearch]=useState("")
  const [llmPolicy,setLlmPolicy]=useState<LlmPolicy>({userDailyLimit:null,organizationDailyLimit:null,disabledAgents:[]})
  const [backup,setBackup]=useState<unknown>(null),[preview,setPreview]=useState<{schedules:number;warning:string}|null>(null),[confirmed,setConfirmed]=useState(false)
  const reload=useCallback(async()=>{
    if(!canConfigure)return
    const a=await api<Admin>(token,"/administration");setAdmin(a);setLlmPolicy(a.llmPolicy??{userDailyLimit:null,organizationDailyLimit:null,disabledAgents:[]})
    try{setSource(await api<Source>(token,"/administration/source"));setSourceError("")}catch(e){setSource(null);setSourceError(e instanceof Error?e.message:"Source indisponible")}
  },[token,canConfigure])
  useEffect(()=>{setError("");if(canConfigure)void reload().catch(e=>setError(e.message));else{setAdmin(null);setSource(null)}},[reload,refresh,canConfigure])
  async function run(fn:()=>Promise<void>){setBusy(true);setError("");setMessage("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Opération impossible.")}finally{setBusy(false)}}
  const saveLlmPolicy=(e:FormEvent)=>{e.preventDefault();void run(async()=>{
    await api(token,"/administration/llm-policy","PUT",llmPolicy);await reload();setMessage("Politique LLM enregistrée et appliquée aux prochains appels.")
  })}
  const exportConfig=()=>void run(async()=>{const config=await api<unknown>(token,"/administration/configuration");saveBlob(new Blob([JSON.stringify(config,null,2)],{type:"application/json"}),"AI-NEGOCE-configuration-v1.json");await reload();setMessage("Configuration exportée (sans secrets ni données ERP).")})
  const importConfig=(file?:File)=>{setBackup(null);setPreview(null);setConfirmed(false);if(!file)return;void run(async()=>{
    if(file.size>100000)throw Error("Fichier trop volumineux (100 Ko maximum).")
    const content:unknown=JSON.parse(await file.text())
    const p=await api<{schedules:number;warning:string}>(token,"/administration/configuration/preview","POST",content)
    setBackup(content);setPreview(p)
  })}
  const restore=()=>void run(async()=>{if(!confirmed||!preview||!backup)return;await api(token,"/administration/configuration/restore","POST",{confirm:true,configuration:backup});setBackup(null);setPreview(null);setConfirmed(false);await reload();setMessage("Configuration restaurée. Plannings et envois externes désactivés.")})
  if(!canConfigure)return <section className="p2-panel"><h2>Accès réservé</h2><p>Cette administration nécessite un compte administrateur disposant du périmètre toutes agences.</p></section>
  const p=admin?.performance
  return <div className="p2-center"><Notice error={error} message={message}/>{!admin||!p?<section className="p2-panel">{error?"Chargement impossible.":"Chargement de l’administration…"}</section>:<>
    <div className="p2-toolbar">{([["overview","Supervision"],["users","Utilisateurs & droits"],["audit","Audit"],["backup","Sauvegarde configuration"]] as const).map(([key,label])=><button key={key} className={tab===key?"active":""} onClick={()=>{setTab(key);setSearch("")}}>{label}</button>)}</div>
    {tab==="overview"?<>
      <div className="p2-kpis">{[["Missions enregistrées",p.missions],["Approbations en attente",p.pending],["Alertes ouvertes",p.openSignals],["Appels IA réservés aujourd’hui",admin.quotaToday]].map(([label,value])=><div key={label} className="p2-panel"><span>{label}</span><strong>{value}</strong></div>)}</div>
      <div className="p2-two"><section className="p2-panel"><h2>État des services</h2><dl className="p2-meta"><dt>Persistance</dt><dd>{admin.persistence==="postgres"?"PostgreSQL":"Mémoire temporaire"}</dd><dt>Stockage</dt><dd>{admin.storageHealthy?"Accessible":"Indisponible"}</dd><dt>LLM</dt><dd>{admin.llmConfigured?"Fournisseur configuré (pas un test de disponibilité)":"Non configuré"}</dd><dt>Planification</dt><dd>{admin.reportingWorkerConfigured?"Option worker activée (processus non vérifié)":"Désactivée"}</dd><dt>Mode analyse</dt><dd>Lecture seule, validation humaine</dd><dt>Rapports / plannings</dt><dd>{admin.reports} / {admin.schedules}</dd></dl></section>
      <section className="p2-panel"><h2>Dernier snapshot analytique</h2>{source?<dl className="p2-meta"><dt>Source</dt><dd>{source.source}</dd><dt>Arrêté</dt><dd>{source.asOf}</dd><dt>Dernière actualisation</dt><dd>{source.lastUpdated}</dd><dt>Révision</dt><dd>{source.revision??"Fixture locale"}</dd><dt>Snapshot</dt><dd><code>{source.snapshotId}</code></dd><dt>Lignes ventes / stock / créances</dt><dd>{source.salesRows} / {source.stockRows} / {source.receivableRows}</dd></dl>:<p className="p2-notice p2-error">{sourceError||"Source indisponible"}</p>}</section></div>
      <div className="p2-two"><section className="p2-panel"><h2>Performance opérationnelle</h2><p className="p2-muted">Activité enregistrée, états actuels. Durées calculées sur les dossiers terminés uniquement.</p><dl className="p2-meta"><dt>Missions revues</dt><dd>{p.reviewed}</dd><dt>Approbations acceptées / rejetées</dt><dd>{p.approved} / {p.rejected}</dd><dt>Dossiers manuels</dt><dd>{p.manualHandoffs}</dd><dt>Durée moyenne d’exécution</dt><dd>{p.avgExecutionSeconds===null?"N/D":p.avgExecutionSeconds+" s"}</dd><dt>Durée moyenne de revue</dt><dd>{p.avgReviewSeconds===null?"N/D":p.avgReviewSeconds+" s"}</dd></dl><table><thead><tr><th>Agent</th><th>Missions</th><th>Revues</th></tr></thead><tbody>{p.agents.map(a=><tr key={a.agent}><td>{agents[a.agent]??a.agent}</td><td>{a.missions}</td><td>{a.reviewed}</td></tr>)}</tbody></table></section>
      <section className="p2-panel"><h2>Consommation IA & politique d’alertes</h2><dl className="p2-meta"><dt>Réponses LLM conservées</dt><dd>{p.llmResponses}</dd><dt>Réponses avec mesure</dt><dd>{p.tokenMeasuredResponses}</dd><dt>Tokens mesurés</dt><dd>{p.measuredTokens??"N/D"}</dd><dt>Coût réel</dt><dd>Non disponible sans facturation fournisseur</dd><dt>Baisse CA</dt><dd>{admin.alertPolicy.revenueDeclinePercent} %</dd><dt>Encours échu</dt><dd>{admin.alertPolicy.overdueTnd} TND</dd><dt>Inactivité client</dt><dd>{admin.alertPolicy.inactiveDays} jours</dd><dt>Faible marge</dt><dd>{admin.alertPolicy.lowMarginPercent} %</dd></dl><button onClick={onActions}>Configurer les seuils dans le Centre d’actions</button></section></div>
      <section className="p2-panel"><h2>Politique d’utilisation des agents IA</h2><p>Limitez les appels au modèle externe. Les analyses déterministes et la validation humaine restent disponibles. Un quota vide conserve le plafond du serveur; aucun plafond serveur ne peut être dépassé.</p>
        <form onSubmit={saveLlmPolicy}><div className="p2-form"><label>Appels par utilisateur / jour (max 100)<input type="number" min={1} max={100} placeholder="Plafond serveur" value={llmPolicy.userDailyLimit??""} onChange={e=>setLlmPolicy({...llmPolicy,userDailyLimit:e.target.value?Number(e.target.value):null})}/></label><label>Appels organisation / jour (max 10 000)<input type="number" min={1} max={10000} placeholder="Plafond serveur" value={llmPolicy.organizationDailyLimit??""} onChange={e=>setLlmPolicy({...llmPolicy,organizationDailyLimit:e.target.value?Number(e.target.value):null})}/></label></div>
        <fieldset className="p2-sections"><legend>Conversations LLM autorisées (si fournisseur configuré)</legend>{Object.entries(agents).map(([key,label])=><label key={key}><input type="checkbox" checked={!llmPolicy.disabledAgents.includes(key)} onChange={e=>setLlmPolicy({...llmPolicy,disabledAgents:e.target.checked?llmPolicy.disabledAgents.filter(a=>a!==key):[...llmPolicy.disabledAgents,key]})}/>{label}</label>)}</fieldset>
        <button className="p2-primary" type="submit" disabled={busy}>Enregistrer la politique IA</button></form>
      </section>
    </>:tab==="users"?<><section className="p2-panel"><h2>Utilisateurs connus</h2><p className="p2-muted">200 dernières identités observées. Les rôles et agences proviennent des jetons vérifiés. La création, révocation et modification des comptes se font dans le fournisseur d’identité, pas dans ce registre.</p><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Rechercher un utilisateur" aria-label="Rechercher un utilisateur"/><div className="p2-scroll"><table><thead><tr><th>Utilisateur</th><th>Rôle</th><th>Agences</th><th>Dernière session</th></tr></thead><tbody>{admin.users.filter(u=>[u.displayName,u.id,u.role,...u.agencies].join(" ").toLowerCase().includes(search.toLowerCase())).map(u=><tr key={u.id}><td><b>{u.displayName}</b><small>{u.id}</small></td><td>{rights[u.role]??u.role}</td><td>{u.agencies.join(", ")}</td><td>{dateTime(u.lastSeenAt)}</td></tr>)}</tbody></table></div></section>
      <section className="p2-panel"><h2>Permissions serveur par rôle</h2><div className="p2-scroll"><table><thead><tr><th>Permission</th>{admin.roles.map(r=><th key={r.role}>{rights[r.role]??r.role}</th>)}</tr></thead><tbody>{[...new Set(admin.roles.flatMap(r=>r.permissions))].map(permission=><tr key={permission}><td>{permission}</td>{admin.roles.map(r=><td key={r.role}>{r.permissions.includes(permission)?"Autorisé":"—"}</td>)}</tr>)}</tbody></table></div></section></>:tab==="audit"?<section className="p2-panel"><h2>Journal d’audit serveur</h2><p className="p2-muted">200 événements récents de cette organisation, sans contenu sensible des métadonnées.</p><input value={search} onChange={e=>setSearch(e.target.value)} aria-label="Rechercher un événement" placeholder="Rechercher une action ou un acteur"/><div className="p2-scroll"><table><thead><tr><th>Date</th><th>Action</th><th>Acteur</th><th>Ressource</th></tr></thead><tbody>{admin.events.filter(e=>[e.action,e.actorId,e.resourceId,e.resourceType].join(" ").toLowerCase().includes(search.toLowerCase())).map((e,i)=><tr key={i}><td>{dateTime(e.createdAt)}</td><td>{e.action}</td><td>{e.actorId}</td><td>{e.resourceType}<small>{e.resourceId}</small></td></tr>)}</tbody></table></div>{!admin.events.length&&<p>Aucun événement enregistré.</p>}</section>:<section className="p2-panel"><h2>Sauvegarde et restauration de configuration</h2><p>Export JSON des seuils d’alerte, de la politique LLM et des plannings. Ne contient ni utilisateurs, ni secrets, ni données ERP. Ce n’est pas une sauvegarde de base PostgreSQL.</p><button disabled={busy} onClick={exportConfig}><Icon name="download" size={16}/> Exporter la configuration</button><hr/><h3>Restaurer une configuration</h3><label className="p2-file">Fichier JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>importConfig(e.target.files?.[0])}/></label>{preview&&<div className="p2-notice"><b>{preview.schedules} planning(s) valides</b><p>{preview.warning}</p><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Je confirme le remplacement de la configuration.</label><button className="p2-primary" disabled={busy||!confirmed} onClick={restore}>Restaurer</button></div>}</section>}
  </>}</div>
}
