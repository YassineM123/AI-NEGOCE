import { useCallback, useEffect, useState, type FormEvent } from "react"
import AgenticV2Panel from "./AgenticV2Panel"
import { WorkspaceError, budgetLine, chatFallbackNotice, chatModelLabel, readChatFallback, readWorkspaceFailure, type ChatFallback, type LlmBudget, type WorkspaceFailure } from "./llmErrors"
import { formatDate, formatTnd } from "./suite/format"
import { KNOWN_AGENCIES, amountBasisLabel, modelStatusLabel, workflowStatusLabel } from "./suite/labels"

const ROOT=(import.meta.env.VITE_AGENTIC_API_BASE || "").replace(/\/$/, "")+"/api/v1/agentic/workspace"
export const AGENT_DOMAIN={
  revenue:"revenue_growth",finance:"financial_strategy",
  supply:"supply_chain_intelligence",strategy:"business_strategy",
  director:"director",
} as const
export type AgentDomain=typeof AGENT_DOMAIN[keyof typeof AGENT_DOMAIN]
const AGENTS: {key:AgentDomain;label:string}[]=[
  {key:"revenue_growth",label:"Revenue Growth"},
  {key:"financial_strategy",label:"Financial Strategy"},
  {key:"supply_chain_intelligence",label:"Supply Chain"},
  {key:"business_strategy",label:"Business Strategy"},
  {key:"director",label:"AI Director"},
]
type Mission={
  id:string;agency:string;agent:AgentDomain;title:string;objective:string;
  from?:string;to?:string;
  dataScienceOrigin?:{version:string;snapshotId:string;source:string;asOf:string;selection:{kind:string;agency:string;keys:string[]};fact:{title:string;explanation:string;actionType:string;evidence:string[]}};
  createdBy:string;status:"draft"|"in_progress"|"awaiting_approval"|"reviewed"|"cancelled";
  dueAt:string|null;version:number;createdAt:string;updatedAt:string;
  steps?:Array<{key:string;label:string;status:"completed"|"active"|"pending"|"blocked"}>;
  execution?:{status:"running"|"partial"|"completed"|"cancelled";attempts:number;updatedAt:string;
    steps:Array<{id:string;agent:string;tool:string;status:string;findings:number;
      /** Proposal lines kept with the run; the amount at stake is shown only when the server sends it. */
      facts?:ProposalLine[];
      warnings:string[];errorCode:string|null}>};
  lastRun:null|{asOf:string;source:string;summary:string;findings:number;evidence:string[];
    trace?:{version:string;durationMs:number;toolsInvoked:number;modelCalls:number;
      steps:Array<{id:string;agent:string;tool:string;status:string;findings:number;explanation:string}>};
    prediction?:{status:string;modelVersion:string;month:string|null;revenueTnd:number|null;wape:number|null}}
}
type ProposalLine={title:string;explanation:string;actionType:string;evidence:string[];
  amountAtStakeTnd?:number|null;amountAtStakeBasis?:string}
/** "du 01/07/2026 au 30/09/2026": the period a dossier was created on, whatever the header shows (audit AG-06). */
export const ownPeriod=(from?:string,to?:string)=>from&&to?"du "+formatDate(from)+" au "+formatDate(to):from?"à partir du "+formatDate(from):to?"jusqu'au "+formatDate(to):"toutes dates"
/** Amount at stake of a proposal line (audit AG-09): the amount, or "non mesuré" with what the server says about it. */
export function StakeAmount({amount,basis}:{amount?:number|null;basis?:string}){
  return <span className="aw-stake" data-amount-at-stake={amount??"none"}>Montant en jeu : {typeof amount==="number"
    ?<><strong>{formatTnd(amount)}</strong>{basis?" · "+amountBasisLabel(basis):""}</>
    :<>non mesuré{basis?" · "+amountBasisLabel(basis):amount===undefined?" · le serveur ne transmet pas ce montant":""}</>}</span>
}
type MissionPreview={planVersion:string;status:string;source:string;asOf:string;plannedTools:number;
  toolCallsBudget:number;estimatedLlmCalls:number;estimatedLlmTokens:number;erpWriteBudget:number;
  tools:Array<{id:string;agent:AgentDomain;tool:string;goal:string;status:string;
    availableRecords:number;required:string[];caveats:string[]}>}
type Approval={
  id:string;missionId:string;agency:string;agent:AgentDomain;requestedBy:string;
  status:"pending"|"approved"|"rejected";version:number;actionType:string;
  summary:string;evidence:string[];createdAt:string;reviewedBy:string|null;comment:string|null;
  expiresAt?:string;proposalHash?:string;from?:string;to?:string
}
export type Notification={
  id:string;agency:string;kind:string;title:string;message:string;missionId:string|null;
  createdAt:string;readBy:string[];recipientId:string|null;audience:"user"|"reviewer"
}
type ChatMessage={id:string;role:"assistant"|"user";content:string;createdAt:string;model:string|null;sources:string[];
  usage?:{promptTokens:number|null;completionTokens:number|null;totalTokens:number|null;estimatedContextTokens:number;maxOutputTokens:number}}
