import crypto from "node:crypto"
import type { DataScienceOrigin } from "./data-science-handoff.js"
import type { ExecutionTrace } from "./execution-trace.js"
import type { Store } from "../store.js"
import type { Dataset } from "../services.js"
import { effectivePolicy, evaluateAgencyAlerts, alertFingerprint, alertSourceFresh, factKey, type AlertPolicy, type AlertKind, type AlertOrigin, type AlertCandidate } from "./alert-engine.js"
import { ALERT_CHANNELS, type AlertDelivery, type DeliveryStatus } from "./alert-delivery.js"
import { agencyExists, buildReport, canReadReport, canSection, isGlobalAdmin, performance, scheduleWindow,
  type ReportInput, type ReportSchedule, type SavedReport, type ScheduleInput } from "../reporting/model.js"
import type { AgencyScope } from "../auth.js"
export type { AlertPolicy } from "./alert-engine.js"

export const AGENT_KEYS = [
  "revenue_growth", "financial_strategy", "supply_chain_intelligence",
  "business_strategy", "director",
] as const
export type AgentKey = typeof AGENT_KEYS[number]
export type LlmPolicy = {userDailyLimit:number|null;organizationDailyLimit:number|null;disabledAgents:AgentKey[]}
const defaultLlmPolicy=():LlmPolicy=>({userDailyLimit:null,organizationDailyLimit:null,disabledAgents:[]})
export type MissionStatus = "draft" | "in_progress" | "awaiting_approval" | "reviewed" | "cancelled"
export type ApprovalStatus = "pending" | "approved" | "rejected"
export type Actor = { id: string; role: string; agencies: string[] }
export type MissionStepKey = "scope" | "analysis" | "approval" | "handoff"
export type WorkspaceStep = {
  key: MissionStepKey; label: string; status: "completed" | "active" | "pending" | "blocked"
  completedAt: string | null; completedBy: string | null
}
export type ApprovedAction = {
  id: string; approvalId: string; missionId: string; agency: string; agent: AgentKey
  from?:string;to?:string
  actionType: string; summary: string; evidence: string[]; source: string
  asOf: string; preparedBy: string; approvedBy: string; createdAt: string
  status: "approved_for_manual_handoff"; erpWriteExecuted: false
  proposalHash?:string;idempotencyKey?:string;approvedUntil?:string
}
export type WorkspaceSignal = {
  id: string; key: string; agency: string
  kind: AlertKind
  severity: "medium" | "high"; title: string; explanation: string
  source: string; asOf: string; evidence: string[]; createdAt: string
  acknowledgedAt: string | null; acknowledgedBy: string | null
  candidate?:AlertCandidate;fingerprint?:string;policy?:Required<AlertPolicy>
  missionId?:string;lastSeenAt?:string;supersededAt?:string
}
const createSteps = (time: string, actorId: string): WorkspaceStep[] => [
  {key:"scope",label:"01 · Cadrage et périmètre",status:"completed",completedAt:time,completedBy:actorId},
  {key:"analysis",label:"02 · Analyse des données",status:"active",completedAt:null,completedBy:null},
  {key:"approval",label:"03 · Validation humaine",status:"pending",completedAt:null,completedBy:null},
  {key:"handoff",label:"04 · Dossier d'action approuvée",status:"pending",completedAt:null,completedBy:null},
]
function step(m:WorkspaceMission,key:MissionStepKey,status:WorkspaceStep["status"],by?:string) {
  m.steps ??= createSteps(m.createdAt,m.createdBy) // compatibility with existing JSONB records
  const entry=m.steps.find(s=>s.key===key)
  if(entry){
    entry.status=status
    entry.completedAt=status==="completed"?now():null
    entry.completedBy=status==="completed"?(by??null):null
  }
}

export type MissionToolFact={
  title:string;explanation:string;actionType:string;evidence:string[];score?:number
}
export type MissionExecutionStep={
  id:string;agent:Exclude<AgentKey,"director">;tool:string
  status:"pending"|"completed"|"no_data"|"failed"
  findings:number;facts:MissionToolFact[];warnings:string[]
  attemptedAt:string|null;completedAt:string|null;errorCode:string|null
}
export type MissionExecution={
  id:string;status:"running"|"partial"|"completed"|"cancelled"
  sourceFingerprint:string;source:string;asOf:string
  startedAt:string;updatedAt:string;completedAt:string|null
  leaseUntil:string|null;attempts:number;maxToolCalls:4
  steps:MissionExecutionStep[]
}

export type WorkspaceMission = {
  id: string; agency: string; agent: AgentKey; objective: string; title: string
  from?:string;to?:string
  createdBy: string; status: MissionStatus; dueAt: string | null
  version: number; createdAt: string; updatedAt: string
  steps?: WorkspaceStep[]
  dataScienceOrigin?: DataScienceOrigin
  alertOrigin?:AlertOrigin
  execution?: MissionExecution
  lastRun: null | { asOf: string; source: string; summary: string; findings: number; evidence: string[];
    trace?: ExecutionTrace;
    prediction?: {status:string;modelVersion:string;month:string|null;revenueTnd:number|null;wape:number|null} }
}
export type WorkspaceApproval = {
  id: string; missionId: string; agency: string; agent: AgentKey
  from?:string;to?:string
  requestedBy: string; actionType: string; summary: string
  evidence: string[]; status: ApprovalStatus; version: number
  createdAt: string; reviewedAt: string | null; reviewedBy: string | null
  comment: string | null
  expiresAt?:string;proposalHash?:string
}
export type WorkspaceNotification = {
  id: string; key: string; recipientId: string | null; audience: "user" | "reviewer"
  agency: string; kind: "mission" | "approval" | "due" | "review" | "signal"
  title: string; message: string; missionId: string | null
  createdAt: string; readBy: string[]
}
export type WorkspaceMessage = {
  id: string; turnId: string; userId: string; agency: string
  from?:string;to?:string
  agent: AgentKey; role: "user" | "assistant"; content: string
  sources: string[]; model: string | null; createdAt: string
  usage?: {promptTokens:number|null;completionTokens:number|null;totalTokens:number|null;
    estimatedContextTokens:number;maxOutputTokens:number}
}
export type AgenticWorkspaceData = {
  missions: WorkspaceMission[]
  approvals: WorkspaceApproval[]
  notifications: WorkspaceNotification[]
  messages: WorkspaceMessage[]
  actions: ApprovedAction[]
  signals: WorkspaceSignal[]
  llmQuota?: Record<string,{date:string;calls:number}>
  /** AG-04: provider calls that produced no answer; counted apart from the quota. */
  llmFailures?: Record<string,{date:string;calls:number}>
  activeTurns?: Record<string,{expiresAt:string;agent:AgentKey;agency:string;questionHash:string}>
  alertPolicy?:AlertPolicy
  alertDeliveries?:AlertDelivery[]
  reports?:SavedReport[]
  reportSchedules?:ReportSchedule[]
  llmPolicy?:LlmPolicy
}
export class WorkspaceConflict extends Error {}
export class WorkspaceForbidden extends Error {}
export class WorkspaceMissing extends Error {}
export class WorkspaceFull extends Error {}
export class WorkspaceBudgetExceeded extends Error {}
const blank = (): AgenticWorkspaceData => ({ missions:[], approvals:[], notifications:[], messages:[], actions:[], signals:[] })
const caches = new WeakMap<Store, Map<string, AgenticWorkspaceData>>()
const now = () => new Date().toISOString()
const hash = (data:unknown)=>crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex")
const uuid = () => crypto.randomUUID()
const visibleAgency = (agency: string, actor: Actor) =>
  actor.agencies.includes("*") || actor.agencies.includes(agency)
