import type {ReactNode} from "react"
import Icon from "../Icon"
import {BI_GROUPS,DS_MENU_GROUPS,biGroupFor,dsGroupFor,type BiView,type DsView,type SuiteModule} from "./navigation"
/** Who is connected, as stated by the server; never a hard-coded demo identity. */
export type SuiteTenant={name:string;detail:string}
export function SuiteHeader({module,onModule,connected,onConnect,onDisconnect,identity,onIdentity,busy}:{module:SuiteModule;onModule:(m:SuiteModule)=>void;connected:boolean;onConnect:()=>void;onDisconnect:()=>void;identity:string;onIdentity:(value:string)=>void;busy:boolean}) {
  return <header className="suite-header">
    <div className="suite-brand"><span>N</span><div><b>AI-NÉGOCE</b><small>Intelligence Suite · V1</small></div></div>
    <nav aria-label="Modules principaux">{([["bi","Data Analytics","chart"],["ds","Data Science","database"],["agent","Agentic AI","layers"]] as const).map(([id,label,icon])=>
      <button type="button" key={id} aria-pressed={module===id} onClick={()=>onModule(id)}><Icon name={icon} size={17}/>{label}</button>)}</nav>
    <div className="suite-session">{!connected&&<select aria-label="Identité sandbox V1" value={identity} onChange={e=>onIdentity(e.target.value)}><option value="admin">Administrateur</option><option value="manager-sfax">Manager Sfax</option><option value="commercial-tunis">Commercial Tunis</option></select>}
      <button type="button" disabled={busy} onClick={connected?onDisconnect:onConnect}>{connected?"Déconnecter":busy?"Connexion…":"Connecter sandbox"}</button></div>
  </header>
}
export function SuiteSidebar({module,biView,dsView,onBi,onDs,onLegacy,legacy,tool,tenant,agentNavigation,commonNavigation}:{module:SuiteModule;biView:BiView;dsView:DsView;onBi:(v:BiView)=>void;onDs:(v:DsView)=>void;onLegacy:()=>void;legacy:boolean;
  /** True while a common tool is displayed over the module: no entry of the module is the current page then. */
  tool:boolean;tenant:SuiteTenant;agentNavigation:ReactNode;commonNavigation:ReactNode}) {
  return <><div className="suite-tenant" data-suite-tenant><Icon name="database" size={19}/><div><b>{tenant.name}</b><small>{tenant.detail}</small></div></div>
    <nav aria-label="Navigation principale">
      <div className="suite-nav-label">{module==="bi"?"Pilotage de l’activité":module==="ds"?"Analyse prédictive":"Aide à la décision"}</div>
      {module==="bi"?<>{BI_GROUPS.map(g=><button type="button" key={g.id} className={"nav-link "+(!tool&&!legacy&&biGroupFor(biView).id===g.id?"active":"")} onClick={()=>onBi(g.views[0].id)}><Icon name={g.icon} size={18}/><span>{g.label}</span></button>)}<button className={"nav-link "+(!tool&&legacy?"active":"")} onClick={onLegacy}><Icon name="chart" size={18}/><span>Analyses détaillées BI</span></button></>:
      module==="ds"?DS_MENU_GROUPS.map(g=><button type="button" key={g.id} className={"nav-link "+(!tool&&dsGroupFor(dsView).id===g.id?"active":"")} onClick={()=>onDs(g.views[0].id)}><Icon name={g.icon} size={18}/><span>{g.label}</span></button>):agentNavigation}
      <div className="suite-nav-label">Outils communs</div>{commonNavigation}
      {/* The static mock-up is a development aid: it is neither built nor linked in production. */}
      {import.meta.env.DEV&&<a className="nav-link" href="/platform/suite-preview/" target="_blank" rel="noreferrer"><Icon name="external" size={18}/><span>Maquette interactive</span></a>}
    </nav><div className="suite-sidebar-note">V1 · Lecture seule<br/>L’ERP réel reste à connecter.</div></>
}
export function DsTabs({view,onView}:{view:DsView;onView:(v:DsView)=>void}) {
  return <nav className="suite-local-tabs" aria-label="Analyses Data Science">{dsGroupFor(view).views.map(v=><button type="button" key={v.id} aria-current={v.id===view?"page":undefined} onClick={()=>onView(v.id)}>{v.label}</button>)}</nav>
}
