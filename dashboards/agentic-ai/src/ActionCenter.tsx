import {useCallback,useEffect,useMemo,useState} from "react"
import Icon from "./Icon"
import "./ActionCenter.css"

const ROOT=(import.meta.env.VITE_AGENTIC_API_BASE||"").replace(/\/$/,"")+"/api/v1/agentic/workspace"
type Policy={enabled:boolean;revenueDeclinePercent:number;overdueTnd:number;stockAlertEnabled:boolean;cooldownDays:number;
  inactiveDays:number;importantCustomerMinTnd:number;lowMarginPercent:number;inactiveAlertEnabled:boolean;marginAlertEnabled:boolean;
  emailEnabled:boolean;whatsappEnabled:boolean}
type Mission={id:string;status:string;version:number;createdBy:string;title:string;agent?:string;agency?:string;
  summary?:string|null;lastRun?:{summary:string}|null;
  dataScienceOrigin?:{snapshotId:string;asOf:string;source:string;fact:{title:string;explanation:string;evidence:string[]}}}
type Approval={id:string;missionId?:string;status:string;version:number;requestedBy:string;expiresAt?:string;comment?:string|null}
type ApprovedAction={id:string;missionId?:string;approvedUntil?:string;status:string}
type Delivery={id:string;channel:"email"|"whatsapp";status:string;code?:string}
type Item={id:string;kind:string;agency:string;severity:string;title:string;explanation:string;source:string;asOf:string;evidence:string[];
  createdAt:string;acknowledgedAt:string|null;supersededAt?:string;candidate?:{agent:string};fingerprint?:string;
  mission:Mission|null;approval:Approval|null;action:ApprovedAction|null;deliveries:Delivery[];origin:"alert"|"ds"}
type Availability={agency:string;email:boolean;whatsapp:boolean}
const kinds:Record<string,string>={stock_below_reorder:"Stock",overdue_receivables:"Créances",revenue_decline:"CA",
  important_customer_inactive:"Clients",low_margin:"Marge",data_science:"Data Science"}
const agents:Record<string,string>={revenue_growth:"Revenue Growth",financial_strategy:"Financial Strategy",
  supply_chain_intelligence:"Supply Chain",business_strategy:"Business Strategy",director:"AI Director"}
const statuses:Record<string,string>={open:"À traiter",acknowledged:"Acquittée",draft:"Brouillon",in_progress:"Analyse en cours",
  awaiting_approval:"À approuver",approved:"Dossier validé",rejected:"Refusé",cancelled:"Annulé",reviewed:"Revue terminée",unconfirmed:"Non reconfirmée"}
const deliveries:Record<string,string>={queued:"En file",sending:"Transmission",accepted:"Acceptée par relais",failed:"Refusée",
  unknown:"Résultat incertain",unconfigured:"Relais non configuré",cancelled:"Annulée"}