const reviewer = (actor: Actor) => ["admin", "manager"].includes(actor.role)
const visibleMission = (m: WorkspaceMission, actor: Actor) =>
  visibleAgency(m.agency, actor) && (actor.role !== "commercial" || m.createdBy === actor.id)
const visibleNotification = (n: WorkspaceNotification, actor: Actor) =>
  visibleAgency(n.agency, actor) && (n.audience === "user"
    ? n.recipientId === actor.id : reviewer(actor))
const note = (
  w: AgenticWorkspaceData, key: string, agency: string, audience: "user" | "reviewer",
  recipientId: string | null, kind: WorkspaceNotification["kind"],
  title: string, message: string, missionId: string | null,
) => {
  if (w.notifications.some((x) => x.key === key)) return
  w.notifications.unshift({
    id: uuid(), key, agency, audience, recipientId, kind, title, message,
    missionId, createdAt: now(), readBy: [],
  })
  if (w.notifications.length > 1500) w.notifications.length = 1500
}
function validRecord(w: AgenticWorkspaceData) {
  if (!w || !Array.isArray(w.missions) || !Array.isArray(w.approvals) ||
      !Array.isArray(w.notifications) || !Array.isArray(w.messages))
    throw new Error("Invalid stored agentic workspace")
  // JSONB workspaces created with migration 008 predate Agentic v2.
  if (!Array.isArray(w.actions)) w.actions=[]
  if (!Array.isArray(w.signals)) w.signals=[]
  if (!Array.isArray(w.alertDeliveries)) w.alertDeliveries=[]
  if (!w.llmQuota || typeof w.llmQuota!=="object") w.llmQuota={}
  if (!w.llmFailures || typeof w.llmFailures!=="object") w.llmFailures={}
  if (!w.activeTurns || typeof w.activeTurns!=="object") w.activeTurns={}
  return w
}

/**
 * PostgreSQL: transaction() always switches into the tenant RLS role, locks one
 * organization aggregate, then commits the full JSONB update atomically.
 * MemoryStore: isolated in-process test/local fallback, NOT durable on restart.
 */
