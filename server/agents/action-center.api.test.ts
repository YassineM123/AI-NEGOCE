import {describe,it,expect} from "vitest"
import request from "supertest"
import {bearer,makeApp} from "../../tests/qa/support/harness.js"
import {defaultDataset,type Dataset} from "../services.js"
import {AgenticWorkspace} from "./workspace.js"
import {ALERT_DEFAULTS,evaluateAgencyAlerts} from "./alert-engine.js"
import {dispatchAlertDelivery,configuredAlertChannels} from "./alert-delivery.js"

const base="/api/v1/agentic/workspace"
const admin={id:"usr-admin",role:"admin",agencies:["*"]}
const stamp=(d:Date)=>d.toISOString().slice(0,10)
const ago=(days:number)=>stamp(new Date(Date.now()-days*86400000))
function fixture():Dataset{
  const data=defaultDataset(),today=new Date()
  const month=(offset:number)=>stamp(new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+offset,5)))
  const asOf=stamp(today)
  const line=(id:string,date:string,agency:string,customerId:string,productId:string,revenue:number,cost:number|null)=>({
    id,invoiceId:id,date,agency,customer:customerId,customerId,product:productId,productId,family:"QA",
    representative:"QA",revenue,cost,status:"posted" as const,quantity:1
  })
  data.sales=[line("old",ago(160),"Sfax","OLD-VIP","MARGIN",2500,2400),
    line("prev",month(-2),"Sfax","ACTIVE","MARGIN",10000,9600),
    line("last",month(-1),"Sfax","ACTIVE","MARGIN",1000,980),
    line("unknown",month(-1),"Sfax","ACTIVE","NO-COST",500,null),
    line("secret",month(-1),"Tunis Centre","SECRET-CUSTOMER","SECRET-SKU",90000,1000)]
  data.inventory=[{reference:"LOW-SKU",product:"Article QA",agency:"Sfax",quantity:1,reorderPoint:10,unitCost:10},
    {reference:"SECRET-SKU",product:"Secret",agency:"Tunis Centre",quantity:1,reorderPoint:10,unitCost:1}]
  data.receivables=[{invoiceId:"LATE-INVOICE",agency:"Sfax",customer:"Client QA",customerId:"ACTIVE",
    date:ago(60),dueDate:ago(20),outstanding:2000}]
  data.metadata={...data.metadata,asOf,lastUpdated:today.toISOString(),source:"Sandbox QA P1"}
  return data
}
const scan=(app:ReturnType<typeof makeApp>["app"])=>request(app).post(base+"/signals/scan").set(bearer("dev-admin")).send({})
const list=(app:ReturnType<typeof makeApp>["app"],role="dev-admin")=>request(app).get(base+"/signals").set(bearer(role))
describe("Action Center P1",()=>{
  it("detects the five scoped risks and abstains without cost/history",()=>{
    const data=fixture()
    const signals=evaluateAgencyAlerts(data,"Sfax",ALERT_DEFAULTS)
    expect(signals.map(s=>s.kind).sort()).toEqual(["important_customer_inactive","low_margin","overdue_receivables","revenue_decline","stock_below_reorder"])
    expect(JSON.stringify(signals)).not.toContain("SECRET")
    expect(signals.find(s=>s.kind==="low_margin")?.fact.evidence).toEqual(["product:Sfax:MARGIN"])
    expect(evaluateAgencyAlerts({...data,sales:[],inventory:[],receivables:[]},"Sfax",ALERT_DEFAULTS)).toEqual([])
    expect(evaluateAgencyAlerts(data,"Sfax",{...ALERT_DEFAULTS,enabled:false})).toEqual([])
  })
  it("persists alerts, limits access, deduplicates and completes separated human review",async()=>{
    const {app}=makeApp({data:fixture()})
    const first=await scan(app)
    expect(first.status).toBe(200)
    expect(first.body.created).toBeGreaterThanOrEqual(5)
    const repeated=await scan(app)
    expect(repeated.body.created).toBe(0)
    const manager=await list(app,"dev-manager-sfax")
    expect(manager.status).toBe(200)
    expect(manager.body.signals).toHaveLength(5)
    expect(JSON.stringify(manager.body)).not.toContain("SECRET")
    expect((await list(app,"dev-commercial-tunis")).status).toBe(403)
    const all=await list(app)
    const secret=all.body.signals.find((s:{agency:string})=>s.agency==="Tunis Centre")
    const denied=await request(app).post(base+"/signals/"+secret.id+"/mission").set(bearer("dev-manager-sfax")).send({})
    expect(denied.status).toBe(404)
    const signal=manager.body.signals.find((s:{kind:string})=>s.kind==="stock_below_reorder")
    const path=base+"/signals/"+signal.id+"/mission"
    expect((await request(app).post(path).set(bearer("dev-admin")).send({title:"forged"})).status).toBe(400)
    const draft=await request(app).post(path).set(bearer("dev-admin")).send({})
    expect(draft.status).toBe(201)
    expect(draft.body.erpWrites).toBe(0)
    const m=draft.body.mission
    expect(m.status).toBe("draft")
    expect(m.alertOrigin.fact.evidence).toEqual(["stock:Sfax:LOW-SKU"])
    const duplicate=await request(app).post(path).set(bearer("dev-manager-sfax")).send({})
    expect(duplicate.status).toBe(200)
    expect(duplicate.body.mission.id).toBe(m.id)
    const run=await request(app).post(base+"/missions/"+m.id+"/run").set(bearer("dev-admin")).send({expectedVersion:1})
    expect(run.status).toBe(200)
    expect(run.body.erpWrites).toBe(0)
    expect(run.body.mission.lastRun.trace.steps[1].tool).toBe("alerts.recommendation_review")
    expect(run.body.approval.evidence).toEqual(m.alertOrigin.fact.evidence)
    const review=base+"/approvals/"+run.body.approval.id+"/review"
    expect((await request(app).post(review).set(bearer("dev-admin")).send({expectedVersion:1,decision:"approved"})).status).toBe(403)
    const approved=await request(app).post(review).set(bearer("dev-manager-sfax")).send({expectedVersion:1,decision:"approved",comment:"Vérifié"})
    expect(approved.status).toBe(200)
    expect(approved.body.erpWriteExecuted).toBe(false)
    const tracked=(await list(app)).body.signals.find((s:{id:string})=>s.id===signal.id)
    expect(tracked.approval.status).toBe("approved")
    const exported=await request(app).get(base+"/actions/"+tracked.action.id+"/export").set(bearer("dev-manager-sfax"))
    expect(exported.status).toBe(200)
    expect(exported.body.erpWriteExecuted).toBe(false)
  })
  it("rejects stale evidence before drafting and before approval; a fresh scan restores a current draft",async()=>{
    const data=fixture(),{app}=makeApp({data})
    await scan(app)
    let alert=(await list(app)).body.signals.find((s:{kind:string;agency:string})=>s.kind==="stock_below_reorder"&&s.agency==="Sfax")
    const post=(id:string)=>request(app).post(base+"/signals/"+id+"/mission").set(bearer("dev-admin")).send({})
    data.inventory[0].quantity=2
    expect((await post(alert.id)).status).toBe(409)
    expect((await scan(app)).status).toBe(200)
    alert=(await list(app)).body.signals.find((s:{kind:string;agency:string})=>s.kind==="stock_below_reorder"&&s.agency==="Sfax")
    const draft=await post(alert.id)
    expect(draft.status).toBe(201)
    const run=await request(app).post(base+"/missions/"+draft.body.mission.id+"/run").set(bearer("dev-admin")).send({expectedVersion:1})
    expect(run.status).toBe(200)
    data.inventory[0].quantity=3
    const approval=await request(app).post(base+"/approvals/"+run.body.approval.id+"/review").set(bearer("dev-manager-sfax")).send({expectedVersion:1,decision:"approved",comment:"Revu"})
    expect(approval.status).toBe(409)
  })
  it("queues opt-in channel notifications once, fails closed without relay and never exports business content",async()=>{
    const {store}=makeApp(),workspace=new AgenticWorkspace(store),org="demo-fictive",data=fixture()
    await workspace.updateAlertPolicy(org,admin,{...ALERT_DEFAULTS,emailEnabled:true,whatsappEnabled:true})
    await workspace.scanSignals(org,data,new Date().toISOString(),["Sfax"])
    await workspace.scanSignals(org,data,new Date().toISOString(),["Sfax"])
    const claimed=await workspace.claimAlertDeliveries(org,new Date().toISOString(),20)
    expect(claimed).toHaveLength(10)
    expect(new Set(claimed.map(d=>d.id)).size).toBe(10)
    expect(await workspace.claimAlertDeliveries(org,new Date().toISOString(),20)).toEqual([])
    const item=claimed.find(x=>x.channel==="email")!
    const env={NODE_ENV:"test",AGENTIC_ALERT_EXTERNAL_SANDBOX:"1",
      AGENTIC_ALERT_EMAIL_WEBHOOK:"https://relay.example.test/email",AGENTIC_ALERT_EMAIL_TOKEN:"qa-only-relay-token",
      AGENTIC_ALERT_ROUTES_JSON:JSON.stringify({"demo-fictive":{Sfax:{email:"qa@example.test"}}})}
    expect(configuredAlertChannels(env,org,["Sfax","Tunis Centre"])).toEqual([{agency:"Sfax",email:true,whatsapp:false},{agency:"Tunis Centre",email:false,whatsapp:false}])
    let calls=0
    const send:typeof fetch=async(_url,init)=>{
      calls++;const body=JSON.parse(String(init?.body))
      expect(body.recipient).toBe("qa@example.test")
      expect(Object.keys(body).sort()).toEqual(["channel","message","notificationId","recipient"])
      expect(String(init?.body)).not.toContain("LOW-SKU")
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(item.id)
      return new Response("",{status:202})
    }
    expect((await dispatchAlertDelivery(org,item,{...env,NODE_ENV:"production"},send)).status).toBe("unconfigured")
    expect((await dispatchAlertDelivery("other-org",item,env,send)).status).toBe("unconfigured")
    expect(calls).toBe(0)
    const result=await dispatchAlertDelivery(org,item,env,send)
    expect(result.status).toBe("accepted")
    expect(calls).toBe(1)
    expect(await workspace.completeAlertDelivery(org,item.id,result)).toBe(true)
    expect(await workspace.completeAlertDelivery(org,item.id,result)).toBe(false)
    expect((await dispatchAlertDelivery(org,item,env,async()=>{throw Error("timeout")})).status).toBe("unknown")
  })
})
