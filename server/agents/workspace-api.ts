import type express from "express"
import crypto from "node:crypto"
import { z } from "zod"
import { requireRoles, scopedAgencies, type AgencyScope } from "../auth.js"
import type { Store } from "../store.js"
import type { Dataset } from "../services.js"
import type {ReportPeriod} from "./common.js"
import type { LlmProvider, LlmResponse } from "../llm/types.js"
import { analyzeRevenueGrowth } from "./revenue-growth.js"
import { evaluateAgenticForecast } from "./predictive.js"
import { buildGroundedPrompt,compactHistory,deterministicBrief } from "./context-budget.js"
import { collectThirdPartyNames, createPseudonymizer } from "./pseudonymize.js"
import { classifyLlmFailure, LLM_FAILURE_HTTP_STATUS, LLM_FAILURE_MESSAGES, type LlmFailure } from "../llm/errors.js"
import { buildExecutionTrace,type DomainRun } from "./execution-trace.js"
import { previewMissionPlan } from "./mission-plan.js"
import { analyticsSnapshotId } from "../analytics-platform.js"
import { ALERT_REVIEW_TOOL, alertFingerprint, alertSourceFresh, evaluateAgencyAlerts, factKey } from "./alert-engine.js"
import { configuredAlertChannels } from "./alert-delivery.js"
import { HANDOFF_KINDS, DS_HANDOFF_TOOL, resolveDataScienceHandoff, makeDataScienceOrigin, sameDataScienceFact } from "./data-science-handoff.js"
import { routeAnalyticalQuestion } from "./agent-router.js"
import { composeFactualAnswer, fallbackReasonOf, FACTUAL_FALLBACK_MODEL, type FallbackReason } from "./factual-answer.js"
import { requirePermission } from "../permissions.js"
import { analyzeFinancialStrategy } from "./financial-strategy.js"
import { analyzeSupplyChain } from "./supply-chain.js"
import { analyzeBusinessStrategy } from "./business-strategy.js"
import { investigateWithDirector } from "./ai-director.js"
import {
  AgenticWorkspace, AGENT_KEYS,
  WorkspaceConflict, WorkspaceForbidden, WorkspaceFull, WorkspaceMissing, WorkspaceBudgetExceeded,
  type AgentKey, type Actor, type WorkspaceMission,
} from "./workspace.js"

const uuid=z.string().uuid()
const agentSchema=z.enum(AGENT_KEYS)
const agencySchema=z.string().trim().min(1).max(80)
const withPeriod=z.object({from:z.iso.date().optional(),to:z.iso.date().optional()})
  .refine(p=>!p.from||!p.to||p.from<=p.to)
const periodOf=(x:{from?:string;to?:string}):ReportPeriod=>({from:x.from,to:x.to})
const allAgents = requireRoles("admin","manager","commercial","accountant")
const MAX_MESSAGE = 1500

/** Fingerprint only permitted agency rows; changed source requires a new mission. */
function scopedFingerprint(dataset:Dataset,scope:AgencyScope,period:ReportPeriod={},extended=false){
  const allowed=(agency:string)=>scope==="*"||scope.includes(agency)
  const hash=crypto.createHash("sha256")
  hash.update(JSON.stringify({source:dataset.metadata.source,asOf:dataset.metadata.asOf,
    lastUpdated:dataset.metadata.lastUpdated,scope,period}))
  for(const r of dataset.sales)if(allowed(r.agency))hash.update(JSON.stringify(r))
  for(const r of dataset.receivables)if(allowed(r.agency))hash.update(JSON.stringify(r))
  for(const r of dataset.inventory)if(allowed(r.agency))hash.update(JSON.stringify(r))
  // Revisions in supporting financial/supplier documentary history also
  // invalidate previously approved dossiers, without hashing another agency.
  for(const r of dataset.collections??[])if(allowed(r.agency))hash.update(JSON.stringify(r))
  for(const r of dataset.supplierDocuments??[])if(allowed(r.agency))hash.update(JSON.stringify(r))
  if(extended){
    hash.update(JSON.stringify(dataset.metadata.snapshotRevision??null))
    for(const rows of [dataset.stockMovements??[],dataset.procurementLines??[],dataset.customerProfiles??[]])
      for(const r of rows)if(allowed(r.agency))hash.update(JSON.stringify(r))
  }
  return hash.digest("hex")
}


function planForMission(mission:WorkspaceMission,s:AgencyScope,dataset:Dataset){
  const plan=previewMissionPlan({agent:mission.agent,objective:mission.objective,scope:s,dataset,period:periodOf(mission)})
  const alert=mission.alertOrigin
  if(alert){
    if(s==="*"||s.length!==1||s[0]!==mission.agency||!alertSourceFresh(dataset,new Date().toISOString())||
      alert.fingerprint!==alertFingerprint(dataset,mission.agency))
      throw new WorkspaceConflict("Source alerte modifiée : actualisez les alertes et créez un nouveau dossier")
    const selected=evaluateAgencyAlerts(dataset,mission.agency,alert.policy).find(c=>c.kind===alert.kind)
    if(!selected||selected.agent!==mission.agent||factKey(selected.fact)!==factKey(alert.fact))
      throw new WorkspaceConflict("Alerte devenue indisponible")
    return {...plan,status:"ready" as const,plannedTools:1,tools:[{
      ...plan.tools[0],agent:selected.agent,tool:ALERT_REVIEW_TOOL,goal:"Revalider le constat d’alerte",
      status:"ready" as const,availableRecords:1,required:["Source à l'arrêté","Preuves métier"],capabilityIds:[],
      caveats:["Revue humaine et transmission manuelle uniquement."],
    }],warnings:["Alerte revalidée côté serveur ; aucune écriture ERP."]}
  }
  const origin=mission.dataScienceOrigin
  if(!origin)return plan
  if(origin.selection.agency!==mission.agency||origin.fingerprint!==scopedFingerprint(dataset,s,periodOf(mission),true))
    throw new WorkspaceConflict("Source Data Science modifiée : actualisez la recommandation et créez un nouveau dossier")
  const selected=resolveDataScienceHandoff(dataset,{agencies:s,...periodOf(mission)},origin.selection)
  if(!selected||selected.agent!==mission.agent||!sameDataScienceFact(selected.fact,origin.fact))
    throw new WorkspaceConflict("Recommandation Data Science devenue indisponible")
  return {...plan,status:"ready" as const,plannedTools:1,tools:[{
    ...plan.tools[0],agent:selected.agent,tool:DS_HANDOFF_TOOL,goal:"Revalider la recommandation Data Science sélectionnée",
    status:"ready" as const,availableRecords:1,required:["Snapshot commun","Référence métier"],capabilityIds:[],
    caveats:["Validation métier obligatoire ; aucune écriture ERP."],
  }],warnings:["Recommandation individuelle vérifiée côté serveur ; contrôle humain obligatoire."]}
}