type AgentBrief={source:string;asOf:string;findings:number;modelCalls:0;estimatedTokens:0;
  top:Array<{title:string;reason:string;actionType:string;evidence:string[]}>;remainingFindings:number;
  decisionSupport?:{
    portfolio?:{customers:number;top5SharePercent:number|null;dormant90Observed:number};
    aging?:{status?:"observed"|"not_available";buckets:Array<{key:string;label:string;amountTnd:number;documents:number}>;outstandingTnd:number};
    transferCandidates?:{status?:"observed"|"not_available";candidates:Array<{sku:string;fromAgency:string;toAgency:string;proposedUnits:number}>};
    strategicScenarios?:{scenarios:Array<{id:string;revenueTnd:number|null;variationPercent:number}>};
  }|null}
async function api<T>(token:string,path:string,options?:{method?:string;body?:unknown;signal?:AbortSignal}):Promise<T>{
  const response=await fetch(ROOT+path,{
    method:options?.method??"GET",
    headers:{Authorization:"Bearer "+token,...(options?.body?{"Content-Type":"application/json"}:{})},
    body:options?.body?JSON.stringify(options.body):undefined,
    signal:options?.signal,
  })
  const result=await response.json().catch(()=>({})) as unknown
  // The body of a refusal names its cause (LLM provider, quota, agency…): it is worded once, in llmErrors.
  if(!response.ok)throw new WorkspaceError(readWorkspaceFailure(response.status,result))
  return result as T
}
const when=(iso:string)=>new Date(iso).toLocaleString("fr-FR",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"})
const label=(key:AgentDomain)=>AGENTS.find(x=>x.key===key)?.label??key
const status=(s:Mission["status"])=>({
  draft:"Brouillon",in_progress:"En cours",awaiting_approval:"À approuver",
  reviewed:"Analysée / revue",cancelled:"Annulée",
})[s]
function Empty({children}:{children:string}){return <p className="aw-empty">{children}</p>}
function Notice({children}:{children:string}){return <p className="aw-notice" role="status">{children}</p>}

export function AdvancedMissions({token,agency,from,to,agencies,agents}:{token:string;agency:string;from:string;to:string;
  /** Agencies and agents the signed-in profile may use; the server still checks both. */
  agencies?:readonly string[];agents?:readonly AgentDomain[]}){
  const [missions,setMissions]=useState<Mission[]>([])
  const [previews,setPreviews]=useState<Record<string,MissionPreview>>({})
  const [error,setError]=useState("")
  const [busy,setBusy]=useState(false)
  const [title,setTitle]=useState("")
  const [objective,setObjective]=useState("")
  const offeredAgents=AGENTS.filter(x=>!agents||agents.includes(x.key))
  const [agent,setAgent]=useState<AgentDomain>(offeredAgents[0]?.key??"revenue_growth")
  const [targetAgency,setTargetAgency]=useState(agency==="all"?(agencies??KNOWN_AGENCIES)[0]??"":agency)
  const [dueAt,setDueAt]=useState("")
  const load=useCallback(async()=>{
    try{ const x=await api<{missions:Mission[]}>(token,"/missions");setMissions(x.missions);setError("")}
    catch(e){setError(e instanceof Error?e.message:"Missions indisponibles")}
  },[token])
  useEffect(()=>{void load()},[load])
  useEffect(()=>{if(agency!=="all")setTargetAgency(agency)},[agency])
  const create=async(event:FormEvent)=>{
    event.preventDefault()
    setBusy(true);setError("")
    try{
      await api(token,"/missions",{method:"POST",body:{
        agent,title,objective,agency:targetAgency,from,to,...(dueAt?{dueAt:new Date(dueAt).toISOString()}:{})
      }})
      setTitle("");setObjective("");setDueAt("");await load()
    }catch(e){setError(e instanceof Error?e.message:"Création impossible")}
    finally{setBusy(false)}
  }
  const cancel=async(m:Mission)=>{
    const reason=window.prompt("Motif obligatoire d'annulation (minimum 5 caractères)")
    if(!reason||reason.trim().length<5)return
    setBusy(true);setError("")
    try{
      await api(token,"/missions/"+m.id+"/cancel",{
        method:"POST",body:{expectedVersion:m.version,reason:reason.trim()},
      })
      await load()
    }catch(e){setError(e instanceof Error?e.message:"Annulation impossible")}
    finally{setBusy(false)}
  }
  const preview=async(m:Mission)=>{
    setBusy(true);setError("")
    try{
      const response=await api<{missionId:string;plan:MissionPreview}>(token,
        "/missions/"+m.id+"/plan")
      setPreviews(old=>({...old,[m.id]:response.plan}))
    }catch(e){setError(e instanceof Error?e.message:"Plan indisponible")}
    finally{setBusy(false)}
  }
  const run=async(m:Mission)=>{
    setBusy(true);setError("")
    try{
      const r=await api<{mission:Mission}>(token,"/missions/"+m.id+"/run",{
        method:"POST",body:{expectedVersion:m.version}
      })
      setMissions(old=>old.map(x=>x.id===m.id?r.mission:x))
      await load()
    }catch(e){setError(e instanceof Error?e.message:"Analyse indisponible")}
    finally{setBusy(false)}
  }
  // A dossier is listed whatever the displayed period: it carries its own (audit AG-06).
  const filteredMissions=missions.filter(m=>agency==="all"||m.agency===agency)
  return <div className="aw-grid">
    <section className="aw-panel">
      <header className="aw-heading"><div><h3>Centre des missions</h3><p>Enregistrement côté serveur · source et preuves conservées · aucune écriture ERP</p></div>
        <button className="aw-secondary" onClick={()=>{void load()}}>Actualiser</button></header>
      {error&&<Notice>{error}</Notice>}
      <p className="aw-sub">Tous les dossiers de l'agence sélectionnée sont listés, quelle que soit la période affichée ; chacun indique sa propre période. Une nouvelle mission est créée sur la période affichée ({ownPeriod(from,to)}).</p>
      {!filteredMissions.length?<Empty>Aucune mission pour l'agence sélectionnée.</Empty>:
        <div className="aw-list">{filteredMissions.map(m=>
          <article key={m.id} className="aw-mission">
            <div className="aw-inline"><div><strong>{m.title}</strong><small>{label(m.agent)} · {m.agency} · créée le {when(m.createdAt)}</small>
              <span className="aw-period" data-mission-period={(m.from??"")+"/"+(m.to??"")}>Période du dossier : {ownPeriod(m.from,m.to)}{m.from===from&&m.to===to?"":" · autre que la période affichée"}</span></div>
              <span className={"aw-status aw-status-"+m.status}>{status(m.status)}</span>
            </div>
            {m.dataScienceOrigin&&<p className="muted"><strong>Data Science · recommandation vérifiée</strong> · {m.dataScienceOrigin.selection.agency} · {m.dataScienceOrigin.asOf} · snapshot {m.dataScienceOrigin.snapshotId}</p>}
            <p>{m.objective}</p>
            {m.lastRun&&<div className="aw-result"><strong>{m.lastRun.summary}</strong>
              <span>Source : {m.lastRun.source} · arrêté au {m.lastRun.asOf}</span>
              {m.lastRun.evidence.length>0&&<small>Preuves : {m.lastRun.evidence.slice(0,7).join(", ")}</small>}
              {m.lastRun.prediction&&<small>Prévision : {modelStatusLabel(m.lastRun.prediction.status)} · modèle {m.lastRun.prediction.modelVersion} · sans action autonome</small>}
              {m.lastRun.trace&&<details className="aw-trace"><summary>Journal des outils : {m.lastRun.trace.toolsInvoked} analyse(s), {m.lastRun.trace.modelCalls} appel LLM, {m.lastRun.trace.durationMs} ms</summary>
                {m.lastRun.trace.steps.map(s=><div key={s.id} className="aw-trace-line">
                  <b>{s.tool} · {s.status}</b><small>{s.agent} · {s.findings} résultat(s) · {s.explanation}</small>
                </div>)}
              </details>}</div>}
            {m.execution&&<details className="aw-brief" open={m.execution.status==="partial"}>
              <summary>Exécution persistante · {m.execution.status} · tentative {m.execution.attempts}</summary>
              {m.execution.steps.map(s=><div className="aw-brief-item" key={s.id}>
                <b>{s.tool} · {s.status}</b><p>{s.findings} constat(s)</p>
                {s.errorCode&&<small>Erreur : {s.errorCode} · reprise manuelle possible</small>}
              </div>)}
            </details>}
            {m.steps&&<ol className="aw-steps" aria-label={"Étapes de "+m.title}>
              {m.steps.map(s=><li className={"aw-step aw-step-"+s.status} key={s.key}>
                <span>{s.label}</span><b>{s.status==="completed"?"Terminée":s.status==="active"?"En cours":s.status==="blocked"?"Bloquée":"À faire"}</b>
              </li>)}</ol>}
            {previews[m.id]&&<section className="aw-brief" aria-label={"Plan de mission "+m.title}>
              <strong>Plan avant exécution · {previews[m.id].status} · {previews[m.id].plannedTools} outil(s)</strong>
              <small>Source : {previews[m.id].source} · arrêté : {previews[m.id].asOf} · filtre : {m.from??"début"} → {m.to??"fin"}</small>
              <p className="aw-sub">Budget : {previews[m.id].toolCallsBudget} outils max,
                {previews[m.id].estimatedLlmCalls} appel LLM et {previews[m.id].erpWriteBudget} écriture ERP.</p>
              {previews[m.id].tools.map(t=><div className="aw-brief-item" key={t.id}>
                <b>{label(t.agent)} · {t.status==="ready"?"Données présentes":"Données manquantes"}</b>
                <p>{t.goal}</p>
                <small>Outil : {t.tool} · lignes : {t.availableRecords}</small>
                <small>Sources requises : {t.required.join(" / ")}</small>
                {t.caveats.map((c,i)=><small key={i}>Limite : {c}</small>)}
              </div>)}
            </section>}
            <footer><small>Version {m.version} · {m.dueAt?"Échéance : "+when(m.dueAt):"Sans échéance"}</small>
              <button className="aw-secondary" disabled={busy} onClick={()=>{void preview(m)}}>Voir plan & données</button>
              {["draft","in_progress","awaiting_approval"].includes(m.status)&&
                <button className="aw-danger" disabled={busy}
                  onClick={()=>{void cancel(m)}}>Annuler mission</button>}
              {["draft","in_progress"].includes(m.status)&&
                <button className="aw-primary" disabled={busy} onClick={()=>{void run(m)}}>{m.execution?.status==="partial"?"Reprendre les étapes restantes":"Lancer l'analyse read-only"}</button>}</footer>
          </article>
        )}</div>}
    </section>
    <section className="aw-panel aw-compose"><h3>Nouvelle mission</h3><p className="aw-sub">Un dossier suivi par le backend, pas un brouillon local.</p>
      <form onSubmit={create}>
        <label>Agent responsable<select value={agent} onChange={e=>setAgent(e.target.value as AgentDomain)}>
          {offeredAgents.map(x=><option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
        <label>Agence<select value={targetAgency} onChange={e=>setTargetAgency(e.target.value)}>
          {agency!=="all"?<option value={agency}>{agency}</option>:(agencies??KNOWN_AGENCIES).map(a=><option key={a}>{a}</option>)}
        </select></label>
        <label>Titre<input required minLength={5} maxLength={160} value={title}
          onChange={e=>setTitle(e.target.value)} placeholder="Relancer les clients stratégiques"/></label>
        <label>Objectif<textarea required minLength={5} maxLength={1200} rows={4} value={objective}
          onChange={e=>setObjective(e.target.value)} placeholder="Décrivez les enjeux et critères de la mission"/></label>
        <label>Échéance (facultatif)<input type="datetime-local" value={dueAt}
          onChange={e=>setDueAt(e.target.value)}/></label>
        <button className="aw-primary" disabled={busy||!title.trim()||!objective.trim()} type="submit">Créer et enregistrer</button>
      </form>
      <div className="aw-hint">Une analyse déclenche un dossier de validation lorsqu'elle produit des recommandations. Une approbation n'exécute jamais d'action ERP.</div>
    </section>
  </div>
}

export function AdvancedApprovals({token,agency,userId,from,to}:{token:string;agency:string;userId?:string;from:string;to:string}){
  const [approvals,setApprovals]=useState<Approval[]>([])
  const [missions,setMissions]=useState<Mission[]|null>(null)
  const [comments,setComments]=useState<Record<string,string>>({})
  const [error,setError]=useState("")
  const [busy,setBusy]=useState("")
  const load=useCallback(async()=>{
    try{const r=await api<{approvals:Approval[]}>(token,"/approvals");setApprovals(r.approvals);setError("")}
    catch(e){setError(e instanceof Error?e.message:"Approbations indisponibles")}
    // The proposal lines live on the mission: the reviewer reads the whole dossier before deciding (audit AG-07).
    try{const m=await api<{missions:Mission[]}>(token,"/missions");setMissions(m.missions)}
    catch{setMissions(null)}
  },[token])
  useEffect(()=>{void load()},[load])
  const review=async(a:Approval,decision:"approved"|"rejected")=>{
    setBusy(a.id);setError("")
    try{
      await api(token,"/approvals/"+a.id+"/review",{method:"POST",body:{
        expectedVersion:a.version,decision,comment:comments[a.id]||"",
      }})
      await load()
    }catch(e){setError(e instanceof Error?e.message:"Validation refusée")}
    finally{setBusy("")}
  }
  // Every dossier of the agency is listed whatever the displayed period (audit AG-06).
  const visibleApprovals=approvals.filter(a=>agency==="all"||a.agency===agency)
  const dossier=(a:Approval)=>{
    const mission=missions?.find(m=>m.id===a.missionId)
    return {mission,lines:(mission?.execution?.steps??[]).flatMap(s=>s.facts??[])}
  }
  return <section className="aw-panel">
    <header className="aw-heading"><div><h3>Décisions & approbations persistantes</h3><p>Double contrôle humain · historique des versions · aucune écriture ERP</p></div>
      <button className="aw-secondary" onClick={()=>{void load()}}>Actualiser</button></header>
    {error&&<Notice>{error}</Notice>}
    <p className="aw-sub">Tous les dossiers de l'agence sélectionnée sont listés, quelle que soit la période affichée ({ownPeriod(from,to)}) ; chacun indique sa propre période.</p>
    {!visibleApprovals.length?<Empty>Aucune approbation pour l'agence sélectionnée.</Empty>:
      <div className="aw-approval-grid">{visibleApprovals.map(a=>{const d=dossier(a);return (
        <article className="aw-mission" key={a.id} data-approval={a.id}>
          <div className="aw-inline"><strong>{a.summary}</strong><span className={"aw-status aw-status-"+a.status}>{workflowStatusLabel(a.status)}</span></div>
          <p>{label(a.agent)} · {a.agency} · demandée le {when(a.createdAt)}</p>
          <span className="aw-period" data-approval-period={(a.from??"")+"/"+(a.to??"")}>Période du dossier : {ownPeriod(a.from,a.to)}{a.from===from&&a.to===to?"":" · autre que la période affichée"}</span>
          {a.expiresAt&&<small>Validation valable jusqu'au {when(a.expiresAt)} · source à revalider au moment de l'accord</small>}
          <p className="aw-sub">Action proposée : <strong>{a.actionType}</strong> · demandeur : {a.requestedBy}</p>
          <section className="aw-dossier" aria-label={"Dossier soumis à validation : "+a.summary} data-approval-dossier={a.id}>
            <h4>Dossier soumis à validation</h4>
            {d.mission?<p className="aw-sub"><strong>{d.mission.title}</strong> — {d.mission.objective}{d.mission.lastRun?" · source : "+d.mission.lastRun.source+" · arrêté au "+formatDate(d.mission.lastRun.asOf):""}</p>
              :<p className="aw-sub">{missions===null?"Missions illisibles pour ce profil":"Mission d'origine introuvable"} : seules les références de l'approbation sont affichées ci-dessous.</p>}
            {d.lines.length>0?<ol className="aw-proposals">{d.lines.map((line,i)=><li key={i} data-proposal-line={i+1}>
              <b>{line.title}</b><p>{line.explanation}</p>
              <small>Action proposée : {line.actionType}</small>
              <StakeAmount amount={line.amountAtStakeTnd} basis={line.amountAtStakeBasis}/>
              <small>Sources : {line.evidence.length?line.evidence.join(", "):"aucune pièce citée"}</small>
            </li>)}</ol>:d.mission&&<p className="aw-sub">Aucune ligne de proposition conservée avec cette mission.</p>}
            {a.evidence.length>0&&<div className="aw-result">Références du dossier ({a.evidence.length}) : {a.evidence.join(", ")}</div>}
            <p className="aw-hash" data-proposal-hash={a.proposalHash??"none"}>Empreinte de la proposition : <code>{a.proposalHash??"non transmise par le serveur"}</code></p>
          </section>
          {a.status==="pending" && a.requestedBy===userId?<Notice>Double validation obligatoire : vous ne pouvez pas approuver votre propre demande.</Notice>:null}
          {a.status==="pending" && a.requestedBy!==userId?<div className="aw-decision-controls">
            <label>Commentaire de revue<textarea rows={2} value={comments[a.id]||""} maxLength={1500}
              onChange={e=>setComments(old=>({...old,[a.id]:e.target.value}))} placeholder="Justification et observations"/></label>
            <div className="aw-actions"><button className="aw-primary" disabled={Boolean(busy)}
              onClick={()=>{void review(a,"approved")}}>Approuver le brouillon</button>
              <button className="aw-danger" disabled={Boolean(busy)}
                onClick={()=>{void review(a,"rejected")}}>Refuser</button></div>
          </div>:<p className="aw-sub">Revu par : {a.reviewedBy} · {a.comment||"Sans commentaire"}</p>}
          <small>Version {a.version} · interdiction d'auto-validation du demandeur</small>
        </article>
      )})}</div>}
  </section>
}

export function AdvancedNotifications({token,agency,userId}:{token:string;agency:string;userId?:string}){
  const [items,setItems]=useState<Notification[]>([])
  const [unread,setUnread]=useState(0)
  const [error,setError]=useState("")
  const refresh=useCallback(async()=>{
    try{
      const x=await api<{notifications:Notification[];unread:number}>(token,"/notifications")
      setItems(x.notifications);setUnread(x.unread);setError("")
    }catch(e){setError(e instanceof Error?e.message:"Notifications indisponibles")}
  },[token])
  useEffect(()=>{
    void refresh()
    const id=setInterval(()=>{if(!document.hidden)void refresh()},15000)
    return ()=>clearInterval(id)
  },[refresh])
  const read=async(item:Notification)=>{
    try{await api(token,"/notifications/"+item.id+"/read",{method:"POST"});await refresh()}
    catch(e){setError(e instanceof Error?e.message:"Erreur de lecture")}
  }
  return <section className="aw-panel">
    <header className="aw-heading"><div><h3>Centre des notifications</h3><p>Événements créés par le serveur · rappels générés par le worker · actualisation automatique toutes les 15 s</p></div>
      <span className="aw-status aw-status-awaiting_approval">{unread} non lues</span></header>
    {error&&<Notice>{error}</Notice>}
    {items.length===0?<Empty>Aucune notification enregistrée.</Empty>:items.filter(n=>agency==="all"||agency===n.agency).map(n=>
      <article className="aw-notification" key={n.id}>
        <div><strong>{n.title}</strong><p>{n.message}</p><small>{n.agency} · {when(n.createdAt)} · {n.kind}</small></div>
        {!userId || !n.readBy.includes(userId)?<button className="aw-secondary" onClick={()=>{void read(n)}}>Marquer lue</button>:
          <span className="aw-status aw-status-reviewed">Lue</span>}
      </article>)}
  </section>
}

export function AdvancedAgentChat({token,agency,agent,from,to}:{token:string;agency:string;agent:AgentDomain;from:string;to:string}){
  const [messages,setMessages]=useState<ChatMessage[]>([])
  const [brief,setBrief]=useState<AgentBrief|null>(null)
  const [budget,setBudget]=useState<LlmBudget|null>(null)
  const [draft,setDraft]=useState("")
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  // The failed turn, kept so that "Réessayer" resends the same message under the same turn identifier.
  const [failed,setFailed]=useState<{failure:WorkspaceFailure;text:string;turnId:string}|null>(null)
  // The last turn answered from the engines because the model could not answer: why, and its question.
  const [fallback,setFallback]=useState<{info:ChatFallback;text:string}|null>(null)
  const fetchHistory=useCallback(async()=>{
    try{
      const q=new URLSearchParams({agency,from,to})
      const x=await api<{messages:ChatMessage[]}>(token,"/chat/"+agent+"?"+q)
      setMessages(x.messages);setError("")
    }catch(e){setError(e instanceof Error?e.message:"Historique indisponible")}
  },[token,agency,agent,from,to])
  useEffect(()=>{void fetchHistory()},[fetchHistory])
  useEffect(()=>{setBrief(null);setBudget(null);setMessages([]);setFailed(null);setFallback(null)},[agent,agency,from,to,token])
  const getBrief=async()=>{
    setBusy(true);setError("")
    try{
      const response=await api<AgentBrief>(token,"/brief/"+agent+"?"+new URLSearchParams({agency,from,to}))
      setBrief(response)
    }catch(e){setError(e instanceof Error?e.message:"Résumé non disponible")}
    finally{setBusy(false)}
  }
  // `retryModel` asks the server for a new attempt on the model even while it avoids a provider known to fail.
  const post=async(text:string,turnId:string,retryModel=false)=>{
    if(!text||busy)return
    setBusy(true);setError("");setFailed(null);setFallback(null)
    try{
      const result=await api<{message:ChatMessage;mode?:string;llm?:unknown;budget?:{callsToday:number;dailyLimit:number;failedCallsToday?:number}}>(token,"/chat/"+agent,{
        method:"POST",body:{agency,from,to,turnId,message:text,...(retryModel?{retryModel:true}:{})},
      })
      setDraft("");if(result.budget)setBudget({callsToday:result.budget.callsToday,dailyLimit:result.budget.dailyLimit,failedCallsToday:result.budget.failedCallsToday??null})
      const info=readChatFallback(result)
      if(info)setFallback({info,text})
      await fetchHistory()
      if(!result.message)throw new Error("Réponse vide")
    }catch(err){
      if(err instanceof WorkspaceError){
        // One sentence per cause; the retry is offered only when the server says it can help (audit AG-04).
        setFailed({failure:err.failure,text,turnId});if(err.failure.budget)setBudget(err.failure.budget)
      }
      setError(err instanceof Error?err.message:"Conversation indisponible")
    }
    finally{setBusy(false)}
  }
  const send=(e:FormEvent)=>{e.preventDefault();void post(draft.trim(),crypto.randomUUID())}
  return <section className="aw-panel aw-chat-panel">
    <header className="aw-heading"><div><h3>Conversation — {label(agent)}</h3>
      <p>Résumé à 0 token · {agency==="all"?"Toutes agences":agency} · {from} → {to}</p></div>
      <div className="aw-actions"><button className="aw-secondary" disabled={busy} onClick={()=>{void getBrief()}}>Résumé gratuit · 0 token</button>
      <button className="aw-secondary" onClick={()=>{void fetchHistory()}}>Historique</button></div></header>
    {brief&&<section className="aw-brief" aria-label="Diagnostic factuel sans appel au modèle">
      <div className="aw-inline"><strong>Diagnostic factuel : {brief.findings} constat(s)</strong>
        <small>0 appel LLM · 0 token · arrêté {brief.asOf}</small></div>
      {brief.decisionSupport?.portfolio&&<div className="aw-brief-item">
        <b>Portefeuille</b><p>{brief.decisionSupport.portfolio.customers} comptes · top 5 :
          {brief.decisionSupport.portfolio.top5SharePercent??"N/D"} % du CA</p>
        <small>{brief.decisionSupport.portfolio.dormant90Observed} clients sans achat positif depuis au moins 90 jours (constat, pas score ML).</small>
      </div>}
      {brief.decisionSupport?.aging&&<div className="aw-brief-item">
        <b>Vieillissement des créances · {brief.decisionSupport.aging.status==="not_available"?"N/D":brief.decisionSupport.aging.outstandingTnd.toFixed(3)+" TND"}</b>
        {brief.decisionSupport.aging.buckets.map(b=><small key={b.key}>{b.label} :
          {b.amountTnd.toFixed(3)} TND · {b.documents} pièce(s)</small>)}
      </div>}
      {brief.decisionSupport?.transferCandidates&&<div className="aw-brief-item">
        <b>Transferts inter-dépôts à vérifier</b>
        {brief.decisionSupport.transferCandidates.status==="not_available"?<small>Positions de stock indisponibles à cette date.</small>:
        brief.decisionSupport.transferCandidates.candidates.length===0?<small>Aucun candidat vérifiable dans le périmètre.</small>:
          brief.decisionSupport.transferCandidates.candidates.map((t,i)=><small key={i}>
            {t.sku} : {t.fromAgency} → {t.toAgency} · {t.proposedUnits} unité(s) · transport et réservations non vérifiés
          </small>)}
      </div>}
      {brief.decisionSupport?.strategicScenarios&&<div className="aw-brief-item">
        <b>Trois hypothèses stratégiques · pas un modèle de prévision</b>
        {brief.decisionSupport.strategicScenarios.scenarios.map(s=><small key={s.id}>
          {s.id} ({s.variationPercent>0?"+":""}{s.variationPercent} %) :
          {s.revenueTnd===null?"Non disponible":s.revenueTnd.toFixed(3)+" TND"}
        </small>)}
      </div>}
      {brief.top.map((f,i)=><div className="aw-brief-item" key={i}>
        <b>{f.title}</b><p>{f.reason}</p>
        <small>Action suggérée : {f.actionType} · preuves : {f.evidence.length?f.evidence.join(", "):"Aucune pièce disponible"}</small>
      </div>)}
      {brief.remainingFindings>0&&<p className="aw-sub">+ {brief.remainingFindings} autres constats consultables dans les rapports métier.</p>}
    </section>}
    <div className="aw-chat-history" aria-live="polite">
      {messages.length===0?<Empty>Aucun échange pour cette agence et cette période. Sans modèle disponible, l'agent répond par les constats calculés.</Empty>:
        messages.map(m=><article className={"aw-chat-bubble "+m.role} key={m.id}>
          <strong>{m.role==="assistant"?label(agent):"Vous"}</strong>
          <p>{m.content}</p>
          {m.sources.length>0&&<small>Sources : {m.sources.slice(0,7).join(", ")}</small>}
          <small>{when(m.createdAt)}{m.model?" · "+chatModelLabel(m.model):""}{m.usage?.totalTokens!=null?" · "+m.usage.totalTokens+" tokens mesurés":m.usage?" · consommation fournisseur non reportée":""}</small>
        </article>)}
    </div>
    {fallback&&<div className="aw-notice aw-chat-fallback" role="status" data-llm-fallback={fallback.info.cause??"other"}>
      <span>{chatFallbackNotice(fallback.info)}</span>
      {fallback.info.canAskModel&&<button type="button" className="aw-secondary" disabled={busy} onClick={()=>{void post(fallback.text,crypto.randomUUID(),true)}}>Redemander au modèle</button>}
    </div>}
    {error&&<div className="aw-notice aw-chat-error" role="alert" data-llm-cause={failed?.failure.cause??failed?.failure.code??"other"}>
      <span>{error}</span>
      {failed?.failure.retryable&&<button type="button" className="aw-secondary" disabled={busy} onClick={()=>{void post(failed.text,failed.turnId)}}>Réessayer</button>}
    </div>}
    <form className="aw-chat-entry" onSubmit={send}>
      <input required minLength={2} maxLength={1500} value={draft}
        onChange={e=>setDraft(e.target.value)}
        aria-label={"Message à "+label(agent)}
        placeholder="Posez une question basée sur les données et recommandations..."/>
      <button className="aw-primary" disabled={busy||draft.trim().length<2} type="submit">{busy?"Analyse...":"Envoyer"}</button>
    </form>
    <p className="aw-sub">{budget?<span data-llm-budget>{budgetLine(budget)} · </span>:null}Le résumé est gratuit. Si le modèle ne peut pas répondre, l'agent restitue les constats calculés, sans appel décompté. Les conversations ont un contexte et une sortie plafonnés. Aucun email, achat, paiement ou autre action ERP n'est déclenché.</p>
  </section>
}


export function AdvancedOverview({token,agency,role,from,to,onNavigate}:{
  token:string;agency:string;role?:string;from?:string;to?:string;onNavigate:(page:"missions"|"decisions"|"notifications"|"actions")=>void
}){
  const [missions,setMissions]=useState<Mission[]>([])
  const [approvals,setApprovals]=useState<Approval[]>([])
  const [notifications,setNotifications]=useState<Notification[]>([])
  const [error,setError]=useState("")
  const [environment,setEnvironment]=useState<{persistence:"postgres"|"memory";llmConfigured:boolean;notifications:string}|null>(null)
  // Approvals are served to administrators and managers only: the other profiles do not ask for them.
  const reviewer=role==="admin"||role==="manager"
  const load=useCallback(async()=>{
    try{
      const [m,a,n,env]=await Promise.all([
        api<{missions:Mission[]}>(token,"/missions"),
        reviewer?api<{approvals:Approval[]}>(token,"/approvals"):Promise.resolve({approvals:[] as Approval[]}),
        api<{notifications:Notification[]}>(token,"/notifications"),
        api<{persistence:"postgres"|"memory";llmConfigured:boolean;notifications:string}>(token,"/status"),
      ])
      setEnvironment(env);setMissions(m.missions);setApprovals(a.approvals);setNotifications(n.notifications);setError("")
    }catch(e){setError(e instanceof Error?e.message:"Données Agentic indisponibles")}
  },[token,reviewer])
  useEffect(()=>{
    void load()
    const timer=setInterval(()=>{if(!document.hidden)void load()},20000)
    return ()=>clearInterval(timer)
  },[load])
  // Dossiers are counted whatever the displayed period; each one carries its own (audit AG-06).
  const filteredMissions=missions.filter(m=>agency==="all"||m.agency===agency)
  const filteredApprovals=approvals.filter(a=>agency==="all"||a.agency===agency)
  const filteredAlerts=notifications.filter(n=>agency==="all"||n.agency===agency)
  return <div className="aw-overview">
    <header className="aw-heading"><div><h3>Supervision Agentic — données serveur</h3>
      <p>Missions et approbations de toutes les périodes · période affichée : {ownPeriod(from,to)}</p></div>
      <button className="aw-secondary" onClick={()=>{void load()}}>Actualiser</button></header>
    {error&&<Notice>{error}</Notice>}
    {environment&&<p className="aw-env" role="status"><strong>Stockage : {environment.persistence==="postgres"?"PostgreSQL durable":"Mémoire temporaire — données perdues après redémarrage"}</strong><span> · Chat IA : {environment.llmConfigured?"Fournisseur configuré":"LLM non configuré"} · Notifications : in-app, rappels par worker</span></p>}
    <div className="aw-metrics">
      <button onClick={()=>onNavigate("missions")}><small>Missions</small><strong>{filteredMissions.length}</strong><span>Dossiers persistés</span></button>
      <button onClick={()=>onNavigate("missions")}><small>Analyses en revue</small><strong>{filteredMissions.filter(m=>m.status==="awaiting_approval").length}</strong><span>En attente humaine</span></button>
      {reviewer&&<button onClick={()=>onNavigate("decisions")}><small>Décisions ouvertes</small><strong>{filteredApprovals.filter(a=>a.status==="pending").length}</strong><span>Jamais exécutées en ERP</span></button>}
      <button onClick={()=>onNavigate("notifications")}><small>Notifications serveur</small><strong>{filteredAlerts.length}</strong><span>Événements en application</span></button>
    </div>
    <div className="aw-overview-row">
      <section className="aw-panel"><h3>Dernières missions</h3>{filteredMissions.length?
        filteredMissions.slice(0,5).map(m=><div className="aw-notification" key={m.id}>
          <div><strong>{m.title}</strong><p>{label(m.agent)} · {m.agency} · {ownPeriod(m.from,m.to)}</p></div>
          <span className={"aw-status aw-status-"+m.status}>{status(m.status)}</span>
        </div>):<Empty>Pas encore de mission enregistrée.</Empty>}
        <button className="aw-secondary" onClick={()=>onNavigate("missions")}>Gérer les missions</button>
      </section>
      <section className="aw-panel"><h3>Revue et gouvernance</h3>
        <p className="aw-sub">Les recommandations sont archivées avec preuves et soumises à séparation des rôles.</p>
        <p className="aw-hint">Un bouton « Approuver » valide le dossier uniquement : aucun bon de commande, paiement ou message externe n'est émis.</p>
        {reviewer?<><button className="aw-primary" onClick={()=>onNavigate("actions")}>Ouvrir le Centre d’actions</button> <button className="aw-secondary" onClick={()=>onNavigate("decisions")}>Approbations</button></>
          :<p className="aw-sub">La revue des dossiers est réservée aux administrateurs et aux managers.</p>}
      </section>
    </div>
    <AgenticV2Panel token={token} agency={agency} role={role||"unknown"} from={from} to={to}/>
  </div>
}