function stage(x:Item){
  if(x.approval?.status==="approved")return "approved"
  if(x.approval?.status==="rejected")return "rejected"
  if(x.mission)return x.mission.status
  if(x.supersededAt)return "unconfirmed"
  return x.acknowledgedAt?"acknowledged":"open"
}
const closed=new Set(["approved","rejected","cancelled","reviewed","unconfirmed"])
async function api<T>(token:string,path:string,method="GET",body?:unknown):Promise<T>{
  const r=await fetch(ROOT+path,{method,headers:{Authorization:"Bearer "+token,...(body!==undefined?{"Content-Type":"application/json"}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{})})
  const value=await r.json().catch(()=>null)
  if(!r.ok)throw Error(value?.error?.message||value?.error?.code||"API indisponible ("+r.status+")")
  return value as T
}
export default function ActionCenter({token,agency,role,userId,canConfigure,refresh}:{token:string;agency:string;role:string;userId:string;canConfigure:boolean;refresh:number}){
  const authorized=role==="admin"||role==="manager"
  const [items,setItems]=useState<Item[]>([])
  const [availability,setAvailability]=useState<Availability[]>([])
  const [policy,setPolicy]=useState<Policy|null>(null)
  const [selected,setSelected]=useState("")
  const [statusFilter,setStatusFilter]=useState("all")
  const [originFilter,setOriginFilter]=useState("all")
  const [kindFilter,setKindFilter]=useState("all")
  const [search,setSearch]=useState("")
  const [busy,setBusy]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const [error,setError]=useState("")
  const [message,setMessage]=useState("")
  const [comment,setComment]=useState("")
  const reload=useCallback(async()=>{
    if(!authorized)return
    const [signalResult,m,approvals,actions]=await Promise.all([
      api<{signals:Omit<Item,"origin">[];channelAvailability:Availability[]}>(token,"/signals"),
      api<{missions:Mission[]}>(token,"/missions"),api<{approvals:Approval[]}>(token,"/approvals"),
      api<{actions:ApprovedAction[]}>(token,"/actions"),
    ])
    const ds:Item[]=m.missions.filter(x=>x.dataScienceOrigin).map(x=>{
      const o=x.dataScienceOrigin!
      return {id:"ds:"+x.id,origin:"ds",kind:"data_science",agency:x.agency??"",severity:"medium",
        title:x.title,explanation:o.fact.explanation,source:o.source,asOf:o.asOf,evidence:o.fact.evidence,
        createdAt:o.asOf,acknowledgedAt:null,candidate:{agent:x.agent??""},mission:x,
        approval:approvals.approvals.find(a=>a.missionId===x.id)??null,
        action:actions.actions.find(a=>a.missionId===x.id)??null,deliveries:[]}
    })
    setItems([...signalResult.signals.map(x=>({...x,origin:"alert" as const})),...ds])
    setAvailability(signalResult.channelAvailability);setLoaded(true)
  },[token,authorized])
  useEffect(()=>{
    setError("");setLoaded(false)
    if(!authorized)return
    void reload().catch(e=>setError(e.message))
    void api<{policy:Policy}>(token,"/signals/policy").then(x=>setPolicy(x.policy)).catch(e=>setError(e.message))
    const timer=setInterval(()=>{if(!document.hidden)void reload().catch(e=>setError(e.message))},30000)
    return ()=>clearInterval(timer)
  },[reload,token,authorized,refresh])
  const perform=async(operation:()=>Promise<unknown>,notice:string)=>{
    setBusy(true);setError("");setMessage("")
    try{await operation();await reload();setMessage(notice)}
    catch(e){setError(e instanceof Error?e.message:"Opération indisponible")}
    finally{setBusy(false)}
  }
  const scoped=items.filter(x=>agency==="all"||x.agency===agency)
  const visible=useMemo(()=>scoped.filter(x=>
    (originFilter==="all"||x.origin===originFilter)&&(kindFilter==="all"||kindFilter===x.kind)&&
    (statusFilter==="all"||(statusFilter==="active"?!closed.has(stage(x)):statusFilter==="closed"?closed.has(stage(x)):statusFilter==="high"?x.severity==="high"&&!closed.has(stage(x)):stage(x)===statusFilter))&&
    (x.title+" "+x.agency+" "+x.explanation+" "+x.evidence.join(" ")).toLocaleLowerCase("fr").includes(search.toLocaleLowerCase("fr"))),
    [scoped,originFilter,kindFilter,statusFilter,search])
  const current=visible.find(x=>x.id===selected)??visible[0]
  const currentId=current?.id
  useEffect(()=>{setComment("")},[currentId])
  if(!authorized)return <div className="aw-panel"><h3>Centre d’actions</h3><p>Réservé aux administrateurs et responsables habilités. Vos missions individuelles restent accessibles dans le Centre de missions.</p></div>
  const update=(values:Partial<Policy>)=>setPolicy(p=>p?{...p,...values}:p)
  const scan=()=>perform(async()=>{
    const r=await api<{created:number;updated?:number;notified?:number;reason:string}>(token,"/signals/scan","POST",{})
    if(r.reason!=="scanned")throw Error(r.reason==="stale_source"?"Source absente, future ou trop ancienne (plus de 90 jours).":"Règles d’alerte désactivées.")
  },"Analyse terminée. Les alertes visibles ont été actualisées.")
  const openMission=(x:Item)=>{
    if(!window.confirm("Créer un brouillon de mission à partir de cette alerte ? Aucun ordre ERP ne sera exécuté."))return
    void perform(()=>api(token,"/signals/"+x.id+"/mission","POST",{}),"Brouillon vérifié enregistré.")
  }
  const run=(m:Mission)=>perform(()=>api(token,"/missions/"+m.id+"/run","POST",{expectedVersion:m.version}),"Analyse exécutée ; une revue humaine reste nécessaire.")
  const review=(a:Approval,decision:"approved"|"rejected")=>{
    if(decision==="approved"&&!window.confirm("Valider le dossier pour une transmission manuelle uniquement ?"))return
    void perform(()=>api(token,"/approvals/"+a.id+"/review","POST",{expectedVersion:a.version,decision,comment}),"Décision enregistrée, aucune écriture ERP.")
  }
  const download=async(a:ApprovedAction)=>{
    const r=await fetch(ROOT+"/actions/"+encodeURIComponent(a.id)+"/export",{headers:{Authorization:"Bearer "+token}})
    if(!r.ok){const body=await r.json().catch(()=>null);throw Error(body?.error?.message||"Export refusé (HTTP "+r.status+")")}
    const url=URL.createObjectURL(new Blob([await r.text()],{type:"application/json"}))
    const link=document.createElement("a");link.href=url;link.download="AI-NEGOCE-action-"+a.id+".json";link.click()
    setTimeout(()=>URL.revokeObjectURL(url),500)
  }
  return <div className="ac-shell" data-action-center>
    <div className="ac-top">
      <div><h3>File de décisions opérationnelles</h3><p>Alertes à l’arrêté et dossiers Data Science · indépendants du filtre de période BI · lecture seule ERP.</p></div>
      <div className="ac-buttons"><button className="aw-secondary" disabled={busy} onClick={()=>void perform(reload,"Dossiers actualisés.")}><Icon name="refresh" size={16}/> Actualiser</button>
      {role==="admin"&&<button className="aw-primary" disabled={busy} onClick={()=>void scan()}><Icon name="play" size={16}/> Scanner les sources</button>}</div>
    </div>
    <div className="ac-metrics">
      {[["À traiter",scoped.filter(x=>stage(x)==="open").length,"open"],["Risque élevé",scoped.filter(x=>x.severity==="high"&&!closed.has(stage(x))).length,"high"],["En validation",scoped.filter(x=>stage(x)==="awaiting_approval").length,"awaiting_approval"],["Dossiers validés",scoped.filter(x=>stage(x)==="approved").length,"approved"]].map(([label,value,filter])=>
        <button key={label} onClick={()=>setStatusFilter(String(filter))}><small>{label}</small><strong>{value}</strong></button>)}
    </div>
    {error&&<p className="ac-error" role="alert">{error}</p>}{message&&<p className="ac-success" role="status">{message}</p>}
    <div className="ac-columns">
      <section className="aw-panel ac-list">
        <div className="ac-filters">
          <label>Origine<select value={originFilter} onChange={e=>setOriginFilter(e.target.value)}><option value="all">Toutes</option><option value="alert">Alertes</option><option value="ds">Data Science</option></select></label>
          <label>Domaine<select value={kindFilter} onChange={e=>setKindFilter(e.target.value)}><option value="all">Tous</option>{Object.entries(kinds).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
          <label>Statut<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">Tous</option><option value="active">À suivre</option><option value="high">Risque élevé</option><option value="closed">Clôturés</option>{Object.entries(statuses).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
          <label className="ac-search">Rechercher<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Agence, risque, référence…"/></label>
        </div>
        <div className="ac-count">{visible.length} dossier(s) dans le périmètre</div>
        <div className="ac-items">{!loaded?<p className="aw-empty">Chargement des dossiers…</p>:!visible.length?<p className="aw-empty">Aucun dossier correspondant. Un scan administrateur peut actualiser les alertes.</p>:visible.map(x=>
          <button key={x.id} type="button" className={"ac-item "+(current?.id===x.id?"ac-selected":"")} onClick={()=>setSelected(x.id)} aria-pressed={current?.id===x.id}>
            <div className="ac-item-line"><span className={"ac-priority "+(x.severity==="high"?"ac-high":"")}>{x.origin==="ds"?"Data Science":x.severity==="high"?"Haute":"Modérée"}</span><span className="ac-stage">{statuses[stage(x)]??stage(x)}</span></div>
            <strong>{x.title}</strong><small>{x.agency} · {kinds[x.kind]??x.kind} · arrêté {x.asOf}</small>
          </button>)}</div>
      </section>
      <section className="aw-panel ac-detail">
        {!current?<div className="aw-empty">Sélectionnez un dossier pour consulter ses preuves et son suivi.</div>:<>
          <div className="ac-item-line"><span className="ac-stage">{statuses[stage(current)]??stage(current)}</span><span className="ac-source">{current.origin==="ds"?"Data Science":"Alerte proactive"}</span></div>
          <h3>{current.title}</h3><p className="ac-context">{current.agency} · arrêté {current.asOf} · {agents[current.candidate?.agent??current.mission?.agent??""]??"Agent métier"}</p>
          <p>{current.explanation}</p>
          <div className="ac-evidence"><b>Source et preuves</b><p>{current.source}</p>
            {current.evidence.length?<details><summary>{current.evidence.length} référence(s) conservée(s)</summary><ul>{current.evidence.map((e,i)=><li key={e+i}>{e}</li>)}</ul></details>:<p>Références détaillées indisponibles.</p>}
          </div>
          <h4>Parcours de décision</h4>
          <ol className="ac-steps">
            <li className="ac-done">Détection et preuve métier</li>
            <li className={current.mission?"ac-done":""}>Brouillon Agentic {current.mission&&"· "+current.mission.id.slice(0,8)}</li>
            <li className={current.approval?"ac-done":""}>Analyse déterministe contrôlée</li>
            <li className={current.approval?.status==="approved"?"ac-done":""}>Validation par un responsable distinct</li>
            <li className={current.action?"ac-done":""}>Dossier prêt pour transmission manuelle — aucune exécution ERP</li>
          </ol>
          {current.mission?.summary&&<p className="aw-result">{current.mission.summary}</p>}
          {current.approval?.comment&&<p className="aw-sub">Commentaire de revue : {current.approval.comment}</p>}
          {!current.mission&&current.origin==="alert"&&!current.supersededAt&&<div className="ac-buttons">
            {!current.acknowledgedAt&&<button className="aw-secondary" disabled={busy} onClick={()=>void perform(()=>api(token,"/signals/"+current.id+"/acknowledge","POST",{}),"Alerte acquittée.")}>Acquitter</button>}
            <button className="aw-primary" disabled={busy||!current.fingerprint} onClick={()=>openMission(current)}>Créer une mission</button>
          </div>}
          {current.mission&&["draft","in_progress"].includes(current.mission.status)&&<div className="ac-buttons">
            {current.mission.createdBy===userId||role==="admin"?<button className="aw-primary" disabled={busy} onClick={()=>void run(current.mission!)}>Revalider et soumettre</button>:<p className="aw-sub">L’analyse doit être lancée par son créateur ou un administrateur.</p>}
          </div>}
          {current.approval?.status==="pending"&&<div className="ac-review">
            {current.approval.requestedBy!==userId?<><label>Commentaire de revue (obligatoire en cas de refus)<textarea value={comment} maxLength={1500} onChange={e=>setComment(e.target.value)}/></label>
              <div className="ac-buttons"><button className="aw-primary" disabled={busy} onClick={()=>review(current.approval!,"approved")}>Approuver</button><button className="aw-secondary" disabled={busy||comment.trim().length<5} onClick={()=>review(current.approval!,"rejected")}>Refuser</button></div></>:
              <p className="aw-sub">Séparation des rôles : un autre responsable doit approuver ce dossier.</p>}
          </div>}
          {current.action&&<button className="aw-primary" disabled={busy} onClick={()=>void perform(()=>download(current.action!),"Dossier JSON exporté.")}>Exporter le dossier approuvé</button>}
          {current.origin==="alert"&&<div className="ac-evidence"><b>Notifications</b><p>Application · disponible dans le centre de notifications</p>
            {current.deliveries.map(d=><p key={d.id}>{d.channel==="email"?"Email":"WhatsApp"} · {deliveries[d.status]??d.status}</p>)}
            {!current.deliveries.length&&<p>Aucun envoi externe enregistré.</p>}</div>}
        </>}
      </section>
    </div>
    {policy&&<section className="aw-panel ac-policy">
      <div className="ac-top"><div><h3>Règles de surveillance et canaux</h3><p>Paramètres de l’organisation. Les seuils sont descriptifs, à valider lors de la recette métier.</p></div>
      {canConfigure&&<button className="aw-primary" disabled={busy} onClick={()=>void perform(async()=>{const x=await api<{policy:Policy}>(token,"/signals/policy","PUT",policy);setPolicy(x.policy)},"Règles enregistrées.")}>Enregistrer</button>}</div>
      <fieldset disabled={!canConfigure||busy}><legend>Détection</legend><div className="ac-policy-grid">
        <label><input type="checkbox" checked={policy.enabled} onChange={e=>update({enabled:e.target.checked})}/> Alertes actives</label>
        <label><input type="checkbox" checked={policy.stockAlertEnabled} onChange={e=>update({stockAlertEnabled:e.target.checked})}/> Risque stock</label>
        <label>Seuil baisse CA (%)<input type="number" min={5} max={90} value={policy.revenueDeclinePercent} onChange={e=>update({revenueDeclinePercent:Number(e.target.value)})}/></label>
        <label>Créances échues (TND)<input type="number" min={0} step=".001" value={policy.overdueTnd} onChange={e=>update({overdueTnd:Number(e.target.value)})}/></label>
        <label><input type="checkbox" checked={policy.inactiveAlertEnabled} onChange={e=>update({inactiveAlertEnabled:e.target.checked})}/> Clients importants inactifs</label>
        <label>Inactivité minimale (jours)<input type="number" min={30} max={365} value={policy.inactiveDays} onChange={e=>update({inactiveDays:Number(e.target.value)})}/></label>
        <label>CA client 12 mois (TND)<input type="number" min={0} step=".001" value={policy.importantCustomerMinTnd} onChange={e=>update({importantCustomerMinTnd:Number(e.target.value)})}/></label>
        <label><input type="checkbox" checked={policy.marginAlertEnabled} onChange={e=>update({marginAlertEnabled:e.target.checked})}/> Marges faibles</label>
        <label>Seuil marge brute (%)<input type="number" min={0} max={50} value={policy.lowMarginPercent} onChange={e=>update({lowMarginPercent:Number(e.target.value)})}/></label>
        <label>Espacement des notifications (jours)<input type="number" min={0} max={90} value={policy.cooldownDays} onChange={e=>update({cooldownDays:Number(e.target.value)})}/></label>
      </div></fieldset>
      <fieldset disabled={!canConfigure||busy}><legend>Canaux sandbox</legend><div className="ac-policy-grid">
        <label><input type="checkbox" checked={policy.emailEnabled} onChange={e=>update({emailEnabled:e.target.checked})}/> Email via relais autorisé</label>
        <label><input type="checkbox" checked={policy.whatsappEnabled} onChange={e=>update({whatsappEnabled:e.target.checked})}/> WhatsApp via relais autorisé</label>
      </div></fieldset>
      <p className="aw-sub">Application : toujours disponible. Les relais externes exigent une activation serveur et des destinataires autorisés par agence ; ils ne reçoivent aucun détail métier. Acceptation du relais ≠ réception confirmée.</p>
      {availability.filter(x=>agency==="all"||x.agency===agency).map(a=><p className="aw-sub" key={a.agency}>{a.agency} — email : {a.email?"configuré":"non configuré"} · WhatsApp : {a.whatsapp?"configuré":"non configuré"}</p>)}
    </section>}
  </div>
}
