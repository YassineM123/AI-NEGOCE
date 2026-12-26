import {describe,it,expect} from "vitest"
import request from "supertest"
import {makeApp,bearer} from "../../tests/qa/support/harness.js"
import {defaultDataset,type Dataset} from "../services.js"
import {AgenticWorkspace} from "../agents/workspace.js"
import {scheduleWindow} from "./model.js"
import {reportPdf,reportXlsx} from "./exports.js"
import {dispatchReportEmail} from "./email.js"

const base="/api/v1/reporting",adminApi="/api/v1/administration"
const admin={id:"usr-admin",role:"admin",agencies:["*"]}
function fixture():Dataset{
  const d=defaultDataset()
  const sale=(id:string,agency:string,revenue:number,cost:number|null)=>({id,invoiceId:id,date:"2026-12-24",agency,customer:"PRIVATE-"+id,customerId:id,product:"Product",productId:"p",family:"QA",representative:"QA",revenue,cost,status:"posted" as const,quantity:1})
  return {...d,sales:[sale("sfax","Sfax",123.456,null),sale("tunis","Tunis Centre",987654,2000)],
    inventory:[{reference:"s",product:"Stock",agency:"Sfax",quantity:1,reorderPoint:2,unitCost:10}],
    receivables:[],collections:[],supplierDocuments:[],
    metadata:{...d.metadata,asOf:"2026-12-25",lastUpdated:"2026-12-25T12:00:00Z",source:"Sandbox QA P2"}}
}
const input={title:"=1+1 — Rapport P2",agency:"Sfax",sections:["sales","finance","stock"],from:"2026-12-01",to:"2026-12-31"}
describe("Reporting P2",()=>{
  it("generates scoped immutable snapshots, nullable KPI and valid exports",async()=>{
    const data=fixture(),{app}=makeApp({data})
    const created=await request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send(input)
    expect(created.status).toBe(201)
    const report=created.body
    expect(report.scope).toEqual(["Sfax"])
    expect(report.effectiveTo).toBe("2026-12-25")
    expect(report.sections[0].metrics[0].value).toBe(123.456)
    expect(report.sections[1].metrics[0].value).toBeNull()
    expect(report.sections[2].metrics[0].value).toBe(10)
    expect(JSON.stringify(report)).not.toContain("PRIVATE")
    expect(JSON.stringify(report)).not.toContain("987654")
    data.sales[0].revenue=999
    const history=await request(app).get(base+"/reports").set(bearer("dev-manager-sfax"))
    expect(history.body.reports[0].sections[0].metrics[0].value).toBe(123.456)
    expect(history.body.reports[0].snapshotId).toBe(report.snapshotId)
    const pdf=reportPdf(report),xlsx=reportXlsx(report)
    expect(pdf.subarray(0,8).toString()).toBe("%PDF-1.4")
    expect(xlsx.readUInt32LE(0)).toBe(0x04034b50)
    expect(xlsx.toString()).toContain('t="inlineStr"')
    expect(xlsx.toString()).not.toContain("<f>")
    expect(xlsx.toString()).toContain("<v>123.456</v>")
    const exportPdf=await request(app).get(base+"/reports/"+report.id+"/pdf").set(bearer("dev-manager-sfax"))
    expect(exportPdf.status).toBe(200)
    expect(exportPdf.headers["content-type"]).toContain("application/pdf")
    expect((await request(app).get(base+"/reports/"+report.id+"/xlsx").set(bearer("dev-admin"))).status).toBe(200)
    for(const other of ["dev-commercial-tunis","dev-admin-org-b"]){
      expect((await request(app).get(base+"/reports/"+report.id+"/pdf").set(bearer(other))).status).toBe(404)
      expect((await request(app).get(base+"/reports").set(bearer(other))).body.reports).toHaveLength(0)
    }
    expect((await request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send({...input,agency:"Tunis Centre"})).status).toBe(403)
    expect((await request(app).post(base+"/reports").set(bearer("dev-commercial-tunis")).send({...input,agency:"Tunis Centre",sections:["finance"]})).status).toBe(403)
    expect((await request(app).post(base+"/reports").set(bearer("dev-admin")).send({...input,from:"2027-01-01",to:"2027-01-31"})).status).toBe(422)
    const old=await request(app).post(base+"/reports").set(bearer("dev-admin")).send({...input,to:"2026-12-24"})
    expect(old.body.sections[2].metrics[0].value).toBeNull()
  })
  it("schedules complete Tunis periods once, pauses and fails closed without relay",async()=>{
    const {store}=makeApp(),w=new AgenticWorkspace(store),org="demo-fictive",data=fixture()
    expect(scheduleWindow("monthly","2026-01-01T07:00:00Z")).toEqual({from:"2025-12-01",to:"2025-12-31",key:"monthly:2025-12-31"})
    expect(scheduleWindow("weekly","2026-12-28T07:00:00Z")?.from).toBe("2026-12-21")
    expect(scheduleWindow("daily","2026-12-26T06:59:00Z")).toBeNull()
    const schedule=await w.saveReportSchedule(org,admin,{title:"Daily",agency:"Sfax",sections:["sales"],cadence:"daily",enabled:true,emailEnabled:true})
    expect(await w.runDueReports(org,{...data,metadata:{...data.metadata,asOf:"2026-12-24"}},"2026-12-26T08:00:00Z")).toBe(0)
    expect((await w.listReportSchedules(org,admin))[0].lastStatus).toBe("source_incomplete")
    expect(await w.runDueReports(org,data,"2026-12-26T08:00:00Z")).toBe(1)
    expect(await w.runDueReports(org,data,"2026-12-26T08:10:00Z")).toBe(0)
    const [report]=await w.claimReportEmails(org,"2026-12-26T08:11:00Z")
    expect(report.email?.status).toBe("sending")
    expect((await dispatchReportEmail(org,report,{})).status).toBe("unconfigured")
    const env={NODE_ENV:"test",AGENTIC_REPORT_EMAIL_SANDBOX:"1",AGENTIC_REPORT_EMAIL_WEBHOOK:"https://relay.example.test/mail",AGENTIC_REPORT_EMAIL_TOKEN:"test-secret-not-real-123",AGENTIC_ALERT_ROUTES_JSON:JSON.stringify({[org]:{Sfax:{email:"qa@example.test"}}})}
    let payload:unknown
    const mock:typeof fetch=async(_url,init)=>{payload=JSON.parse(String(init?.body));return new Response(null,{status:202})}
    expect((await dispatchReportEmail(org,report,env,mock)).status).toBe("accepted")
    expect(JSON.stringify(payload)).toContain("application/pdf")
    expect(JSON.stringify(payload)).not.toContain("PRIVATE")
    expect((await dispatchReportEmail(org,{...report,source:"Database/extractions"},env,mock)).status).toBe("unconfigured")
    expect((await dispatchReportEmail("other",report,env,mock)).status).toBe("unconfigured")
    expect((await dispatchReportEmail(org,report,{...env,NODE_ENV:"production"},mock)).status).toBe("unconfigured")
    await w.completeReportEmail(org,report.id,report.email!.id,{status:"accepted",code:"RELAY_ACCEPTED_NOT_DELIVERY_CONFIRMED"})
    expect(await w.claimReportEmails(org,"2026-12-26T08:15:00Z")).toEqual([])
    await w.pauseReportSchedule(org,admin,schedule.id)
    expect(await w.runDueReports(org,{...data,metadata:{...data.metadata,asOf:"2026-12-26"}},"2026-12-27T08:00:00Z")).toBe(0)
  })
  it("restricts external LLM per agent and applies the lower tenant quota",async()=>{
    const {app,store}=makeApp(),workspace=new AgenticWorkspace(store),org="demo-fictive"
    const policy={userDailyLimit:1,organizationDailyLimit:2,disabledAgents:["director"]}
    expect((await request(app).put(adminApi+"/llm-policy").set(bearer("dev-manager-sfax")).send(policy)).status).toBe(403)
    expect((await request(app).put(adminApi+"/llm-policy").set(bearer("dev-admin")).send(policy)).status).toBe(200)
    await expect(workspace.reserveLlmCall(org,admin,40,"2026-12-26T08:00:00Z",250,{turnId:"turn-deny",agent:"director",agency:"Sfax",question:"QA"})).rejects.toThrow()
    const quota=await workspace.reserveLlmCall(org,admin,40,"2026-12-26T08:00:00Z",250,{turnId:"turn-ok",agent:"revenue_growth",agency:"Sfax",question:"QA"})
    expect(quota.dailyLimit).toBe(1);expect(quota.organizationDailyLimit).toBe(2)
    await expect(workspace.reserveLlmCall(org,admin,40,"2026-12-26T09:00:00Z",250)).rejects.toThrow()
    expect((await workspace.reserveLlmCall("demo-fictive-b",admin,40,"2026-12-26T09:00:00Z",250)).dailyLimit).toBe(40)
  })
  it("admin registry and audit are tenant isolated; config restore disables automation",async()=>{
    const {app,store}=makeApp({data:fixture()})
    await request(app).get(base+"/context").set(bearer("dev-manager-sfax"))
    await store.forTenant("demo-fictive").audit({actorId:"usr-admin",action:"audit.test",resourceType:"test",resourceId:"local",metadata:{secret:"NOT_RETURNED"}})
    await store.forTenant("demo-fictive-b").audit({actorId:"other",action:"foreign",resourceType:"test",resourceId:"FOREIGN"})
    const result=await request(app).get(adminApi).set(bearer("dev-admin"))
    expect(result.status).toBe(200)
    expect(result.body.users.some((u:{role:string})=>u.role==="manager")).toBe(true)
    expect(result.body.events.some((e:{action:string})=>e.action==="audit.test")).toBe(true)
    expect(JSON.stringify(result.body)).not.toContain("NOT_RETURNED")
    expect(JSON.stringify(result.body)).not.toContain("FOREIGN")
    expect((await request(app).get(adminApi).set(bearer("dev-manager-sfax"))).status).toBe(403)
    const config=(await request(app).get(adminApi+"/configuration").set(bearer("dev-admin"))).body
    config.alertPolicy.emailEnabled=true
    config.schedules=[{title:"Test",agency:"Sfax",sections:["sales"],cadence:"weekly",enabled:true,emailEnabled:true}]
    expect((await request(app).post(adminApi+"/configuration/preview").set(bearer("dev-admin")).send(config)).status).toBe(200)
    expect((await request(app).post(adminApi+"/configuration/restore").set(bearer("dev-admin")).send({configuration:config,confirm:false})).status).toBe(400)
    expect((await request(app).post(adminApi+"/configuration/restore").set(bearer("dev-admin")).send({configuration:config,confirm:true})).status).toBe(200)
    const restored=(await request(app).get(adminApi+"/configuration").set(bearer("dev-admin"))).body
    expect(restored.alertPolicy.emailEnabled).toBe(false)
    expect(restored.schedules[0]).toMatchObject({enabled:false,emailEnabled:false})
  })
})
