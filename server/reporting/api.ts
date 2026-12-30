import type express from "express"
import { z } from "zod"
import { scopedAgencies } from "../auth.js"
import { permissionsForRole, requirePermission } from "../permissions.js"
import type { Organization, Store } from "../store.js"
import type { Dataset } from "../services.js"
import { analyticsSnapshotId } from "../analytics-platform.js"
import { AgenticWorkspace, AGENT_KEYS, WorkspaceConflict, WorkspaceForbidden, WorkspaceFull, WorkspaceMissing, type Actor } from "../agents/workspace.js"
import { agencyExists, canSection, isGlobalAdmin, reportInputSchema, scheduleInputSchema, SECTIONS } from "./model.js"
import { reportPdf, reportXlsx } from "./exports.js"
import { reportEmailConfigured } from "./email.js"

const id=z.string().uuid()
const bool=z.boolean()
const policy=z.object({enabled:bool,revenueDeclinePercent:z.number().min(5).max(90),overdueTnd:z.number().min(0).max(100_000_000),
  stockAlertEnabled:bool,cooldownDays:z.number().int().min(0).max(90),inactiveDays:z.number().int().min(30).max(365),
  importantCustomerMinTnd:z.number().min(0).max(100_000_000),lowMarginPercent:z.number().min(0).max(50),
  inactiveAlertEnabled:bool,marginAlertEnabled:bool,emailEnabled:bool,whatsappEnabled:bool}).strict()
const llmPolicy=z.object({userDailyLimit:z.number().int().min(1).max(100).nullable(),organizationDailyLimit:z.number().int().min(1).max(10000).nullable(),
  disabledAgents:z.array(z.enum(AGENT_KEYS)).max(AGENT_KEYS.length).refine(a=>new Set(a).size===a.length)}).strict()
