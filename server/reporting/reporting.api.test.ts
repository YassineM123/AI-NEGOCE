import {describe,it,expect} from "vitest"
import request from "supertest"
import {makeApp,bearer} from "../../tests/qa/support/harness.js"
import {defaultDataset,type Dataset} from "../services.js"
import {AgenticWorkspace} from "../agents/workspace.js"
import {reportFingerprint,scheduleWindow,type SavedReport} from "./model.js"
import {pdfSafeText,reportPdf,reportXlsx} from "./exports.js"
import {openPdf} from "../ocr/pdf.js"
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

// ---- TST-05 / REP-01 / REP-04: the exported files are read back and compared with the JSON report.
/** Reader for the uncompressed (stored) archive written by reportXlsx. */
function unzipStored(buffer:Buffer){
  const files:Record<string,string>={}
  let offset=0
  while(buffer.readUInt32LE(offset)===0x04034b50){
    expect(buffer.readUInt16LE(offset+8)).toBe(0)
    const size=buffer.readUInt32LE(offset+18),name=buffer.readUInt16LE(offset+26),extra=buffer.readUInt16LE(offset+28)
    const start=offset+30+name+extra
    files[buffer.subarray(offset+30,offset+30+name).toString("utf8")]=buffer.subarray(start,start+size).toString("utf8")
    offset=start+size
  }
  return files
}
const unescapeXml=(s:string)=>s.replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&amp;/g,"&")
type ReadCell={style:number;value:string|number}
function sheetRows(xml:string):ReadCell[][]{
  return [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/g)].map(row=>
    [...row[1].matchAll(/<c r="[A-Z]+\d+"(?: s="(\d+)")?(?: t="inlineStr")?>(?:<v>([^<]*)<\/v>|<is><t xml:space="preserve">([^<]*)<\/t><\/is>)<\/c>/g)]
      .map(c=>({style:c[1]?Number(c[1]):0,value:c[2]!==undefined?Number(c[2]):unescapeXml(c[3])})))
}
function readWorkbook(buffer:Buffer){
  const files=unzipStored(buffer)
  const names=[...files["xl/workbook.xml"].matchAll(/<sheet name="([^"]*)"/g)].map(m=>unescapeXml(m[1]))
  return {names,sheets:names.map((_,i)=>sheetRows(files["xl/worksheets/sheet"+(i+1)+".xml"])),styles:files["xl/styles.xml"]}
}
/** Text of each page in drawing order, whitespace removed (labels and values wrap on several lines). */
async function pdfPages(buffer:Buffer){
  const doc=await openPdf(buffer),pages:string[]=[]
  for(let n=1;n<=doc.numPages;n++){
    const content=await (await doc.getPage(n)).getTextContent()
    pages.push((content.items as {str?:string}[]).map(i=>i.str??"").join("").replace(/\s/g,""))
  }
  return pages
}
/** Independent French rendering of a figure, whitespace removed: 1300.5 TND → "1300,500TND". */
const printed=(value:number,unit?:string)=>(unit==="TND"?value.toFixed(3):String(Math.round(value*100)/100)).replace(".",",")+(unit??"")
const compact=(s:string)=>pdfSafeText(s).text.replace(/\s/g,"")

/**
 * Sfax, December 2026 (as-of 25/12): R1 10/12 1000 HT cost 600 (client c1) · R2 20/12 500.5 HT
 * cost 300.25 (client c2) · RA 22/12 credit note −200 HT cost −120 (client c1).
 * R1 is settled by 1190 TTC on 18/12; R2 leaves 595.595 TTC open, due on 21/12.
 */