function agentAllowed(role:string,agent:AgentKey) {
  if(["admin","manager"].includes(role))return true
  if(role==="commercial")return agent==="revenue_growth"
  if(role==="accountant")return agent==="financial_strategy"
  return false
}
function apiError(res:express.Response,error:unknown) {
  if(error instanceof WorkspaceForbidden)return res.status(403).json({error:{code:"FORBIDDEN",message:error.message||"Hors périmètre"}})
  if(error instanceof WorkspaceMissing)return res.status(404).json({error:{code:"NOT_FOUND",message:"Ressource introuvable"}})
  if(error instanceof WorkspaceConflict)return res.status(409).json({error:{code:"VERSION_CONFLICT",message:error.message}})
  if(error instanceof WorkspaceFull)return res.status(409).json({error:{code:"WORKSPACE_LIMIT",message:"Capacité du dossier atteinte"}})
  if(error instanceof WorkspaceBudgetExceeded)return res.status(429).json({error:{code:"MODEL_BUDGET_EXCEEDED",message:error.message}})
  throw error
}
function extractReport(agent:AgentKey,scope:AgencyScope,dataset:Dataset,objective?:string,period:ReportPeriod={}) {
  if(agent==="revenue_growth"){
    const r=analyzeRevenueGrowth({scope,dataset,limit:10,period})
    const facts=r.opportunities.map((o)=>({
      title:o.customerName+" · "+o.state, explanation:o.reason,
      actionType:o.proposedAction.type, evidence:o.evidence.invoiceIds,
      score:o.priorityScore,
    }))
    return {
      asOf:r.snapshot.asOf,source:r.snapshot.source,
      facts, findings:r.analysis.opportunitiesFound,
      actionType:facts[0]?.actionType,
      runs:[{agent:"revenue_growth" as const,status:r.status,findings:facts.length,tool:"sales.customer_opportunities"}],
      warnings:r.warnings,
      decisionSupport:r.decisionSupport,
    }
  }
  if(agent==="director"){
    const r=investigateWithDirector({
      objective:objective || "Analyser les opportunités, créances, stocks et stratégie",
      scope,dataset,limit:10,period,
    })
    return {
      asOf:r.snapshot.asOf,source:r.snapshot.source,
      facts:r.highlights.map((x)=>({title:x.title,explanation:x.explanation,
        actionType:x.action.type,evidence:x.evidence.map((e)=>e.id)})),
      findings:r.summary.totalFindings,actionType:r.highlights[0]?.action.type,
      runs:r.sections.map(x=>({agent:x.agent,status:x.status,findings:x.findings.length,tool:"analytics."+x.agent})),
      warnings:r.warnings,
      decisionSupport:null,
    }
  }
  const r=agent==="financial_strategy"
    ?analyzeFinancialStrategy({scope,dataset,limit:10,period})
    :agent==="supply_chain_intelligence"
      ?analyzeSupplyChain({scope,dataset,limit:10,period})
      :analyzeBusinessStrategy({scope,dataset,limit:10,period})
  return {
    asOf:r.snapshot.asOf,source:r.snapshot.source,
    facts:r.findings.map((f)=>({title:f.title,explanation:f.explanation,
      actionType:f.action.type,evidence:f.evidence.map((e)=>e.id)})),
    findings:r.findings.length,actionType:r.findings[0]?.action.type,
    runs:[{agent:r.agent,status:r.status,findings:r.findings.length,tool:"analytics."+r.agent}],
    warnings:r.warnings,
    decisionSupport:r.decisionSupport??null,
  }
}
type AgentDeps = {
  store:Store
  dataset:()=>Dataset
  llm?:LlmProvider
  requireErpData: express.RequestHandler
}
export function registerAgenticWorkspaceRoutes(app:express.Express,deps:AgentDeps) {
  const workspace=new AgenticWorkspace(deps.store)
  const actor = (req:express.Request):Actor => ({
    id:req.principal!.id, role:req.principal!.role,
    agencies:req.principal!.agencies,
  })
  const org=(req:express.Request)=>req.principal!.organizationId
  const audit=(req:express.Request,action:string,resourceId:string,metadata:Record<string,unknown>)=>
    deps.store.forTenant(org(req)).audit({
      actorId:req.principal!.id,action,resourceType:"agentic_workspace",resourceId,metadata,
    })
  const scope=(req:express.Request,agency:string):AgencyScope|null=>scopedAgencies(req,agency)
  const fail=(res:express.Response)=>res.status(403).json({
    error:{code:"AGENCY_FORBIDDEN",message:"Agence non autorisée"},
  })
  const base="/api/v1/agentic/workspace"
  // A provider failure that no retry can fix (no credit, refused key) is remembered for a
  // while: the next questions get the factual answer at once, without a call known to fail
  // and without adding to the failed-call ceiling. An explicit `retryModel` skips the pause.
  let providerPause:{until:number;reason:FallbackReason}|null=null
  const providerPauseMs=()=>{
    const seconds=Number(process.env.AGENTIC_LLM_PAUSE_SECONDS??"600")
    return (Number.isInteger(seconds)&&seconds>=0&&seconds<=3600?seconds:600)*1000
  }

  app.get(base+"/usage",allAgents,async(req,res)=>{
    const usage=await workspace.getLlmUsage(org(req),actor(req))
    const configured=Number(process.env.AGENTIC_DAILY_LLM_CALL_LIMIT||"40")
    const dailyLimit=Number.isInteger(configured)&&configured>=1&&configured<=100?configured:40
    res.setHeader("Cache-Control","no-store")
    return res.json({...usage,dailyLimit:Math.min(dailyLimit,usage.userDailyPolicyLimit??dailyLimit),
      warning:"Les tokens non reportés par le fournisseur et les appels échoués ne sont pas estimés comme coût réel. Un appel échoué n'est pas décompté du quota (callsToday) ; il est compté à part (failedCallsToday)."})
  })
  app.get(base+"/status",allAgents,(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    return res.json({
      persistence:deps.store.forTenant(org(req)).transaction?"postgres":"memory",
      llmConfigured:Boolean(deps.llm && deps.llm.isConfigured() && deps.llm.name!=="mock"),
      llmProvider:deps.llm?.name==="mock"?"unconfigured":deps.llm?.name??"unconfigured",
      // Last provider failure that a retry cannot fix, while its pause lasts; null otherwise.
      llmUnavailable:providerPause&&providerPause.until>Date.now()?
        {cause:providerPause.reason,until:new Date(providerPause.until).toISOString()}:null,
      chatWithoutModel:"factual_answer_zero_token",
      notifications:"in_app_worker_optional_sandbox_relays",
      predictionService:"linear_trend_naive_gated_pilot",
      proactiveSignals:"deterministic_read_only",
      approvedActions:"manual_handoff_only",
      erpWriteBack:false,
      warning:"Les rappels d'échéance nécessitent le processus agentic:worker et DATABASE_URL.",
    })
  })

  app.get(base+"/missions",allAgents,async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    return res.json({missions:await workspace.listMissions(org(req),actor(req))})
  })
  app.post(base+"/missions",allAgents,async(req,res)=>{
    const parse=z.object({
      agency:agencySchema, agent:agentSchema,
      title:z.string().trim().min(5).max(160),
      objective:z.string().trim().min(5).max(1200),
      dueAt:z.iso.datetime({offset:true}).optional(),
      from:z.iso.date().optional(),to:z.iso.date().optional(),
    }).strict().safeParse(req.body)
    if(!parse.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    if(!withPeriod.safeParse(parse.data).success)return res.status(400).json({error:{code:"INVALID_REQUEST",message:"Période inversée"}})
    if(!agentAllowed(req.principal!.role,parse.data.agent))
      return res.status(403).json({error:{code:"FORBIDDEN"}})
    if(scope(req,parse.data.agency)===null)return fail(res)
    try {
      const mission=await workspace.createMission(org(req),actor(req),parse.data)
      await audit(req,"mission.created",mission.id,{agency:mission.agency,agent:mission.agent,
        from:mission.from??null,to:mission.to??null})
      return res.status(201).json({mission})
    } catch(error){return apiError(res,error)}
  })
  app.post(base+"/missions/from-data-science",allAgents,requirePermission("analytics.ds.read"),requirePermission("agentic.read"),deps.requireErpData,async(req,res)=>{
    const parse=z.object({
      snapshotId:z.string().regex(/^[a-f0-9]{24}$/),viewAgency:agencySchema,
      from:z.iso.date().optional(),to:z.iso.date().optional(),
      selection:z.object({kind:z.enum(HANDOFF_KINDS),agency:agencySchema,keys:z.array(z.string().min(1).max(250)).min(1).max(4)}).strict(),
    }).strict().safeParse(req.body)
    if(!parse.success||!withPeriod.safeParse(parse.data).success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    const {snapshotId,viewAgency,from,to,selection}=parse.data
    const view=scope(req,viewAgency),local=scope(req,selection.agency)
    if(!view||!local||selection.agency==="all"||local==="*"||local.length!==1||local[0]!==selection.agency||
      (view!=="*"&&!view.includes(selection.agency)))return fail(res)
    try{
      const dataset=deps.dataset()
      if(snapshotId!==analyticsSnapshotId(org(req),view,dataset,from,to))
        throw new WorkspaceConflict("Snapshot Data Science obsolète : actualisez le tableau de bord")
      const displayed=resolveDataScienceHandoff(dataset,{agencies:view,from,to},selection)
      const selected=resolveDataScienceHandoff(dataset,{agencies:local,from,to},selection)
      if(!displayed||!selected||displayed.agent!==selected.agent||!sameDataScienceFact(displayed.fact,selected.fact))
        throw new WorkspaceConflict("Recommandation indisponible dans ce périmètre : actualisez le tableau")
      if(!agentAllowed(req.principal!.role,selected.agent))return res.status(403).json({error:{code:"FORBIDDEN"}})
      const origin=makeDataScienceOrigin(selection,snapshotId,dataset.metadata.source,dataset.metadata.asOf,
        scopedFingerprint(dataset,local,{from,to},true),selected.fact)
      const result=await workspace.createDataScienceMission(org(req),actor(req),{
        agency:selection.agency,agent:selected.agent,title:selected.title,objective:selected.fact.explanation,from,to,origin,
      })
      if(result.created)await audit(req,"mission.created_from_data_science",result.mission.id,{
        agency:selection.agency,agent:selected.agent,snapshotId,recommendationId:origin.recommendationId,erpWrites:0,
      })
      res.setHeader("Cache-Control","no-store")
      return res.status(result.created?201:200).json({...result,erpWrites:0})
    }catch(error){return apiError(res,error)}
  })
  app.post(base+"/missions/:id/cancel",allAgents,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    const parsed=z.object({
      expectedVersion:z.number().int().positive(),
      reason:z.string().trim().min(5).max(500),
    }).strict().safeParse(req.body)
    if(!id.success||!parsed.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const mission=await workspace.cancelMission(org(req),actor(req),id.data,
        parsed.data.expectedVersion,parsed.data.reason)
      await audit(req,"mission.cancelled",mission.id,{
        agency:mission.agency,version:mission.version,erpWrites:0,
      })
      return res.json({mission,erpWrites:0})
    }catch(error){return apiError(res,error)}
  })
  app.get(base+"/missions/:id/plan",allAgents,deps.requireErpData,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    if(!id.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const mission=await workspace.getMission(org(req),actor(req),id.data)
      if(!agentAllowed(req.principal!.role,mission.agent))
        return res.status(403).json({error:{code:"FORBIDDEN"}})
      const s=scope(req,mission.agency)
      if(!s)return fail(res)
      const plan=planForMission(mission,s,deps.dataset())
      res.setHeader("Cache-Control","no-store")
      return res.json({missionId:mission.id,version:mission.version,plan})
    }catch(error){return apiError(res,error)}
  })
  app.post(base+"/missions/:id/run",allAgents,deps.requireErpData,async(req,res)=>{
    const params=uuid.safeParse(req.params.id)
    const parsed=z.object({expectedVersion:z.number().int().positive()}).strict().safeParse(req.body)
    if(!params.success || !parsed.success)
      return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const mission=await workspace.getMission(org(req),actor(req),params.data)
      if(!agentAllowed(req.principal!.role,mission.agent) ||
        (mission.createdBy!==req.principal!.id && req.principal!.role!=="admin"))
        return res.status(403).json({error:{code:"FORBIDDEN"}})
      const s=scope(req,mission.agency)
      if(!s)return fail(res)
      const dataset=deps.dataset()
      const plan=planForMission(mission,s,dataset)
      const session=await workspace.beginExecution(
        org(req),actor(req),mission.id,parsed.data.expectedVersion,{
          source:dataset.metadata.source,asOf:dataset.metadata.asOf,
          sourceFingerprint:scopedFingerprint(dataset,s,periodOf(mission),Boolean(mission.dataScienceOrigin||mission.alertOrigin)),
          tools:plan.tools.map(t=>({id:t.id,agent:t.agent,tool:t.tool})),
        })
      const initial=session.execution
      // Each tool is explicitly allowlisted by previewMissionPlan. Persist output
      // after every tool, so a timeout or a process restart cannot erase success.
      for(const task of initial.steps){
        if(task.status==="completed"||task.status==="no_data")continue
        const preflight=plan.tools.find(t=>t.id===task.id)
        if(preflight?.status==="blocked_data"){
          await workspace.checkpointExecution(org(req),actor(req),mission.id,initial.id,
            task.id,{status:"no_data",findings:0,
              warnings:["Données requises indisponibles : aucune valeur inventée."]})
          continue
        }
        try{
          const report=task.tool===ALERT_REVIEW_TOOL&&mission.alertOrigin?
            {facts:[mission.alertOrigin.fact],findings:1,warnings:["Alerte revalidée ; aucune action automatique."]}:
            task.tool===DS_HANDOFF_TOOL&&mission.dataScienceOrigin?
            {facts:[mission.dataScienceOrigin.fact],findings:1,warnings:["Constat Data Science revalidé ; aucune action automatique."]}:
            extractReport(task.agent,s,dataset,mission.objective,periodOf(mission))
          await workspace.checkpointExecution(org(req),actor(req),mission.id,initial.id,
            task.id,{
              status:report.facts.length||report.findings?"completed":"no_data",
              findings:report.findings,facts:report.facts,warnings:report.warnings,
            })
        }catch(error){
          req.log.warn({agent:task.agent,reason:"tool_failed"},"Agentic tool failure")
          await workspace.checkpointExecution(org(req),actor(req),mission.id,initial.id,
            task.id,{status:"failed",findings:0,errorCode:"TOOL_EXECUTION_FAILED",
              warnings:["Moteur métier indisponible. Reprise manuelle possible."]})
        }
      }
      const checkpoint=await workspace.getMission(org(req),actor(req),mission.id)
      const execution=checkpoint.execution!
      if(execution.steps.some(t=>t.status==="failed"||t.status==="pending")){
        const paused=await workspace.pauseExecution(org(req),actor(req),mission.id,execution.id)
        await audit(req,"mission.partial",mission.id,{
          agency:mission.agency,attempts:execution.attempts,
          completedTools:execution.steps.filter(t=>t.status==="completed").length,
          failedTools:execution.steps.filter(t=>t.status==="failed").length,erpWrites:0,
        })
        return res.json({mission:paused,approval:null,partial:true,
          executionMode:"read_only",persistenceMode:"checkpointed",resumeSupported:true,erpWrites:0})
      }
      const findings=execution.steps.reduce((n,t)=>n+t.findings,0)
      const facts=execution.steps.flatMap(t=>t.facts)
      const runs:DomainRun[]=execution.steps.map(t=>({
        agent:t.agent,tool:t.tool,findings:t.findings,
        status:t.status==="no_data"?"no_data":"ok",
      }))
      const trace=buildExecutionTrace({objective:mission.objective,scope:s,period:periodOf(mission),
        startedAt:execution.startedAt,finishedAt:new Date().toISOString(),
        runs,findings,warnings:execution.steps.flatMap(t=>t.warnings)})
      const prediction=mission.dataScienceOrigin||mission.alertOrigin?null:evaluateAgenticForecast(dataset,{agencies:s,...periodOf(mission)})
      const result=await workspace.submitRun(org(req),actor(req),mission.id,parsed.data.expectedVersion,{
        asOf:dataset.metadata.asOf,source:dataset.metadata.source,
        ...(prediction?{prediction:{
          status:prediction.status,modelVersion:prediction.model.version,
          month:prediction.predictions[0]?.month??null,
          revenueTnd:prediction.predictions[0]?.revenueTnd??null,wape:prediction.backtest.wape,
        }}:{}),
        summary:mission.alertOrigin?.fact.explanation??mission.dataScienceOrigin?.fact.explanation??("Analyse "+(execution.steps.some(t=>t.status==="no_data")?"partielle":"terminée")+
          " : "+findings+" constat(s) pour "+mission.title),
        trace,findings,evidence:facts.flatMap(f=>f.evidence).slice(0,25),
        actionType:facts[0]?.actionType,
      },execution.id)
      await audit(req,"mission.investigated",mission.id,{
        agency:mission.agency,agent:mission.agent,findings,
        from:mission.from??null,to:mission.to??null,
        approvalId:result.approval?.id,erpWrites:0,
        toolCalls:execution.steps.length,attempts:execution.attempts,
        durationMs:trace.durationMs,modelCalls:0,
      })
      return res.json({...result,executionMode:"read_only",persistenceMode:"checkpointed",resumeSupported:true,erpWrites:0})
    }catch(error){return apiError(res,error)}
  })
  app.get(base+"/approvals",requireRoles("admin","manager"),async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    return res.json({approvals:await workspace.listApprovals(org(req),actor(req))})
  })
  app.post(base+"/approvals/:id/review",requireRoles("admin","manager"),deps.requireErpData,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    const parsed=z.object({
      expectedVersion:z.number().int().positive(),
      decision:z.enum(["approved","rejected"]),
      comment:z.string().trim().max(1500).default(""),
    }).strict().safeParse(req.body)
    if(!id.success||!parsed.success)
      return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    if(parsed.data.decision==="rejected" && parsed.data.comment.length<5)
      return res.status(400).json({error:{code:"COMMENT_REQUIRED"}})
    try{
      if(parsed.data.decision==="approved"){
        const requested=(await workspace.listApprovals(org(req),actor(req)))
          .find(a=>a.id===id.data)
        if(!requested)return res.status(404).json({error:{code:"NOT_FOUND"}})
        const allowed=scope(req,requested.agency)
        if(!allowed)return fail(res)
        const mission=await workspace.getMission(org(req),actor(req),requested.missionId)
        if(mission.alertOrigin)planForMission(mission,allowed,deps.dataset())
        if(!mission.execution?.sourceFingerprint ||
          mission.execution.sourceFingerprint!==scopedFingerprint(deps.dataset(),allowed,periodOf(mission),Boolean(mission.dataScienceOrigin||mission.alertOrigin)))
          throw new WorkspaceConflict("Source ou données modifiées : relancer une mission avant approbation")
      }
      const approval=await workspace.reviewApproval(
        org(req),actor(req),id.data,
        parsed.data.expectedVersion,parsed.data.decision,parsed.data.comment,
        parsed.data.decision==="approved"?
          {source:deps.dataset().metadata.source,asOf:deps.dataset().metadata.asOf}:undefined,
      )
      await audit(req,"approval."+parsed.data.decision,approval.id,{
        missionId:approval.missionId,reviewedBy:req.principal!.id,
        requestedBy:approval.requestedBy,erpWrites:0,
      })
      return res.json({approval,erpWriteExecuted:false})
    }catch(error){return apiError(res,error)}
  })

  // Restricted, measured inference gateway. A pilot forecast is NOT a green light
  // for sending messages, posting financial entries or changing ERP records.
  app.get(base+"/predictions",allAgents,requirePermission("analytics.ds.read"),deps.requireErpData,(req,res)=>{
    const parsed=z.object({
      agency:agencySchema.default("all"),
      from:z.iso.date().optional(),to:z.iso.date().optional(),
    }).refine(x=>!x.from||!x.to||x.from<=x.to).safeParse(req.query)
    if(!parsed.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    const allowed=scope(req,parsed.data.agency)
    if(!allowed)return fail(res)
    const forecast=evaluateAgenticForecast(deps.dataset(),{
      agencies:allowed,from:parsed.data.from,to:parsed.data.to,
    })
    res.setHeader("Cache-Control","no-store")
    return res.json(forecast)
  })
  app.get(base+"/signals/policy",requireRoles("admin","manager"),async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    return res.json({policy:await workspace.getAlertPolicy(org(req),actor(req))})
  })
  app.put(base+"/signals/policy",requireRoles("admin"),async(req,res)=>{
    if(!req.principal!.agencies.includes("*"))return fail(res)
    const parsed=z.object({
      enabled:z.boolean(),revenueDeclinePercent:z.number().min(5).max(90),
      overdueTnd:z.number().min(0).max(100_000_000),
      stockAlertEnabled:z.boolean(),cooldownDays:z.number().int().min(0).max(90),
      inactiveDays:z.number().int().min(30).max(365).optional(),importantCustomerMinTnd:z.number().min(0).max(100_000_000).optional(),
      lowMarginPercent:z.number().min(0).max(50).optional(),inactiveAlertEnabled:z.boolean().optional(),marginAlertEnabled:z.boolean().optional(),
      emailEnabled:z.boolean().optional(),whatsappEnabled:z.boolean().optional(),
    }).strict().safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    const policy=await workspace.updateAlertPolicy(org(req),actor(req),parsed.data)
    await audit(req,"proactive.policy.updated",org(req),{policy})
    return res.json({policy})
  })
  app.get(base+"/signals",requireRoles("admin","manager"),async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    const signals=await workspace.listSignals(org(req),actor(req))
    const agencies=[...new Set([...signals.map(s=>s.agency),...req.principal!.agencies.filter(a=>a!=="*")])]
    return res.json({signals,channelAvailability:configuredAlertChannels(process.env,org(req),agencies)})
  })
  app.post(base+"/signals/scan",requireRoles("admin"),deps.requireErpData,async(req,res)=>{
    const allowed=scope(req,"all")
    if(!allowed)return fail(res)
    const result=await workspace.scanSignals(org(req),deps.dataset(),new Date().toISOString(),allowed)
    await audit(req,"proactive.signals.scanned",org(req),{created:result.created,source:deps.dataset().metadata.source})
    return res.json(result)
  })
  app.post(base+"/signals/:id/mission",requireRoles("admin","manager"),requirePermission("agentic.read"),deps.requireErpData,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    if(!id.success||!z.object({}).strict().safeParse(req.body??{}).success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const result=await workspace.createAlertMission(org(req),actor(req),id.data,deps.dataset())
      if(result.created)await audit(req,"proactive.signal.mission_created",result.mission.id,{signalId:id.data,agency:result.mission.agency,erpWrites:0})
      res.setHeader("Cache-Control","no-store")
      return res.status(result.created?201:200).json({...result,erpWrites:0})
    }catch(error){return apiError(res,error)}
  })
  app.post(base+"/signals/:id/acknowledge",requireRoles("admin","manager"),async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    if(!id.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const signal=await workspace.acknowledgeSignal(org(req),actor(req),id.data)
      await audit(req,"proactive.signal.acknowledged",id.data,{agency:signal.agency})
      return res.json({signal})
    }catch(error){return apiError(res,error)}
  })
  app.get(base+"/actions",allAgents,async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    return res.json({actions:await workspace.listActions(org(req),actor(req))})
  })
  app.get(base+"/actions/:id/export",allAgents,deps.requireErpData,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    if(!id.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const action=await workspace.getApprovedAction(org(req),actor(req),id.data)
      const allowed=scope(req,action.agency)
      if(!allowed)return fail(res)
      const mission=await workspace.getMission(org(req),actor(req),action.missionId)
      if(mission.alertOrigin)planForMission(mission,allowed,deps.dataset())
      if(!mission.execution?.sourceFingerprint ||
        mission.execution.sourceFingerprint!==scopedFingerprint(deps.dataset(),allowed,periodOf(mission),Boolean(mission.dataScienceOrigin||mission.alertOrigin)))
        throw new WorkspaceConflict("Source ou données modifiées : relancer la mission avant l'export")
      await audit(req,"approved_action.exported",id.data,{
        agency:action.agency,approvalId:action.approvalId,erpWrites:0,
      })
      res.setHeader("Cache-Control","no-store")
      res.setHeader("Content-Disposition",'attachment; filename="agentic-approved-action.json"')
      return res.json({
        schemaVersion:1,kind:"approved_action_packet",action,
        approvalRequired:false,erpWriteExecuted:false,
        instructions:"Dossier à examiner et transmettre manuellement. Aucun connecteur ERP d'écriture n'est actif.",
      })
    }catch(error){return apiError(res,error)}
  })

  app.get(base+"/notifications",allAgents,async(req,res)=>{
    res.setHeader("Cache-Control","no-store")
    const notifications=await workspace.listNotifications(org(req),actor(req))
    return res.json({notifications,unread:notifications.filter((n)=>!n.readBy.includes(req.principal!.id)).length})
  })
  app.post(base+"/notifications/:id/read",allAgents,async(req,res)=>{
    const id=uuid.safeParse(req.params.id)
    if(!id.success)return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    try{
      const notification=await workspace.markNotificationRead(org(req),actor(req),id.data)
      return res.json({notification})
    }catch(error){return apiError(res,error)}
  })

  // No LLM call, zero billed tokens; safe fallback when the provider is absent.
  app.get(base+"/brief/:agent",allAgents,deps.requireErpData,(req,res)=>{
    const agent=agentSchema.safeParse(req.params.agent)
    const parsed=z.object({agency:agencySchema.default("all"),
      from:z.iso.date().optional(),to:z.iso.date().optional()}).safeParse(req.query)
    if(!agent.success||!parsed.success||!withPeriod.safeParse(parsed.data).success)
      return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    if(!agentAllowed(req.principal!.role,agent.data))return res.status(403).json({error:{code:"FORBIDDEN"}})
    const s=scope(req,parsed.data.agency)
    if(!s)return fail(res)
    const report=extractReport(agent.data,s,deps.dataset(),undefined,periodOf(parsed.data))
    res.setHeader("Cache-Control","no-store")
    return res.json({...deterministicBrief({agent:agent.data,source:report.source,asOf:report.asOf,
      facts:report.facts,findings:report.findings}),decisionSupport:report.decisionSupport,
      period:{from:parsed.data.from??null,to:parsed.data.to??null},scope:s})
  })

  app.get(base+"/chat/:agent",allAgents,async(req,res)=>{
    const agent=agentSchema.safeParse(req.params.agent)
    const parsed=z.object({agency:agencySchema.default("all"),
      from:z.iso.date().optional(),to:z.iso.date().optional()}).safeParse(req.query)
    if(!agent.success||!parsed.success||!withPeriod.safeParse(parsed.data).success)
      return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    if(!agentAllowed(req.principal!.role,agent.data))return res.status(403).json({error:{code:"FORBIDDEN"}})
    if(!scope(req,parsed.data.agency))return fail(res)
    const messages=await workspace.listChat(org(req),actor(req),agent.data,parsed.data.agency,periodOf(parsed.data))
    res.setHeader("Cache-Control","no-store")
    return res.json({agent:agent.data,messages})
  })
  app.post(base+"/chat/:agent",allAgents,deps.requireErpData,async(req,res)=>{
    const agent=agentSchema.safeParse(req.params.agent)
    const parsed=z.object({
      agency:agencySchema.default("all"),
      turnId:uuid, message:z.string().trim().min(2).max(MAX_MESSAGE),
      from:z.iso.date().optional(),to:z.iso.date().optional(),
      // The user explicitly asks for a new attempt on the model, even during a provider pause.
      retryModel:z.boolean().optional(),
    }).strict().safeParse(req.body)
    if(!agent.success||!parsed.success||!withPeriod.safeParse(parsed.data).success)
      return res.status(400).json({error:{code:"INVALID_REQUEST"}})
    if(!agentAllowed(req.principal!.role,agent.data))return res.status(403).json({error:{code:"FORBIDDEN"}})
    const s=scope(req,parsed.data.agency)
    if(!s)return fail(res)
    let previous
    try{
      previous=await workspace.getTurn(org(req),actor(req),agent.data,
        parsed.data.agency,parsed.data.turnId,parsed.data.message,periodOf(parsed.data))
    }catch(error){return apiError(res,error)}
    if(previous)return res.json({message:previous,reused:true})
    const direct=routeAnalyticalQuestion({
      agent:agent.data,question:parsed.data.message,scope:s,dataset:deps.dataset(),
      ...periodOf(parsed.data),
    })
    if(direct){
      const saved=await workspace.saveChat(org(req),actor(req),agent.data,
        parsed.data.agency,parsed.data.turnId,parsed.data.message,
        direct.content,direct.sources,"rules-engine-v1",{
          promptTokens:0,completionTokens:0,totalTokens:0,
          estimatedContextTokens:0,maxOutputTokens:0,
        },periodOf(parsed.data))
      await audit(req,"agent.chat.deterministic",saved.id,{
        agent:agent.data,agency:parsed.data.agency,rule:direct.rule,
        from:parsed.data.from??null,to:parsed.data.to??null,
        modelCalls:0,tokens:0,erpWrites:0,
      })
      res.setHeader("Cache-Control","no-store")
      return res.json({message:saved,mode:"deterministic",modelCalls:0,erpWrites:0})
    }
    // When the model cannot answer, the agent still answers from its engines: zero model
    // call, zero token, stored as a turn and labelled as a factual answer. `otherwise` is
    // the error response kept for the case where even the engines cannot be read.
    const answerFactually=async(reason:FallbackReason,
      state:{retryable:boolean;providerCalled:boolean;message?:string;
        budget?:{callsToday:number;dailyLimit:number;failedCallsToday:number}},
      otherwise:()=>express.Response)=>{
      let composed
      try{
        composed=composeFactualAnswer({agent:agent.data,question:parsed.data.message,scope:s,
          dataset:deps.dataset(),period:periodOf(parsed.data),reason})
      }catch{
        req.log.error({reason:"factual_answer_failed",agent:agent.data},"agent factual answer could not be computed")
        return otherwise()
      }
      try{
        const saved=await workspace.saveChat(org(req),actor(req),agent.data,
          parsed.data.agency,parsed.data.turnId,parsed.data.message,
          composed.content,composed.sources,FACTUAL_FALLBACK_MODEL,{
            promptTokens:0,completionTokens:0,totalTokens:0,
            estimatedContextTokens:0,maxOutputTokens:0,
          },periodOf(parsed.data))
        await audit(req,"agent.chat.factual_fallback",saved.id,{
          agent:agent.data,agency:parsed.data.agency,reason,rule:composed.rule,
          from:parsed.data.from??null,to:parsed.data.to??null,
          providerCalled:state.providerCalled,modelCalls:0,tokens:0,erpWrites:0,
        })
        res.setHeader("Cache-Control","no-store")
        return res.json({message:saved,mode:"deterministic_fallback",modelCalls:0,erpWrites:0,
          llm:{answered:false,cause:reason,retryable:state.retryable,quotaCharged:false,
            ...(state.message?{message:state.message}:{})},
          ...(state.budget?{budget:state.budget}:{})})
      }catch(error){return apiError(res,error)}
    }
    const llm=deps.llm
    if(!llm || !llm.isConfigured() || llm.name==="mock")
      return answerFactually("unconfigured",{retryable:false,providerCalled:false},()=>res.status(503).json({error:{
        code:"AGENT_LLM_UNCONFIGURED",
        message:"Modèle conversationnel non configuré ; consultez le résumé factuel gratuit ou configurez ANTHROPIC_API_KEY ou GEMINI_API_KEY côté serveur.",
      }}))
    if(providerPause&&providerPause.until>Date.now()&&!parsed.data.retryModel){
      const paused=providerPause
      return answerFactually(paused.reason,{retryable:false,providerCalled:false},()=>res.status(503).json({error:{
        code:"AGENT_LLM_UNAVAILABLE",cause:paused.reason,
        message:"Modèle conversationnel indisponible.",retryable:false,quotaCharged:false,
      }}))
    }
    const history=await workspace.listChat(org(req),actor(req),agent.data,parsed.data.agency,periodOf(parsed.data))
    const report=extractReport(agent.data,s,deps.dataset(),parsed.data.message,periodOf(parsed.data))
    // AG-01: third-party names are replaced by per-request aliases in everything
    // sent to the provider (findings, history, question) and restored in the answer.
    const pseudonyms=createPseudonymizer(collectThirdPartyNames(deps.dataset()))
    const compact=buildGroundedPrompt({agent:agent.data,question:parsed.data.message+
      " [Période : "+(parsed.data.from??"début")+" → "+(parsed.data.to??"fin")+"]",
      source:report.source,asOf:report.asOf,facts:report.facts,warnings:report.warnings,
      protect:pseudonyms.mask})
    // Security/trace: prompt budget is capped, history is bounded and selected
    // citations are only those actually supplied to the model.
    const system=compact.prompt
    const shortHistory=compactHistory(history.map(m=>({role:m.role,content:pseudonyms.mask(m.content)})))
    // Instructions travel in the system message; ERP-derived data travel in a
    // delimited block of the user turn, ahead of the question.
    const outgoingQuestion=compact.dataBlock+"\nQuestion de l'utilisateur : "+pseudonyms.mask(parsed.data.message)
    const estimatedPromptTokens=Math.ceil((system.length+outgoingQuestion.length+
      shortHistory.reduce((n,m)=>n+m.content.length,0))/4)
    let quota:{callsToday:number;dailyLimit:number;
      organizationCallsToday:number;organizationDailyLimit:number}
    const reservedAt=new Date().toISOString()
    try{
      const configured=Number(process.env.AGENTIC_DAILY_LLM_CALL_LIMIT||"40")
      const dailyLimit=Number.isInteger(configured)&&configured>=1&&configured<=100?configured:40
      const configuredOrg=Number(process.env.AGENTIC_TENANT_DAILY_LLM_CALL_LIMIT||"250")
      const orgDailyLimit=Number.isInteger(configuredOrg)&&configuredOrg>=1&&configuredOrg<=10000?
        configuredOrg:250
      quota=await workspace.reserveLlmCall(org(req),actor(req),dailyLimit,
        reservedAt,orgDailyLimit,{
          turnId:parsed.data.turnId,agent:agent.data,agency:parsed.data.agency,
          question:parsed.data.message,
        })
    }catch(error){
      // A reached quota is not a reason to leave the question unanswered.
      if(error instanceof WorkspaceBudgetExceeded)
        return answerFactually("quota_exceeded",{retryable:false,providerCalled:false,message:error.message},
          ()=>apiError(res,error))
      return apiError(res,error)
    }
    // AG-04: a provider failure is classified (timeout, rate limit, insufficient
    // credit, refusal, …), logged without the provider's text, and the reserved
    // quota unit is given back. Only an answered call stays counted. Unless the model
    // declined the request itself, the agent then answers from its engines.
    const providerFailure=async(failure:LlmFailure)=>{
      const refunded=await workspace.refundLlmCall(org(req),actor(req),parsed.data.turnId,reservedAt)
      req.log.warn({reason:"provider_failed",cause:failure.cause,provider:failure.provider,
        httpStatus:failure.httpStatus,retryable:failure.retryable,quotaCharged:false},"agent LLM call failed")
      const budget={callsToday:refunded.callsToday,dailyLimit:quota.dailyLimit,
        failedCallsToday:refunded.failedCallsToday}
      const failed=()=>{
        res.setHeader("Cache-Control","no-store")
        return res.status(LLM_FAILURE_HTTP_STATUS[failure.cause]).json({error:{
          code:"AGENT_LLM_UNAVAILABLE",cause:failure.cause,
          message:LLM_FAILURE_MESSAGES[failure.cause],
          retryable:failure.retryable,quotaCharged:false,budget,
        }})
      }
      const reason=fallbackReasonOf(failure.cause)
      if(!reason)return failed()
      if(failure.cause==="insufficient_credit"||failure.cause==="authentication")
        providerPause={until:Date.now()+providerPauseMs(),reason}
      return answerFactually(reason,{retryable:failure.retryable,providerCalled:true,
        message:LLM_FAILURE_MESSAGES[failure.cause],budget},failed)
    }
    let response:LlmResponse
    try {
      response=await llm.chat([
        {role:"system",content:system},
        ...shortHistory,
        {role:"user",content:outgoingQuestion},
      ],{temperature:0.2,maxTokens:compact.maxOutputTokens,timeoutMs:15000})
    }catch(error){return providerFailure(classifyLlmFailure(error,llm.name))}
    const answer=typeof response?.content==="string"?pseudonyms.unmask(response.content).trim().slice(0,4500):""
    if(!answer)return providerFailure({cause:"empty_response",provider:llm.name,httpStatus:null,retryable:true})
    providerPause=null
    try {
      const saved=await workspace.saveChat(org(req),actor(req),agent.data,
        parsed.data.agency,parsed.data.turnId,parsed.data.message,
        answer,compact.references,response.model,{
          promptTokens:response.usage?.promptTokens??null,
          completionTokens:response.usage?.completionTokens??null,
          totalTokens:response.usage?.totalTokens??null,
          estimatedContextTokens:estimatedPromptTokens,
          maxOutputTokens:compact.maxOutputTokens,
        },periodOf(parsed.data))
      await audit(req,"agent.chat",saved.id,{
        agent:agent.data,agency:parsed.data.agency,source:report.source,
        from:parsed.data.from??null,to:parsed.data.to??null,
        asOf:report.asOf,model:response.model,evidence:compact.references.length,
        promptTokens:response.usage?.promptTokens??null,
        completionTokens:response.usage?.completionTokens??null,
        estimatedContextTokens:estimatedPromptTokens,
        pseudonymizedThirdParties:pseudonyms.count(),
      })
      res.setHeader("Cache-Control","no-store")
      return res.json({message:saved,mode:"llm_grounded",erpWrites:0,
        budget:{callsToday:quota.callsToday,dailyLimit:quota.dailyLimit,
          organizationCallsToday:quota.organizationCallsToday,
          organizationDailyLimit:quota.organizationDailyLimit},
        context:{factsIncluded:compact.selected.length,characters:compact.contextChars,
          estimatedTokens:estimatedPromptTokens,
          pseudonymizedThirdParties:pseudonyms.count()}})
    }catch(error){
      // The provider answered: the call stays counted. Only the turn lock is released.
      await workspace.releaseLlmTurn(org(req),actor(req),parsed.data.turnId)
      if(error instanceof WorkspaceForbidden||error instanceof WorkspaceConflict)return apiError(res,error)
      req.log.error({reason:"chat_persistence_failed"},"agent chat answer could not be stored")
      return res.status(500).json({error:{
        code:"AGENT_CHAT_NOT_SAVED",message:"La réponse du modèle n'a pas pu être enregistrée ; cet appel reste décompté.",
      }})
    }
  })
}