const configuration=z.object({version:z.literal(1),alertPolicy:policy,llmPolicy:llmPolicy.optional(),schedules:z.array(scheduleInputSchema).max(25)}).strict()
const error=(res:express.Response,status:number,code:string,message:string)=>res.status(status).json({error:{code,message}})
const invalid=(res:express.Response)=>error(res,400,"INVALID_REQUEST","Paramètres invalides.")
function wrap(fn:(req:express.Request,res:express.Response)=>Promise<unknown>):express.RequestHandler{
  return async(req,res,next)=>{
    res.setHeader("Cache-Control","no-store")
    try{await fn(req,res)}catch(e){
      if(e instanceof WorkspaceForbidden)return void error(res,403,"FORBIDDEN","Action non autorisée.")
      if(e instanceof WorkspaceMissing)return void error(res,404,"NOT_FOUND","Dossier introuvable.")
      if(e instanceof WorkspaceFull)return void error(res,409,"CAPACITY","Capacité atteinte : supprimer un ancien rapport ou planning.")
      if(e instanceof WorkspaceConflict)return void error(res,409,"CONFLICT",e.message)
      if(e instanceof Error&&e.message==="REPORT_PERIOD_UNAVAILABLE")return void error(res,422,"SOURCE_PERIOD_UNAVAILABLE","La période débute après l’arrêté des données.")
      next(e)
    }
  }
}
export function registerReportingRoutes(app:express.Express,deps:{store:Store;dataset:()=>Dataset;requireErpData:express.RequestHandler;llmConfigured:boolean;sandboxOrganization:string;production:boolean}){
  const w=new AgenticWorkspace(deps.store)
  const actor=(req:express.Request):Actor=>({id:req.principal!.id,role:req.principal!.role,agencies:req.principal!.agencies})
  const org=(req:express.Request)=>req.principal!.organizationId
  const synthetic=(res:express.Response)=>(res.locals.organization as Organization).isSynthetic
  const tenant=(req:express.Request)=>deps.store.forTenant(org(req))
  const audit=(req:express.Request,action:string,resourceId:string)=>tenant(req).audit({actorId:actor(req).id,action,resourceType:"reporting",resourceId})
  const base="/api/v1/reporting",admin="/api/v1/administration"
  const bi=requirePermission("analytics.bi.read")
  const adminOnly:express.RequestHandler=(req,res,next)=>isGlobalAdmin(actor(req))?next():void error(res,403,"FORBIDDEN","Administrateur toutes agences requis.")
  const sandboxOnly:express.RequestHandler=(req,res,next)=>synthetic(res)&&!deps.production&&org(req)===deps.sandboxOrganization?next():void error(res,403,"SANDBOX_ONLY","Automatisation réservée au sandbox.")
  app.get(base+"/context",bi,wrap(async(req,res)=>{
    res.json({sections:SECTIONS.filter(s=>canSection(actor(req),s)),globalAdmin:isGlobalAdmin(actor(req)),
      schedulesAvailable:synthetic(res)&&!deps.production&&org(req)===deps.sandboxOrganization,
      workerEnabled:process.env.AGENTIC_REPORTING_DEMO==="1"&&!deps.production,
      persistence:tenant(req).transaction?"postgres":"memory",historyLimit:100})
  }))
  app.get(base+"/reports",bi,wrap(async(req,res)=>{
    const reports=await w.listReports(org(req),actor(req))
    res.json({reports:reports.map(r=>({...r,emailConfigured:isGlobalAdmin(actor(req))&&r.synthetic&&!r.source.includes("Database/extractions")&&reportEmailConfigured(org(req),r.agency)}))})
  }))
  app.post(base+"/reports",bi,deps.requireErpData,wrap(async(req,res)=>{
    const parsed=reportInputSchema.safeParse(req.body)
    if(!parsed.success)return invalid(res)
    const data=deps.dataset(),scope=scopedAgencies(req,parsed.data.agency)
    if(!scope||!parsed.data.sections.every(s=>canSection(actor(req),s)))return error(res,403,"FORBIDDEN","Périmètre ou section non autorisé.")
    if(!agencyExists(data,parsed.data.agency))return invalid(res)
    const r=await w.createReport(org(req),actor(req),scope,parsed.data,data,synthetic(res))
    await audit(req,"report.created",r.id)
    res.status(201).json(r)
  }))
  app.get(base+"/reports/:id/:format",bi,wrap(async(req,res)=>{
    const parsed=id.safeParse(req.params.id),format=z.enum(["pdf","xlsx"]).safeParse(req.params.format)
    if(!parsed.success||!format.success)return invalid(res)
    const r=await w.getReport(org(req),actor(req),parsed.data)
    const bytes=format.data==="pdf"?reportPdf(r):reportXlsx(r)
    await audit(req,"report.export."+format.data,r.id)
    res.setHeader("Content-Disposition",'attachment; filename="AI-NEGOCE-'+r.id+'.'+format.data+'"')
    res.type(format.data==="pdf"?"application/pdf":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(bytes)
  }))
  app.delete(base+"/reports/:id",bi,wrap(async(req,res)=>{
    const parsed=id.safeParse(req.params.id);if(!parsed.success)return invalid(res)
    await w.deleteReport(org(req),actor(req),parsed.data);await audit(req,"report.deleted",parsed.data);res.status(204).end()
  }))
  app.post(base+"/reports/:id/email",adminOnly,sandboxOnly,wrap(async(req,res)=>{
    const parsed=id.safeParse(req.params.id)
    if(!parsed.success||!z.object({confirm:z.literal(true)}).strict().safeParse(req.body).success)return invalid(res)
    const r=await w.getReport(org(req),actor(req),parsed.data)
    if(r.source.includes("Database/extractions")||!reportEmailConfigured(org(req),r.agency)||process.env.AGENTIC_REPORTING_DEMO!=="1")return error(res,409,"RELAY_UNAVAILABLE","Worker/relais non configuré ou source interdite à l’envoi.")
    const queued=await w.queueReportEmail(org(req),actor(req),r.id);await audit(req,"report.email_queued",r.id);res.status(202).json(queued)
  }))
  app.get(base+"/schedules",adminOnly,wrap(async(req,res)=>{
    const schedules=await w.listReportSchedules(org(req),actor(req))
    res.json({schedules:schedules.map(s=>({...s,emailConfigured:reportEmailConfigured(org(req),s.agency)}))})
  }))
  const save=wrap(async(req,res)=>{
    const p=scheduleInputSchema.safeParse(req.body),edit=req.params.id?id.safeParse(req.params.id):null
    if(!p.success||edit&&!edit.success)return invalid(res)
    if(!agencyExists(deps.dataset(),p.data.agency))return invalid(res)
    if(p.data.emailEnabled&&(deps.dataset().metadata.source.includes("Database/extractions")||!reportEmailConfigured(org(req),p.data.agency)))return error(res,409,"RELAY_UNAVAILABLE","Relais email sandbox non configuré ou source interdite à l’envoi.")
    const s=await w.saveReportSchedule(org(req),actor(req),p.data,edit?.success?edit.data:undefined)
    await audit(req,edit?"report.schedule_updated":"report.schedule_created",s.id);res.status(edit?200:201).json(s)
  })
  app.post(base+"/schedules",adminOnly,sandboxOnly,deps.requireErpData,save)
  app.put(base+"/schedules/:id",adminOnly,sandboxOnly,deps.requireErpData,save)
  app.post(base+"/schedules/:id/pause",adminOnly,wrap(async(req,res)=>{
    const p=id.safeParse(req.params.id);if(!p.success)return invalid(res)
    const s=await w.pauseReportSchedule(org(req),actor(req),p.data);await audit(req,"report.schedule_paused",p.data);res.json(s)
  }))
  app.delete(base+"/schedules/:id",adminOnly,wrap(async(req,res)=>{
    const p=id.safeParse(req.params.id);if(!p.success)return invalid(res)
    await w.deleteReportSchedule(org(req),actor(req),p.data);await audit(req,"report.schedule_deleted",p.data);res.status(204).end()
  }))
  app.get(admin,adminOnly,wrap(async(req,res)=>{
    const [users,events,stats,healthy]=await Promise.all([tenant(req).listSeenUsers(),tenant(req).listRecentAudit(),w.administration(org(req),actor(req)),deps.store.health()])
    const roles=(["admin","manager","accountant","commercial"] as const).map(role=>({role,permissions:permissionsForRole(role)}))
    res.json({users,events,roles,...stats,persistence:tenant(req).transaction?"postgres":"memory",storageHealthy:healthy,
      llmConfigured:deps.llmConfigured,authAuthority:"verified_identity_provider",synthetic:synthetic(res),
      reportingWorkerConfigured:process.env.AGENTIC_REPORTING_DEMO==="1"&&!deps.production,
      erpWriteEnabled:false,userLimit:200,auditLimit:200})
  }))
  app.put(admin+"/llm-policy",adminOnly,wrap(async(req,res)=>{
    const p=llmPolicy.safeParse(req.body);if(!p.success)return invalid(res)
    const result=await w.updateLlmPolicy(org(req),actor(req),p.data)
    await audit(req,"agentic.llm_policy_updated","llm-policy");res.json(result)
  }))
  app.get(admin+"/source",adminOnly,deps.requireErpData,wrap(async(req,res)=>{
    const data=deps.dataset()
    res.json({source:data.metadata.source,asOf:data.metadata.asOf,lastUpdated:data.metadata.lastUpdated,
      revision:data.metadata.snapshotRevision??null,snapshotId:analyticsSnapshotId(org(req),"*",data),
      salesRows:data.sales.length,stockRows:data.inventory.length,receivableRows:data.receivables.length})
  }))
  app.get(admin+"/configuration",adminOnly,wrap(async(req,res)=>{
    const config=await w.exportReportConfiguration(org(req),actor(req))
    await audit(req,"configuration.exported","reporting-v1")
    res.json(config)
  }))
  app.post(admin+"/configuration/preview",adminOnly,wrap(async(req,res)=>{
    const p=configuration.safeParse(req.body)
    if(!p.success)return invalid(res)
    res.json({schedules:p.data.schedules.length,externalDeliveryEnabled:false,
      warning:"Les plannings existants seront remplacés; les plannings importés et les envois externes seront désactivés. Historique conservé."})
  }))
  app.post(admin+"/configuration/restore",adminOnly,wrap(async(req,res)=>{
    const p=z.object({confirm:z.literal(true),configuration}).strict().safeParse(req.body)
    if(!p.success)return invalid(res)
    const result=await w.restoreReportConfiguration(org(req),actor(req),p.data.configuration)
    await audit(req,"configuration.restored","reporting-v1");res.json(result)
  }))
}