export class AgenticWorkspace {
  constructor(private readonly store: Store) {}
  private async visit<T>(
    organizationId: string, write: boolean, fn: (value: AgenticWorkspaceData) => T,
  ): Promise<T> {
    const tenant = this.store.forTenant(organizationId)
    if (tenant.transaction) {
      return tenant.transaction(async (client) => {
        if (write) await client.query(
          "INSERT INTO agentic_workspaces(organization_id) VALUES($1) ON CONFLICT (organization_id) DO NOTHING",
          [organizationId],
        )
        const response = await client.query(
          "SELECT payload FROM agentic_workspaces WHERE organization_id=$1" + (write ? " FOR UPDATE" : ""),
          [organizationId],
        )
        const w = validRecord((response.rows[0]?.payload ?? blank()) as AgenticWorkspaceData)
        const result = fn(w)
        if (write) await client.query(
          "UPDATE agentic_workspaces SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE organization_id=$1",
          [organizationId, JSON.stringify(w)],
        )
        return result
      })
    }
    let map = caches.get(this.store)
    if (!map) { map = new Map(); caches.set(this.store,map) }
    const w = structuredClone(map.get(organizationId) ?? blank())
    const result = fn(w)
    if (write) map.set(organizationId, w)
    return result
  }
  /**
   * True when the organization already owns a workspace aggregate. Read-only and
   * inside the tenant transaction (RLS): used by the worker to skip organizations
   * without a workspace instead of joining tenant tables outside a tenant scope.
   */
  async hasWorkspace(organizationId: string): Promise<boolean> {
    const tenant = this.store.forTenant(organizationId)
    if (tenant.transaction) {
      return tenant.transaction(async (client) => {
        const response = await client.query(
          "SELECT 1 FROM agentic_workspaces WHERE organization_id=$1", [organizationId])
        return response.rows.length > 0
      })
    }
    return caches.get(this.store)?.has(organizationId) ?? false
  }
  listReports(org:string,actor:Actor) {
    return this.visit(org,false,w=>(w.reports??[]).filter(r=>canReadReport(actor,r)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
  }
  getReport(org:string,actor:Actor,id:string) {
    return this.visit(org,false,w=>{
      const r=w.reports?.find(x=>x.id===id&&canReadReport(actor,x))
      if(!r)throw new WorkspaceMissing()
      return r
    })
  }
  createReport(org:string,actor:Actor,scope:AgencyScope,input:ReportInput,data:Dataset,synthetic:boolean,at=now()) {
    if(!input.sections.every(s=>canSection(actor,s))||
      (scope==="*"? !actor.agencies.includes("*"):!scope.length||!scope.every(s=>actor.agencies.includes("*")||actor.agencies.includes(s))))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      w.reports??=[]
      if(w.reports.length>=100)throw new WorkspaceFull()
      const r=buildReport(org,actor,scope,input,data,w,at,synthetic)
      w.reports.unshift(r);return r
    })
  }
  deleteReport(org:string,actor:Actor,id:string) {
    return this.visit(org,true,w=>{
      const r=w.reports?.find(x=>x.id===id&&canReadReport(actor,x))
      if(!r)throw new WorkspaceMissing()
      if(r.email?.status==="sending")throw new WorkspaceConflict("Envoi en cours")
      w.reports=w.reports!.filter(x=>x.id!==id)
      return r.id
    })
  }
  listReportSchedules(org:string,actor:Actor) {
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,false,w=>w.reportSchedules??[])
  }
  saveReportSchedule(org:string,actor:Actor,input:ScheduleInput,id?:string,at=now()){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      w.reportSchedules??=[]
      const old=id?w.reportSchedules.find(s=>s.id===id):undefined
      if(id&&!old)throw new WorkspaceMissing()
      if(!old&&w.reportSchedules.length>=25)throw new WorkspaceFull()
      const r:ReportSchedule={...old,...input,id:old?.id??uuid(),createdBy:old?.createdBy??actor.id,
        createdAt:old?.createdAt??at,updatedAt:at}
      w.reportSchedules=old?w.reportSchedules.map(s=>s.id===id?r:s):[...w.reportSchedules,r]
      // Any pending attachment from an edited schedule must be re-authorized.
      if(old)for(const report of w.reports??[])if(report.scheduleId===id&&report.email?.status==="queued"){
        report.email.status="cancelled";report.email.code="SCHEDULE_CHANGED";report.email.updatedAt=at
      }
      return r
    })
  }
  pauseReportSchedule(org:string,actor:Actor,id:string,at=now()){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      const s=w.reportSchedules?.find(s=>s.id===id)
      if(!s)throw new WorkspaceMissing()
      s.enabled=false;s.updatedAt=at
      for(const r of w.reports??[])if(r.scheduleId===id&&r.email?.status==="queued"){
        r.email.status="cancelled";r.email.code="SCHEDULE_PAUSED";r.email.updatedAt=at
      }
      return s
    })
  }
  deleteReportSchedule(org:string,actor:Actor,id:string,at=now()){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      if(!w.reportSchedules?.some(s=>s.id===id))throw new WorkspaceMissing()
      w.reportSchedules=w.reportSchedules.filter(s=>s.id!==id)
      for(const r of w.reports??[])if(r.scheduleId===id&&r.email?.status==="queued"){
        r.email.status="cancelled";r.email.code="SCHEDULE_REMOVED";r.email.updatedAt=at
      }
      return id
    })
  }
  /** Only called by the synthetic-tenant worker; complete source period required. */
  runDueReports(org:string,data:Dataset,at=now()){
    return this.visit(org,true,w=>{
      let generated=0
      for(const s of w.reportSchedules??[]){
        if(!s.enabled)continue
        const slot=scheduleWindow(s.cadence,at)
        if(!slot||s.lastKey===slot.key)continue
        s.lastRunAt=at
        if(!agencyExists(data,s.agency)){s.lastStatus="agency_unavailable";continue}
        if(!data.metadata.asOf||data.metadata.asOf<slot.to||data.metadata.asOf>at.slice(0,10)){
          s.lastStatus="source_incomplete";continue
        }
        w.reports??=[]
        if(w.reports.length>=100){s.lastStatus="capacity_reached";continue}
        const actor:Actor={id:s.createdBy,role:"admin",agencies:["*"]}
        const r=buildReport(org,actor,s.agency==="all"?"*":[s.agency],{...s,from:slot.from,to:slot.to},data,w,at,true)
        r.scheduleId=s.id;r.scheduleKey=slot.key
        if(s.emailEnabled&&s.agency!=="all"){
          const quarantined=r.source.includes("Database/extractions")
          r.email={id:uuid(),status:quarantined?"cancelled":"queued",createdAt:at,updatedAt:at,...(quarantined?{code:"PSEUDONYMIZED_SOURCE_DENIED"}:{})}
        }
        w.reports.unshift(r);s.lastKey=slot.key;s.lastStatus="generated";generated++
      }
      return generated
    })
  }
  queueReportEmail(org:string,actor:Actor,id:string,at=now()){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      const r=w.reports?.find(r=>r.id===id&&canReadReport(actor,r))
      if(!r)throw new WorkspaceMissing()
      if(!r.synthetic||r.source.includes("Database/extractions")||r.scope==="*"||r.scope.length!==1||r.scope[0]!==r.agency||r.email)
        throw new WorkspaceConflict("Envoi réservé à un rapport sandbox mono-agence, sans tentative précédente")
      r.email={id:uuid(),status:"queued",createdAt:at,updatedAt:at}
      return r
    })
  }
  claimReportEmails(org:string,at=now()){
    return this.visit(org,true,w=>{
      const result:SavedReport[]=[]
      for(const r of w.reports??[]){
        const d=r.email
        if(!d)continue
        if(d.status==="sending"&&d.leaseUntil&&d.leaseUntil<=at){d.status="unknown";d.code="WORKER_LEASE_EXPIRED";d.updatedAt=at;delete d.leaseUntil}
        if(d.status!=="queued")continue
        if(Date.parse(at)-Date.parse(d.createdAt)>86400000||
          (r.scheduleId&&!w.reportSchedules?.some(s=>s.id===r.scheduleId&&s.enabled&&s.emailEnabled))){
          d.status="cancelled";d.code="EXPIRED_OR_DISABLED";d.updatedAt=at;continue
        }
        if(result.length>=10)continue
        d.status="sending";d.updatedAt=at;d.leaseUntil=new Date(Date.parse(at)+120000).toISOString();result.push(structuredClone(r))
      }
      return result
    })
  }
  completeReportEmail(org:string,id:string,emailId:string,result:{status:Exclude<DeliveryStatus,"queued"|"sending">;code:string},at=now()){
    return this.visit(org,true,w=>{
      const d=w.reports?.find(r=>r.id===id)?.email
      if(!d||d.id!==emailId||d.status!=="sending")return false
      d.status=result.status;d.code=result.code.slice(0,80);d.updatedAt=at;delete d.leaseUntil;return true
    })
  }
  updateLlmPolicy(org:string,actor:Actor,policy:LlmPolicy){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    if((policy.userDailyLimit!==null&&(!Number.isInteger(policy.userDailyLimit)||policy.userDailyLimit<1||policy.userDailyLimit>100))||
      (policy.organizationDailyLimit!==null&&(!Number.isInteger(policy.organizationDailyLimit)||policy.organizationDailyLimit<1||policy.organizationDailyLimit>10000))||
      policy.disabledAgents.some(k=>!AGENT_KEYS.includes(k))||new Set(policy.disabledAgents).size!==policy.disabledAgents.length)
      throw new WorkspaceConflict("Politique LLM invalide")
    return this.visit(org,true,w=>{w.llmPolicy=structuredClone(policy);return w.llmPolicy})
  }
  administration(org:string,actor:Actor){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,false,w=>({performance:performance(w,"*"),alertPolicy:effectivePolicy(w.alertPolicy),
      llmPolicy:w.llmPolicy??defaultLlmPolicy(),reports:w.reports?.length??0,schedules:w.reportSchedules?.length??0,
      quotaToday:w.llmQuota?.[now().slice(0,10)+":__organization__"]?.calls??0}))
  }
  exportReportConfiguration(org:string,actor:Actor){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,false,w=>({version:1 as const,alertPolicy:effectivePolicy(w.alertPolicy),llmPolicy:w.llmPolicy??defaultLlmPolicy(),
      schedules:(w.reportSchedules??[]).map(({title,agency,sections,cadence,enabled,emailEnabled})=>({title,agency,sections,cadence,enabled,emailEnabled}))}))
  }
  restoreReportConfiguration(org:string,actor:Actor,configuration:{alertPolicy:AlertPolicy;schedules:ScheduleInput[];llmPolicy?:LlmPolicy},at=now()){
    if(!isGlobalAdmin(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      w.alertPolicy=effectivePolicy({...configuration.alertPolicy,emailEnabled:false,whatsappEnabled:false})
      if(configuration.llmPolicy)w.llmPolicy=structuredClone(configuration.llmPolicy)
      w.reportSchedules=configuration.schedules.map(s=>({...s,enabled:false,emailEnabled:false,id:uuid(),createdBy:actor.id,createdAt:at,updatedAt:at}))
      for(const r of w.reports??[])if(r.email?.status==="queued"){r.email.status="cancelled";r.email.code="CONFIG_RESTORED";r.email.updatedAt=at}
      for(const d of w.alertDeliveries??[])if(d.status==="queued"){d.status="cancelled";d.code="CONFIG_RESTORED";d.updatedAt=at}
      return {schedules:w.reportSchedules.length,externalDeliveryEnabled:false}
    })
  }
  listMissions(org: string, actor: Actor) {
    return this.visit(org, false, (w) => w.missions
      .filter((m) => visibleMission(m,actor))
      .sort((a,b) => b.createdAt.localeCompare(a.createdAt)))
  }
  createMission(org: string, actor: Actor, input: {
    agency: string; agent: AgentKey; title: string; objective: string; dueAt?: string;
    from?:string;to?:string
  }) {
    if (!visibleAgency(input.agency,actor)) throw new WorkspaceForbidden()
    return this.visit(org, true, (w) => {
      if (w.missions.length >= 500) throw new WorkspaceFull()
      const at=now()
      const mission:WorkspaceMission={
        id:uuid(), agency:input.agency, agent:input.agent,
        title:input.title, objective:input.objective,from:input.from,to:input.to,
        createdBy:actor.id, status:"draft", dueAt:input.dueAt ?? null,
        version:1, createdAt:at, updatedAt:at, lastRun:null,
        steps:createSteps(at,actor.id),
      }
      w.missions.unshift(mission)
      note(w,"mission.created:"+mission.id,input.agency,"user",actor.id,
        "mission","Mission enregistrée",mission.title,mission.id)
      return mission
    })
  }
  createDataScienceMission(org:string,actor:Actor,input:{
    agency:string;agent:AgentKey;title:string;objective:string;from?:string;to?:string;origin:DataScienceOrigin
  }){
    if(!visibleAgency(input.agency,actor)||input.agency==="all"||input.origin.selection.agency!==input.agency)throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      const existing=w.missions.find(m=>m.createdBy===actor.id&&m.agency===input.agency&&m.status!=="cancelled"&&
        m.dataScienceOrigin?.recommendationId===input.origin.recommendationId)
      if(existing)return {mission:existing,created:false}
      if(w.missions.length>=500)throw new WorkspaceFull()
      const at=now()
      const mission:WorkspaceMission={
        id:uuid(),agency:input.agency,agent:input.agent,title:input.title,objective:input.objective,
        from:input.from,to:input.to,createdBy:actor.id,status:"draft",dueAt:null,version:1,
        createdAt:at,updatedAt:at,lastRun:null,steps:createSteps(at,actor.id),dataScienceOrigin:input.origin,
      }
      w.missions.unshift(mission)
      note(w,"mission.created:"+mission.id,input.agency,"user",actor.id,"mission","Mission Data Science enregistrée",mission.title,mission.id)
      return {mission,created:true}
    })
  }
  cancelMission(org:string,actor:Actor,id:string,expectedVersion:number,reason:string) {
    return this.visit(org,true,w=>{
      const mission=w.missions.find(m=>m.id===id&&visibleMission(m,actor))
      if(!mission)throw new WorkspaceMissing()
      if(mission.createdBy!==actor.id&&actor.role!=="admin")
        throw new WorkspaceForbidden("Seul le créateur ou un admin peut annuler cette mission")
      if(mission.version!==expectedVersion ||
          !["draft","in_progress","awaiting_approval"].includes(mission.status))
        throw new WorkspaceConflict("Mission déjà traitée ou version modifiée")
      const at=now()
      mission.status="cancelled";mission.version++;mission.updatedAt=at
      if(mission.execution){
        mission.execution.status="cancelled"
        mission.execution.leaseUntil=null;mission.execution.updatedAt=at
      }
      mission.steps ??=createSteps(mission.createdAt,mission.createdBy)
      for(const part of mission.steps)
        if(part.status!=="completed"){
          part.status="blocked";part.completedAt=null;part.completedBy=null
        }
      for(const approval of w.approvals){
        if(approval.missionId!==id||approval.status!=="pending")continue
        approval.status="rejected";approval.version++
        approval.reviewedAt=at;approval.reviewedBy=actor.id
        approval.comment="Annulation de mission : "+reason.slice(0,400)
      }
      note(w,"mission.cancelled:"+id,mission.agency,"user",
        mission.createdBy,"mission","Mission annulée",reason.slice(0,200),id)
      return mission
    })
  }
  getMission(org: string, actor: Actor, id: string) {
    return this.visit(org,false,(w)=>{
      const m=w.missions.find((x)=>x.id===id && visibleMission(x,actor))
      if (!m) throw new WorkspaceMissing()
      return m
    })
  }
  /**
   * A durable four-tool checkpointed runner. The lease prevents two workers
   * from executing the same mission concurrently; after expiry the exact same
   * dataset fingerprint is required to resume its unfinished steps.
   */
  beginExecution(org:string,actor:Actor,id:string,expectedVersion:number,input:{
    source:string;asOf:string;sourceFingerprint:string;
    tools:Array<{id:string;agent:Exclude<AgentKey,"director">;tool:string}>
  },at=now()) {
    return this.visit(org,true,(w)=>{
      const mission=w.missions.find(m=>m.id===id&&visibleMission(m,actor))
      if(!mission)throw new WorkspaceMissing()
      if(mission.version!==expectedVersion ||
          !["draft","in_progress"].includes(mission.status))
        throw new WorkspaceConflict("Version de mission modifiée ou déjà terminée")
      if(input.tools.length<1||input.tools.length>4 ||
          new Set(input.tools.map(t=>t.id)).size!==input.tools.length)
        throw new WorkspaceConflict("Plan d'outils invalide ou hors budget")
      const previous=mission.execution
      if(previous){
        if(previous.status==="completed")throw new WorkspaceConflict("Mission déjà terminée")
        if(previous.sourceFingerprint!==input.sourceFingerprint ||
           previous.asOf!==input.asOf || previous.source!==input.source)
          throw new WorkspaceConflict("Source modifiée : créer un nouveau dossier pour éviter de réutiliser des preuves obsolètes")
        if(previous.status==="running"&&previous.leaseUntil&&previous.leaseUntil>at)
          throw new WorkspaceConflict("Analyse déjà en cours")
        if(previous.steps.length!==input.tools.length ||
           previous.steps.some((step,index)=>step.agent!==input.tools[index].agent||
             step.id!==input.tools[index].id||step.tool!==input.tools[index].tool))
          throw new WorkspaceConflict("Plan modifié depuis la dernière exécution")
        previous.status="running"
        previous.id=uuid() // invalidate any stale worker lease before retry
        previous.leaseUntil=new Date(Date.parse(at)+120000).toISOString()
        previous.updatedAt=at;previous.attempts++
        mission.status="in_progress";mission.updatedAt=at
        return {mission,execution:previous,resumed:true}
      }
      const execution:MissionExecution={
        id:uuid(),status:"running",sourceFingerprint:input.sourceFingerprint,
        source:input.source,asOf:input.asOf,startedAt:at,updatedAt:at,
        completedAt:null,leaseUntil:new Date(Date.parse(at)+120000).toISOString(),
        attempts:1,maxToolCalls:4,
        steps:input.tools.map(t=>({id:t.id,agent:t.agent,tool:t.tool,
          status:"pending",findings:0,facts:[],warnings:[],
          attemptedAt:null,completedAt:null,errorCode:null})),
      }
      mission.execution=execution;mission.status="in_progress";mission.updatedAt=at
      return {mission,execution,resumed:false}
    })
  }
  checkpointExecution(org:string,actor:Actor,id:string,executionId:string,
    stepId:string,output:{
      status:"completed"|"no_data"|"failed";findings:number
      facts?:MissionToolFact[];warnings?:string[];errorCode?:string
    },at=now()) {
    return this.visit(org,true,(w)=>{
      const mission=w.missions.find(m=>m.id===id&&visibleMission(m,actor))
      if(!mission)throw new WorkspaceMissing()
      const execution=mission.execution
      if(!execution||execution.id!==executionId||execution.status!=="running")
        throw new WorkspaceConflict("Session d'exécution expirée ou différente")
      const step=execution.steps.find(s=>s.id===stepId)
      if(!step||!["pending","failed"].includes(step.status))
        throw new WorkspaceConflict("Étape inconnue ou déjà terminée")
      step.status=output.status
      step.findings=Math.max(0,output.findings)
      step.facts=(output.facts??[]).slice(0,10).map(f=>({
        title:f.title.slice(0,150),explanation:f.explanation.slice(0,850),
        actionType:f.actionType.slice(0,100),evidence:f.evidence.slice(0,15),
        ...(typeof f.score==="number"?{score:f.score}:{}),
      }))
      step.warnings=(output.warnings??[]).slice(0,8).map(w=>w.slice(0,250))
      step.errorCode=output.errorCode??null;step.attemptedAt=at
      step.completedAt=output.status==="failed"?null:at
      execution.updatedAt=at
      return {step,execution}
    })
  }
  pauseExecution(org:string,actor:Actor,id:string,executionId:string,at=now()){
    return this.visit(org,true,(w)=>{
      const mission=w.missions.find(m=>m.id===id&&visibleMission(m,actor))
      if(!mission)throw new WorkspaceMissing()
      if(!mission.execution||mission.execution.id!==executionId||
        mission.execution.status!=="running")throw new WorkspaceConflict()
      mission.execution.status="partial";mission.execution.leaseUntil=null
      mission.execution.updatedAt=at;mission.status="in_progress";mission.updatedAt=at
      note(w,"mission.partial:"+id+":"+mission.execution.attempts,mission.agency,
        "user",mission.createdBy,"mission","Analyse partielle",
        "Au moins une étape a échoué. Reprenez la mission : seules les étapes incomplètes seront relancées.",id)
      return mission
    })
  }

  submitRun(org: string, actor: Actor, id: string, expectedVersion:number, report: {
    asOf: string; source: string; summary: string; findings: number
    evidence: string[]; actionType?: string; trace?: ExecutionTrace
    prediction?: {status:string;modelVersion:string;month:string|null;revenueTnd:number|null;wape:number|null}
  }, executionId?:string) {
    return this.visit(org,true,(w)=>{
      const mission=w.missions.find((m)=>m.id===id && visibleMission(m,actor))
      if (!mission) throw new WorkspaceMissing()
      if (mission.version!==expectedVersion || !["draft","in_progress"].includes(mission.status))
        throw new WorkspaceConflict("Mission modifiée ou déjà soumise")
      if(executionId){
        const execution=mission.execution
        if(!execution||execution.id!==executionId||execution.status!=="running"||
          execution.steps.some(s=>s.status!=="completed"&&s.status!=="no_data"))
          throw new WorkspaceConflict("Des étapes n'ont pas été exécutées ou la session a expiré")
        execution.status="completed";execution.completedAt=now()
        execution.updatedAt=execution.completedAt;execution.leaseUntil=null
      }
      mission.version++; mission.updatedAt=now()
      mission.lastRun={asOf:report.asOf,source:report.source,summary:report.summary,
        findings:report.findings,evidence:report.evidence.slice(0,25),
        ...(report.trace?{trace:report.trace}:{}),
        ...(report.prediction ? {prediction:report.prediction} : {})}
      step(mission,"analysis","completed",actor.id)
      step(mission,"approval",report.findings>0?"active":"blocked")
      step(mission,"handoff",report.findings>0?"pending":"blocked")
      mission.status=report.findings>0?"awaiting_approval":"reviewed"
      const createdAt=now()
      const proposalHash=hash({
        org,missionId:id,agency:mission.agency,agent:mission.agent,
        source:report.source,asOf:report.asOf,
        summary:report.summary,evidence:report.evidence.slice(0,25),
        actionType:report.actionType||"review_findings",
      })
      const approval=report.findings>0 ? {
        id:uuid(), missionId:id, agency:mission.agency, agent:mission.agent,
        from:mission.from,to:mission.to,
        requestedBy:actor.id, actionType:report.actionType||"review_findings",
        summary:report.summary, evidence:report.evidence.slice(0,25),
        status:"pending" as const, version:1, createdAt,
        expiresAt:new Date(Date.parse(createdAt)+72*3600*1000).toISOString(),
        proposalHash,
        reviewedAt:null, reviewedBy:null, comment:null,
      } : null
      if(approval){
        w.approvals.unshift(approval)
        note(w,"approval.requested:"+approval.id,mission.agency,"reviewer",null,"approval",
          "Approbation requise",mission.title,id)
      } else {
        note(w,"mission.completed:"+id+":"+mission.version,mission.agency,"user",
          actor.id,"mission","Analyse terminée sans constat",mission.title,id)
      }
      return {mission,approval}
    })
  }
  listApprovals(org:string,actor:Actor) {
    if (!reviewer(actor)) throw new WorkspaceForbidden()
    return this.visit(org,false,(w)=>w.approvals
      .filter((a)=>visibleAgency(a.agency,actor))
      .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
  }
  reviewApproval(org:string,actor:Actor,id:string,
    expectedVersion:number,decision:"approved"|"rejected",comment:string,
    currentSource?:{source:string;asOf:string}) {
    if (!reviewer(actor)) throw new WorkspaceForbidden()
    return this.visit(org,true,(w)=>{
      const a=w.approvals.find((item)=>item.id===id && visibleAgency(item.agency,actor))
      if (!a) throw new WorkspaceMissing()
      if (a.requestedBy===actor.id) throw new WorkspaceForbidden("Separation des tâches : le demandeur ne peut approuver sa propre recommandation")
      if (a.status!=="pending" || a.version!==expectedVersion)
        throw new WorkspaceConflict("Décision déjà traitée ou version modifiée")
      const mission=w.missions.find((m)=>m.id===a.missionId)
      if(decision==="approved"){
        if(!mission?.lastRun)throw new WorkspaceConflict("Analyse absente ou non vérifiable")
        if(!a.expiresAt||a.expiresAt<now())
          throw new WorkspaceConflict("Approbation expirée : ouvrir une nouvelle mission")
        if(currentSource&&
          (currentSource.source!==mission.lastRun.source||
            currentSource.asOf!==mission.lastRun.asOf))
          throw new WorkspaceConflict("Source ERP modifiée : revue et calculs à renouveler")
        const expectedHash=hash({
          org,missionId:a.missionId,agency:a.agency,agent:a.agent,
          source:mission.lastRun.source,asOf:mission.lastRun.asOf,
          summary:a.summary,evidence:a.evidence,
          actionType:a.actionType,
        })
        if(a.proposalHash!==expectedHash)
          throw new WorkspaceConflict("Empreinte de proposition invalide : réapprobation impossible")
      }
      a.status=decision;a.version++;a.reviewedAt=now();a.reviewedBy=actor.id;a.comment=comment
      if(mission){
        mission.status=decision==="approved"?"reviewed":"draft"
        mission.version++;mission.updatedAt=now()
        step(mission,"approval",decision==="approved"?"completed":"blocked",actor.id)
        step(mission,"handoff",decision==="approved"?"completed":"blocked",actor.id)
        if(decision==="approved"&&!w.actions.some(x=>x.approvalId===a.id)){
          w.actions.unshift({
            id:uuid(),approvalId:a.id,missionId:mission.id,
            agency:a.agency,agent:a.agent,actionType:a.actionType,
            summary:a.summary,evidence:[...a.evidence],
            source:mission.lastRun?.source??"Source indisponible",
            asOf:mission.lastRun?.asOf??"",
            preparedBy:a.requestedBy,approvedBy:actor.id,createdAt:now(),
            status:"approved_for_manual_handoff",erpWriteExecuted:false,
            from:mission.from,to:mission.to,
            proposalHash:a.proposalHash,
            idempotencyKey:hash({org,approvalId:a.id,proposalHash:a.proposalHash}),
            approvedUntil:a.expiresAt,
          })
          note(w,"action.prepared:"+a.id,a.agency,"user",a.requestedBy,"review",
            "Dossier d'action approuvé",mission.title+" · prêt pour transmission MANUELLE",mission.id)
        }
      }
      note(w,"approval.reviewed:"+a.id, a.agency,"user",a.requestedBy,"review",
        decision==="approved"?"Recommandation validée (sans exécution ERP)":"Recommandation refusée",
        mission?.title??a.summary,a.missionId)
      return a
    })
  }

  listActions(org:string,actor:Actor) {
    return this.visit(org,false,(w)=>w.actions.filter(a=>
      visibleAgency(a.agency,actor) &&
      (reviewer(actor)||w.missions.some(m=>m.id===a.missionId && m.createdBy===actor.id)))
      .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
  }
  getApprovedAction(org:string,actor:Actor,id:string) {
    return this.visit(org,false,(w)=>{
      const action=w.actions.find(a=>a.id===id && visibleAgency(a.agency,actor) &&
        (reviewer(actor)||w.missions.some(m=>m.id===a.missionId && m.createdBy===actor.id)))
      if(!action)throw new WorkspaceMissing()
      if(!action.approvedUntil||action.approvedUntil<now())
        throw new WorkspaceConflict("Dossier approuvé expiré : nouvelle revue nécessaire")
      return action
    })
  }
  getAlertPolicy(org:string,actor:Actor){
    if(!reviewer(actor))throw new WorkspaceForbidden()
    return this.visit(org,false,w=>effectivePolicy(w.alertPolicy))
  }
  updateAlertPolicy(org:string,actor:Actor,policy:AlertPolicy){
    if(actor.role!=="admin")throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      if(!Number.isFinite(policy.revenueDeclinePercent)||
        policy.revenueDeclinePercent<5||policy.revenueDeclinePercent>90||
        !Number.isFinite(policy.overdueTnd)||policy.overdueTnd<0||
        policy.overdueTnd>100_000_000||
        !Number.isInteger(policy.cooldownDays)||policy.cooldownDays<0||
        policy.cooldownDays>90)throw new WorkspaceConflict("Seuils d'alerte non valides")
      const merged=effectivePolicy({...w.alertPolicy,...policy})
      if(!Number.isInteger(merged.inactiveDays)||merged.inactiveDays<30||merged.inactiveDays>365||
        !Number.isFinite(merged.importantCustomerMinTnd)||merged.importantCustomerMinTnd<0||merged.importantCustomerMinTnd>100_000_000||
        !Number.isFinite(merged.lowMarginPercent)||merged.lowMarginPercent<0||merged.lowMarginPercent>50)
        throw new WorkspaceConflict("Seuils clients ou marge non valides")
      w.alertPolicy=merged
      return w.alertPolicy
    })
  }
  listSignals(org:string,actor:Actor) {
    if(!reviewer(actor))throw new WorkspaceForbidden()
    return this.visit(org,false,(w)=>w.signals.filter(s=>visibleAgency(s.agency,actor))
      .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(signal=>{
        const m=w.missions.find(m=>m.id===signal.missionId&&visibleMission(m,actor))
        const a=m&&w.approvals.find(a=>a.missionId===m.id)
        const action=m&&w.actions.find(a=>a.missionId===m.id)
        return {...signal,
          mission:m?{id:m.id,status:m.status,version:m.version,createdBy:m.createdBy,title:m.title,
            summary:m.lastRun?.summary??null,findings:m.lastRun?.findings??null}:null,
          approval:a?{id:a.id,status:a.status,version:a.version,requestedBy:a.requestedBy,expiresAt:a.expiresAt,comment:a.comment}:null,
          action:action?{id:action.id,approvedUntil:action.approvedUntil,status:action.status}:null,
          deliveries:(w.alertDeliveries??[]).filter(d=>d.signalId===signal.id),
        }
      }))
  }
  acknowledgeSignal(org:string,actor:Actor,id:string) {
    if(!reviewer(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,(w)=>{
      const signal=w.signals.find(s=>s.id===id && visibleAgency(s.agency,actor))
      if(!signal)throw new WorkspaceMissing()
      if(!signal.acknowledgedAt){
        signal.acknowledgedAt=now();signal.acknowledgedBy=actor.id
      }
      return signal
    })
  }
  /** Convert a server-owned, still-current alert into one draft, atomically. */
  createAlertMission(org:string,actor:Actor,id:string,data:Dataset,at=now()){
    if(!reviewer(actor))throw new WorkspaceForbidden()
    return this.visit(org,true,w=>{
      const signal=w.signals.find(s=>s.id===id&&visibleAgency(s.agency,actor))
      if(!signal)throw new WorkspaceMissing()
      const existing=w.missions.find(m=>m.alertOrigin?.signalId===signal.id)
      if(existing&&visibleMission(existing,actor))return {mission:existing,created:false}
      if(signal.supersededAt||!signal.candidate||!signal.fingerprint||!signal.policy||
        !alertSourceFresh(data,at)||signal.fingerprint!==alertFingerprint(data,signal.agency))
        throw new WorkspaceConflict("Alerte obsolète ou non reconfirmée : actualisez les sources")
      const candidate=evaluateAgencyAlerts(data,signal.agency,signal.policy).find(c=>c.kind===signal.kind)
      if(!candidate||candidate.agent!==signal.candidate.agent||factKey(candidate.fact)!==factKey(signal.candidate.fact))
        throw new WorkspaceConflict("Constat d'alerte devenu indisponible")
      if(w.missions.length>=500)throw new WorkspaceFull()
      const origin:AlertOrigin={version:"alert-handoff-v1",signalId:signal.id,kind:signal.kind,source:signal.source,
        asOf:signal.asOf,fingerprint:signal.fingerprint,policy:signal.policy,fact:candidate.fact}
      const mission:WorkspaceMission={id:uuid(),agency:signal.agency,agent:candidate.agent,title:candidate.fact.title,
        objective:candidate.fact.explanation,to:signal.asOf,createdBy:actor.id,status:"draft",dueAt:null,version:1,
        createdAt:at,updatedAt:at,lastRun:null,steps:createSteps(at,actor.id),alertOrigin:origin}
      w.missions.unshift(mission)
      signal.missionId=mission.id
      note(w,"mission.created:"+mission.id,mission.agency,"user",actor.id,"mission","Mission créée depuis une alerte",mission.title,mission.id)
      return {mission,created:true}
    })
  }
  /**
   * Daily proactive scanner with same-day refresh, cooldown for notifications,
   * evidence and tenant/agency isolation. Unconfirmed is NOT proven resolved.
   */
  scanSignals(org:string,data:Dataset,at=now(),scope:"*"|string[]="*") {
    return this.visit(org,true,w=>{
      const policy=effectivePolicy(w.alertPolicy)
      if(!policy.enabled)return {created:0,reason:"disabled" as const}
      if(!alertSourceFresh(data,at))return {created:0,reason:"stale_source" as const}
      const asOf=data.metadata.asOf
      const agencies=new Set([...data.sales.map(r=>r.agency),...data.receivables.map(r=>r.agency),
        ...data.inventory.map(r=>r.agency)].filter(a=>a!=="all"&&(scope==="*"||scope.includes(a))))
      let created=0,updated=0,notified=0
      w.alertDeliveries??=[]
      for(const agency of agencies){
        const fingerprint=alertFingerprint(data,agency)
        const candidates=evaluateAgencyAlerts(data,agency,policy)
        const active=new Set(candidates.map(c=>c.kind))
        for(const old of w.signals)if(old.agency===agency&&!old.supersededAt&&!old.missionId&&
          !active.has(old.kind)){old.supersededAt=at;updated++}
        for(const candidate of candidates){
          const {kind,severity,fact}=candidate
          const key=hash({kind,agency,asOf,source:data.metadata.source,fact:factKey(fact)})
          const same=w.signals.find(s=>s.key===key&&!s.supersededAt)
          if(same&&!same.missionId){
            if(same.fingerprint!==fingerprint){same.fingerprint=fingerprint;same.policy=policy;same.lastSeenAt=at;updated++}
            continue
          }
          if(same?.missionId&&same.fingerprint===fingerprint)continue
          // Refresh an unlinked same-day alert rather than creating noisy duplicate records.
          const previous=w.signals.find(s=>s.agency===agency&&s.kind===kind&&s.asOf===asOf&&
            s.source===data.metadata.source&&!s.missionId&&!s.supersededAt)
          if(previous){
            Object.assign(previous,{key,severity,title:fact.title,explanation:fact.explanation,evidence:fact.evidence,
              candidate,fingerprint,policy,lastSeenAt:at,acknowledgedAt:null,acknowledgedBy:null})
            updated++;continue
          }
          const recent=policy.cooldownDays>0&&w.signals.some(s=>s.agency===agency&&s.kind===kind&&
            Date.parse(at)-Date.parse(s.createdAt)<policy.cooldownDays*86400000)
          // Keep history; if same facts have an older linked mission, new source needs a new review.
          const signal:WorkspaceSignal={id:uuid(),key,agency,kind,severity,title:fact.title,explanation:fact.explanation,
            source:data.metadata.source,asOf,evidence:fact.evidence,createdAt:at,lastSeenAt:at,
            acknowledgedAt:null,acknowledgedBy:null,candidate,fingerprint,policy}
          w.signals.unshift(signal);created++
          if(!recent){
            note(w,"proactive:"+signal.id,agency,"reviewer",null,"signal",fact.title,
              fact.explanation+" · source arrêtée "+asOf,null)
            notified++
            for(const channel of ALERT_CHANNELS){
              if(!(channel==="email"?policy.emailEnabled:policy.whatsappEnabled))continue
              if(w.alertDeliveries.length>=1500)break
              w.alertDeliveries.unshift({id:hash({signalId:signal.id,channel}),signalId:signal.id,agency,channel,
                status:"queued",createdAt:at,updatedAt:at})
            }
          }
        }
      }
      if(w.signals.length>1000)w.signals.length=1000
      // Preserve recent final delivery records; never silently remove a queued or sending record.
      w.alertDeliveries=w.alertDeliveries.filter(d=>["queued","sending"].includes(d.status)||Date.parse(at)-Date.parse(d.updatedAt)<=90*86400000)
      return {created,updated,notified,reason:"scanned" as const}
    })
  }
  /** Durable outbox claim. No retry after ambiguous transport result. */
  claimAlertDeliveries(org:string,at=now(),limit=10){
    return this.visit(org,true,w=>{
      const p=effectivePolicy(w.alertPolicy),claimed:AlertDelivery[]=[]
      for(const d of w.alertDeliveries??[]){
        if(d.status==="sending"&&d.leaseUntil&&d.leaseUntil<=at){
          d.status="unknown";d.code="WORKER_LEASE_EXPIRED";d.updatedAt=at;delete d.leaseUntil
        }
        if(d.status!=="queued")continue
        const signal=w.signals.find(s=>s.id===d.signalId)
        if(!p.enabled||!(d.channel==="email"?p.emailEnabled:p.whatsappEnabled)||!signal||signal.supersededAt||
          signal.acknowledgedAt||signal.missionId||Date.parse(at)-Date.parse(d.createdAt)>24*3600000){
          d.status="cancelled";d.code="ALERT_NO_LONGER_PENDING";d.updatedAt=at;continue
        }
        if(claimed.length>=Math.min(20,Math.max(1,limit)))continue
        d.status="sending";d.leaseUntil=new Date(Date.parse(at)+120000).toISOString();d.updatedAt=at
        claimed.push({...d})
      }
      return claimed
    })
  }
  completeAlertDelivery(org:string,id:string,result:{status:Exclude<DeliveryStatus,"queued"|"sending">;code:string},at=now()){
    return this.visit(org,true,w=>{
      const d=w.alertDeliveries?.find(d=>d.id===id&&d.status==="sending")
      if(!d)return false
      d.status=result.status;d.code=result.code.slice(0,80);d.updatedAt=at;delete d.leaseUntil
      return true
    })
  }
  listNotifications(org:string,actor:Actor) {
    return this.visit(org,false,(w)=>w.notifications.filter((n)=>visibleNotification(n,actor))
      .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
  }
  markNotificationRead(org:string,actor:Actor,id:string) {
    return this.visit(org,true,(w)=>{
      const item=w.notifications.find((n)=>n.id===id && visibleNotification(n,actor))
      if(!item) throw new WorkspaceMissing()
      if(!item.readBy.includes(actor.id)) item.readBy.push(actor.id)
      return item
    })
  }
  listChat(org:string,actor:Actor,agent:AgentKey,agency:string,period:{from?:string;to?:string}={}) {
    if (agency!=="all" && !visibleAgency(agency,actor)) throw new WorkspaceForbidden()
    return this.visit(org,false,(w)=>w.messages.filter((m)=>
      m.userId===actor.id && m.agent===agent && m.agency===agency&&
      m.from===period.from&&m.to===period.to).slice(-30))
  }
  releaseLlmTurn(org:string,actor:Actor,turnId:string){
    return this.visit(org,true,w=>{
      const key=actor.id+":"+turnId
      if(w.activeTurns)delete w.activeTurns[key]
    })
  }
  pruneChat(org:string,at=now(),retentionDays=90){
    return this.visit(org,true,w=>{
      const cutoff=new Date(Date.parse(at)-retentionDays*86400000).toISOString()
      const before=w.messages.length
      w.messages=w.messages.filter(m=>m.createdAt>=cutoff)
      for(const [key,value] of Object.entries(w.activeTurns??{}))
        if(value.expiresAt<at)delete w.activeTurns![key]
      return before-w.messages.length
    })
  }
  saveChat(org:string,actor:Actor,agent:AgentKey,agency:string,turnId:string,
    question:string,answer:string,sources:string[],model:string,usage?:WorkspaceMessage["usage"],
    period:{from?:string;to?:string}={}) {
    if(agency!=="all" && !visibleAgency(agency,actor)) throw new WorkspaceForbidden()
    return this.visit(org,true,(w)=>{
      const existing=w.messages.find((m)=>m.turnId===turnId&&m.role==="assistant"&&m.userId===actor.id)
      if(existing){
        const user=w.messages.find(m=>m.turnId===turnId&&m.role==="user"&&m.userId===actor.id)
        if(existing.agent!==agent||existing.agency!==agency||user?.content!==question||
          existing.from!==period.from||existing.to!==period.to)
          throw new WorkspaceConflict("Identifiant de conversation déjà utilisé pour un autre contenu")
        return existing
      }
      const createdAt=now()
      w.messages.push({
        id:uuid(),turnId,userId:actor.id,agency,from:period.from,to:period.to,agent,role:"user",
        content:question,sources:[],model:null,createdAt,
      })
      const assistant:WorkspaceMessage={
        id:uuid(),turnId,userId:actor.id,agency,from:period.from,to:period.to,agent,role:"assistant",
        content:answer,sources:sources.slice(0,40),model,createdAt:now(),
        ...(usage?{usage}:{}),
      }
      w.messages.push(assistant)
      if(w.activeTurns)delete w.activeTurns[actor.id+":"+turnId]
      if(w.messages.length>3000)w.messages.splice(0,w.messages.length-3000)
      return assistant
    })
  }
  /**
   * AG-04: gives back the quota unit reserved for a provider call that produced
   * no answer (timeout, rate limit, insufficient credit, refusal, other failure).
   * The failed attempt is counted apart, with the same daily ceiling as the quota
   * (see reserveLlmCall), so a faulty provider still cannot be hammered. `at` must
   * be the instant passed to reserveLlmCall, so that the same day is credited.
   */
  refundLlmCall(org:string,actor:Actor,turnId:string|null,at=now()){
    return this.visit(org,true,w=>{
      const date=at.slice(0,10)
      w.llmQuota ??={};w.llmFailures ??={}
      const key=date+":"+actor.id,orgKey=date+":__organization__"
      for(const k of [key,orgKey]){
        const entry=w.llmQuota[k]
        if(entry&&entry.calls>0)entry.calls-=1
      }
      for(const k of [key,orgKey])
        w.llmFailures[k]={date,calls:(w.llmFailures[k]?.calls??0)+1}
      for(const k of Object.keys(w.llmFailures))
        if(k.slice(0,10)<date)delete w.llmFailures[k]
      if(turnId&&w.activeTurns)delete w.activeTurns[actor.id+":"+turnId]
      return {callsToday:w.llmQuota[key]?.calls??0,
        organizationCallsToday:w.llmQuota[orgKey]?.calls??0,
        failedCallsToday:w.llmFailures[key].calls,
        organizationFailedCallsToday:w.llmFailures[orgKey].calls}
    })
  }
  /**
   * Atomic server-side call quota: prevents runaway model loops, including
   * concurrent requests. `callsToday` counts provider calls that were answered
   * (or are in flight); a failed call is refunded by refundLlmCall and counted in
   * `failedCallsToday`, which has its own ceiling. Not an estimate of cost.
   */
  getLlmUsage(org:string,actor:Actor,at=now()){
    return this.visit(org,false,(w)=>{
      const date=at.slice(0,10)
      const replies=w.messages.filter(m=>m.userId===actor.id&&m.role==="assistant"&&m.createdAt.startsWith(date))
      // Neither the rule router nor the factual answer given when the model is
      // unavailable (factual-answer.ts) is a model reply.
      const llmReplies=replies.filter(m=>m.model!=="rules-engine-v1"&&m.model!=="facts-fallback-v1")
      const measured=llmReplies.filter(m=>m.usage?.totalTokens!=null)
      return {
        date,callsToday:w.llmQuota?.[date+":"+actor.id]?.calls??0,
        userDailyPolicyLimit:w.llmPolicy?.userDailyLimit??null,
        organizationCallsToday:w.llmQuota?.[date+":__organization__"]?.calls??0,
        failedCallsToday:w.llmFailures?.[date+":"+actor.id]?.calls??0,
        organizationFailedCallsToday:w.llmFailures?.[date+":__organization__"]?.calls??0,
        successfulReplies:llmReplies.length,
        deterministicReplies:replies.length-llmReplies.length,
        measuredReplies:measured.length,
        promptTokensMeasured:measured.reduce((n,m)=>n+(m.usage?.promptTokens??0),0),
        completionTokensMeasured:measured.reduce((n,m)=>n+(m.usage?.completionTokens??0),0),
        totalTokensMeasured:measured.reduce((n,m)=>n+(m.usage?.totalTokens??0),0),
        unreportedReplies:llmReplies.length-measured.length,
        measurement:"actual_if_provided_else_unknown" as const,
      }
    })
  }
  reserveLlmCall(org:string,actor:Actor,dailyLimit:number,at=now(),
    tenantDailyLimit=250,turn?:{turnId:string;agent:AgentKey;agency:string;question:string}) {
    return this.visit(org,true,(w)=>{
      const date=at.slice(0,10)
      w.llmQuota ??={};w.activeTurns ??={}
      const key=date+":"+actor.id
      const orgKey=date+":__organization__"
      const previous=w.llmQuota[key]?.calls??0
      const orgPrevious=w.llmQuota[orgKey]?.calls??0
      const policy=w.llmPolicy??defaultLlmPolicy()
      if(turn&&policy.disabledAgents.includes(turn.agent))throw new WorkspaceForbidden("Conversations LLM désactivées pour cet agent")
      dailyLimit=Math.min(dailyLimit,policy.userDailyLimit??dailyLimit)
      tenantDailyLimit=Math.min(tenantDailyLimit,policy.organizationDailyLimit??tenantDailyLimit)
      if(previous>=dailyLimit)throw new WorkspaceBudgetExceeded("Quota quotidien utilisateur de conversations IA atteint")
      if(orgPrevious>=tenantDailyLimit)throw new WorkspaceBudgetExceeded("Quota quotidien organisation de conversations IA atteint")
      // AG-04: failed calls are not charged, but they are capped at the same level.
      if((w.llmFailures?.[key]?.calls??0)>=dailyLimit)
        throw new WorkspaceBudgetExceeded("Trop d'appels au modèle ont échoué aujourd'hui pour cet utilisateur ; réessayez demain ou contactez un administrateur")
      if((w.llmFailures?.[orgKey]?.calls??0)>=tenantDailyLimit)
        throw new WorkspaceBudgetExceeded("Trop d'appels au modèle ont échoué aujourd'hui pour cette organisation ; un administrateur doit vérifier le fournisseur")
      if(turn){
        const turnKey=actor.id+":"+turn.turnId
        const existing=w.activeTurns[turnKey]
        if(existing&&existing.expiresAt>at)
          throw new WorkspaceConflict("Une réponse existe déjà pour ce tour et est en cours")
        w.activeTurns[turnKey]={
          expiresAt:new Date(Date.parse(at)+30000).toISOString(),
          agent:turn.agent,agency:turn.agency,questionHash:hash(turn.question),
        }
      }
      w.llmQuota[key]={date,calls:previous+1}
      w.llmQuota[orgKey]={date,calls:orgPrevious+1}
      for(const k of Object.keys(w.llmQuota))
        if(k.slice(0,10)<date)delete w.llmQuota[k]
      return {callsToday:previous+1,dailyLimit,
        organizationCallsToday:orgPrevious+1,organizationDailyLimit:tenantDailyLimit}
    })
  }
  getTurn(org:string,actor:Actor,agent:AgentKey,agency:string,turnId:string,question?:string,
    period:{from?:string;to?:string}={}) {
    return this.visit(org,false,w=>{
      const assistant=w.messages.find(m=>m.turnId===turnId&&m.userId===actor.id&&
        m.agent===agent&&m.agency===agency&&m.role==="assistant")
      if(assistant&&(assistant.from!==period.from||assistant.to!==period.to))
        throw new WorkspaceConflict("Tour déjà associé à une autre période")
      if(assistant&&question!==undefined){
        const user=w.messages.find(m=>m.turnId===turnId&&m.userId===actor.id&&
          m.agent===agent&&m.agency===agency&&m.role==="user"&&
          m.from===period.from&&m.to===period.to)
        if(!user||user.content!==question)throw new WorkspaceConflict("Tour de conversation réutilisé avec une question différente")
      }
      return assistant
    })
  }
  /**
   * Worker process: due reminders are deduplicated by mission and calendar date.
   * This does not invoke an ERP action or dispatch email/push.
   */
  scanDue(org:string, at = now()) {
    return this.visit(org,true,(w)=>{
      const day=at.slice(0,10)
      let added=0
      for(const m of w.missions){
        if(!m.dueAt || m.dueAt.slice(0,10)>day || !["draft","in_progress","awaiting_approval"].includes(m.status))continue
        const key="mission.due:"+m.id+":"+day
        if(w.notifications.some((n)=>n.key===key))continue
        note(w,key,m.agency,"user",m.createdBy,"due","Mission à traiter",
          m.title+" — échéance "+m.dueAt,m.id)
        added++
      }
      return added
    })
  }
}



