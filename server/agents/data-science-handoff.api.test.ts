import {describe,expect,it} from "vitest"
import request from "supertest"
import {bearer,makeApp} from "../../tests/qa/support/harness.js"
import {defaultDataset} from "../services.js"

const base="/api/v1/agentic/workspace"
const endpoint=base+"/missions/from-data-science"
function setup(){
  const data=defaultDataset()
  data.inventory=[{reference:"QA-DS-REF",product:"Article test",agency:"Sfax",quantity:2,reorderPoint:10,unitCost:10},
    {reference:"QA-DS-REF",product:"Article test",agency:"Tunis Centre",quantity:100,reorderPoint:10,unitCost:10}]
  const {app}=makeApp({data})
  return {app,data}
}
async function selection(app:ReturnType<typeof makeApp>["app"],agency="Sfax"){
  const response=await request(app).get("/api/v1/analytics/overview?agency="+encodeURIComponent(agency)).set(bearer("dev-admin"))
  expect(response.status).toBe(200)
  return {snapshotId:response.body.snapshotId,viewAgency:agency,selection:{kind:"stock",agency,keys:["QA-DS-REF"]}}
}
describe("Data Science → Agentic handoff",()=>{
  it("creates a scoped idempotent draft and runs the exact verified finding, requiring another human reviewer",async()=>{
    const {app}=setup(),payload=await selection(app,"all")
    payload.selection.agency="Sfax"
    const draft=await request(app).post(endpoint).set(bearer("dev-admin")).send(payload)
    expect(draft.status).toBe(201)
    const m=draft.body.mission
    expect(m.status).toBe("draft")
    expect(draft.body.erpWrites).toBe(0)
    expect(m.dataScienceOrigin.selection.agency).toBe("Sfax")
    expect(m.dataScienceOrigin.fact.evidence).toEqual(["stock:Sfax:QA-DS-REF"])
    expect(JSON.stringify(m)).not.toContain("Tunis Centre")
    const replay=await request(app).post(endpoint).set(bearer("dev-admin")).send(payload)
    expect(replay.status).toBe(200)
    expect(replay.body.mission.id).toBe(m.id)
    const local=await selection(app)
    const localReplay=await request(app).post(endpoint).set(bearer("dev-admin")).send(local)
    expect(localReplay.status).toBe(200)
    expect(localReplay.body.mission.id).toBe(m.id)
    const plan=await request(app).get(base+"/missions/"+m.id+"/plan").set(bearer("dev-admin"))
    expect(plan.status).toBe(200)
    expect(plan.body.plan.tools[0].tool).toBe("data_science.recommendation_review")
    expect(plan.body.plan.erpWriteBudget).toBe(0)
    const run=await request(app).post(base+"/missions/"+m.id+"/run").set(bearer("dev-admin")).send({expectedVersion:1})
    expect(run.status).toBe(200)
    expect(run.body.erpWrites).toBe(0)
    expect(run.body.mission.lastRun.findings).toBe(1)
    expect(run.body.approval.evidence).toEqual(m.dataScienceOrigin.fact.evidence)
    expect(run.body.approval.summary).toBe(m.dataScienceOrigin.fact.explanation)
    const review=base+"/approvals/"+run.body.approval.id+"/review"
    expect((await request(app).post(review).set(bearer("dev-admin")).send({expectedVersion:1,decision:"approved"})).status).toBe(403)
    const approved=await request(app).post(review).set(bearer("dev-manager-sfax")).send({expectedVersion:1,decision:"approved",comment:"Vérifié"})
    expect(approved.status).toBe(200)
    expect(approved.body.erpWriteExecuted).toBe(false)
  })
  it("rejects unauthenticated, unauthorized, forged, stale and client-authored facts",async()=>{
    const {app}=setup(),payload=await selection(app)
    expect((await request(app).post(endpoint).send(payload)).status).toBe(401)
    const post=(body:object,role="dev-admin")=>request(app).post(endpoint).set(bearer(role)).send(body)
    expect((await post(payload,"dev-commercial-tunis")).status).toBe(403)
    expect((await post({...payload,selection:{...payload.selection,agency:"Tunis Centre"}},"dev-manager-sfax")).status).toBe(403)
    expect((await post({...payload,snapshotId:"0".repeat(24)})).status).toBe(409)
    expect((await post({...payload,selection:{...payload.selection,keys:["FAKE"]}})).status).toBe(409)
    expect((await post({...payload,selection:{...payload.selection,fact:{quantity:999}}})).status).toBe(400)
    expect((await post({...payload,title:"Client-authored action"})).status).toBe(400)
    expect((await request(app).get(base+"/missions").set(bearer("dev-admin"))).body.missions).toEqual([])
  })
  it("blocks execution after source changes",async()=>{
    const {app,data}=setup(),payload=await selection(app)
    const created=await request(app).post(endpoint).set(bearer("dev-admin")).send(payload)
    expect(created.status).toBe(201)
    data.inventory[0].quantity=9
    expect((await request(app).post(endpoint).set(bearer("dev-admin")).send(payload)).status).toBe(409)
    const run=await request(app).post(base+"/missions/"+created.body.mission.id+"/run").set(bearer("dev-admin")).send({expectedVersion:1})
    expect(run.status).toBe(409)
  })
})