function exportFixture():Dataset{
  const d=defaultDataset()
  const sale=(id:string,date:string,revenue:number,cost:number,customerId:string,kind:"invoice"|"credit_note"="invoice")=>({id,invoiceId:id,date,agency:"Sfax",customer:"Client "+customerId,customerId,product:"Produit",productId:"p",family:"QA",representative:"QA",revenue,cost,kind,status:"posted" as const,quantity:1})
  return {...d,
    sales:[sale("R1","2026-12-10",1000,600,"c1"),sale("R2","2026-12-20",500.5,300.25,"c2"),sale("RA","2026-12-22",-200,-120,"c1","credit_note")],
    receivables:[{invoiceId:"R2",agency:"Sfax",customer:"Client c2",customerId:"c2",date:"2026-12-20",dueDate:"2026-12-21",outstanding:595.595}],
    collections:[{id:"PAY1",invoiceId:"R1",agency:"Sfax",customerId:"c1",date:"2026-12-18",amountTnd:1190}],
    inventory:[{reference:"A",product:"Article A",agency:"Sfax",quantity:3,reorderPoint:2,unitCost:10.5},{reference:"B",product:"Article B",agency:"Sfax",quantity:0,reorderPoint:2,unitCost:99}],
    supplierDocuments:[],
    metadata:{...d.metadata,asOf:"2026-12-25",lastUpdated:"2026-12-25T12:00:00Z",source:"Sandbox QA exports"}}
}
const exportInput={title:"Rapport شركة النور",agency:"Sfax",sections:["sales","finance","stock"],from:"2026-12-01",to:"2026-12-31"}
describe("Report exports are reproducible and read back (REP-01, REP-04, TST-05)",()=>{
  const metric=(r:SavedReport,section:number,label:string)=>{
    const m=r.sections[section].metrics.find(x=>x.label===label)
    expect(m,label).toBeDefined()
    return m!
  }
  it("two generations of the same report carry the same content fingerprint",async()=>{
    const data=exportFixture(),{app}=makeApp({data})
    const post=()=>request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send(exportInput)
    const first=(await post()).body as SavedReport,second=(await post()).body as SavedReport
    expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(second.id).not.toBe(first.id)
    expect(second.fingerprint).toBe(first.fingerprint)
    expect(reportFingerprint(first)).toBe(first.fingerprint)
    expect(first.datasetRevision).toBeNull()
    // The stored history serves the same fingerprint.
    const history=(await request(app).get(base+"/reports").set(bearer("dev-manager-sfax"))).body.reports as SavedReport[]
    expect(history.map(r=>r.fingerprint)).toEqual([first.fingerprint,first.fingerprint])
    // One millime more on one sale, or another dataset revision: another fingerprint.
    data.sales[0].revenue=1000.001
    const changed=(await post()).body as SavedReport
    expect(changed.fingerprint).not.toBe(first.fingerprint)
    expect(reportFingerprint({...first,datasetRevision:2})).not.toBe(first.fingerprint)
    expect(reportFingerprint({...first,title:"Autre titre",id:"x",createdAt:"2030-01-01T00:00:00Z"} as SavedReport)).toBe(first.fingerprint)
  })
  it("serves hand-computed figures in the JSON report",async()=>{
    const {app}=makeApp({data:exportFixture()})
    const r=(await request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send(exportInput)).body as SavedReport
    expect(metric(r,0,"CA net HT").value).toBe(1300.5) // 1000 + 500.5 − 200
    expect(metric(r,0,"Documents de vente").value).toBe(3)
    expect(metric(r,0,"Nombre de factures").value).toBe(2)
    expect(metric(r,0,"Nombre d'avoirs").value).toBe(1)
    expect(metric(r,0,"Montant des avoirs HT").value).toBe(200)
    expect(metric(r,0,"Panier moyen HT").value).toBe(750.25) // (1000 + 500.5) / 2
    expect(metric(r,1,"Marge brute HT").value).toBe(520.25) // 1300.5 − (600 + 300.25 − 120)
    expect(metric(r,1,"Taux de marque").value).toBeCloseTo(40.0038,4) // 520.25 / 1300.5
    expect(metric(r,1,"Créances nées dans la période").value).toBe(595.595)
    expect(metric(r,1,"Créances nées dans la période — échu").value).toBe(595.595)
    expect(metric(r,1,"Encours clients à la date d’arrêté").value).toBe(595.595)
    expect(metric(r,1,"Encaissements clients constatés").value).toBe(1190)
    expect(metric(r,1,"Délai réel moyen de règlement").value).toBe(8) // 10/12 → 18/12
    expect(metric(r,1,"DSO (méthode par épuisement)")).toMatchObject({value:null,note:"N/D : invoiced_ttc_not_provided"})
    expect(metric(r,2,"Valeur du stock").value).toBe(31.5) // 3 × 10.5
    expect(metric(r,2,"Positions sous seuil").value).toBe(1)
    expect(metric(r,2,"Ruptures (stock nul ou négatif)").value).toBe(1)
    expect(metric(r,2,"Stock dormant")).toMatchObject({value:null,note:"N/D : stock_movements_not_provided"})
  })
  it("XLSX: French tabs, number formats and every metric equal to the JSON report",async()=>{
    const {app}=makeApp({data:exportFixture()})
    const r=(await request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send(exportInput)).body as SavedReport
    const download=await request(app).get(base+"/reports/"+r.id+"/xlsx").set(bearer("dev-manager-sfax")).buffer(true).parse((res,done)=>{
      const chunks:Buffer[]=[];res.on("data",(c:Buffer)=>chunks.push(c));res.on("end",()=>done(null,Buffer.concat(chunks)))})
    expect(download.status).toBe(200)
    const book=readWorkbook(download.body as Buffer)
    expect(book.names).toEqual(["Provenance","Ventes","Finance","Stock et achats"])
    expect(book.styles).toContain('<numFmt numFmtId="164" formatCode="#,##0.000"/>')
    expect(book.styles).toContain('<numFmt numFmtId="165" formatCode="#,##0.00"/>')
    const provenance=new Map(book.sheets[0].map(row=>[row[0].value,row[1].value]))
    expect(provenance.get("AI-NÉGOCE — Rapport")).toBe("Rapport شركة النور") // exact Unicode text
    expect(provenance.get("Empreinte SHA-256")).toBe(r.fingerprint)
    expect(provenance.get("Révision du jeu de données")).toBe("N/D")
    expect(provenance.get("Arrêté")).toBe("2026-12-25")
    let compared=0
    r.sections.forEach((section,index)=>{
      const rows=book.sheets[index+1]
      expect(rows[0].map(c=>c.value)).toEqual(["Indicateur","Valeur","Unité","Note"])
      expect(rows.at(-1)!.slice(0,2).map(c=>c.value)).toEqual(["Empreinte SHA-256 du rapport",r.fingerprint])
      expect(rows).toHaveLength(section.metrics.length+2)
      section.metrics.forEach((m,i)=>{
        const [label,value,unit,note]=rows[i+1]
        expect(label.value).toBe(m.label)
        expect(unit.value).toBe(m.unit??"")
        expect(note.value).toBe(m.note??"")
        if(typeof m.value!=="number")expect(value.value).toBe(m.value??"N/D")
        else if(m.unit==="TND"){expect(value.value).toBe(m.value);expect(value.style).toBe(2)}
        else if(m.unit===undefined){expect(value.value).toBe(m.value);expect(value.style).toBe(4)}
        else{expect(value.value).toBe(Math.round(m.value*100)/100);expect(value.style).toBe(3)}
        compared++
      })
    })
    expect(compared).toBeGreaterThan(30)
    // Hand-checked cells: an amount keeps 3 decimals, a rate is rounded to 2.
    const finance=new Map(book.sheets[2].map(row=>[row[0].value,row[1]]))
    expect(finance.get("Marge brute HT")).toEqual({style:2,value:520.25})
    expect(finance.get("Taux de marque")).toEqual({style:3,value:40})
    expect(finance.get("DSO (méthode par épuisement)")).toEqual({style:0,value:"N/D"})
  })
  it("PDF: every metric, the fingerprint and a flag for unprintable characters",async()=>{
    const {app}=makeApp({data:exportFixture()})
    const r=(await request(app).post(base+"/reports").set(bearer("dev-manager-sfax")).send(exportInput)).body as SavedReport
    const pages=await pdfPages(reportPdf(r))
    const all=pages.join("")
    expect(pages.length).toBeGreaterThan(1)
    for(const page of pages)expect(page).toContain("EmpreinteSHA-256"+r.fingerprint)
    let compared=0
    for(const section of r.sections){
      expect(all).toContain(compact(section.title))
      for(const m of section.metrics){
        const value=m.value===null?"N/D":typeof m.value==="number"?printed(m.value,m.unit):compact(m.value)
        expect(all,m.label).toContain(compact(m.label)+value)
        compared++
      }
    }
    expect(compared).toBeGreaterThan(30)
    // Hand-written key figures, as printed.
    expect(all).toContain("CAnetHT1300,500TND")
    expect(all).toContain("PaniermoyenHT750,250TND")
    expect(all).toContain("Tauxdemarque40%")
    expect(all).toContain("Valeurdustock31,500TND")
    // Arabic cannot be printed with the standard Latin-1 font: flagged, never silently dropped.
    expect(pdfSafeText("Rapport شركة النور")).toEqual({text:"Rapport [?] [?]",lost:9})
    expect(pdfSafeText("Société Łódź → œuvre ≥ 5 €")).toEqual({text:"Société Lódz  >  oeuvre >= 5 EUR",lost:0})
    expect(all).toContain("Rapport[?][?]")
    expect(all).toContain("9caractère(s)horsLatin-1")
    expect(all).not.toContain("شركة")
  })
})
