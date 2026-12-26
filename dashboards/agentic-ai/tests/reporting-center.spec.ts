import {test,expect} from "@playwright/test"

test("P2 reporting: generate, preview, download, schedule and administer",async({page})=>{
  const now="2026-12-26T08:00:00.000Z",asOf="2026-12-25"
  let reports:Record<string,unknown>[]=[]
  let schedules:Record<string,unknown>[]=[]
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method()
    const ok=(body:unknown,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)})
    if(path.endsWith("/auth/dev-session"))return ok({token:"test-reporting"})
    if(path.endsWith("/platform/context"))return ok({contractVersion:"1.0",generatedAt:now,
      principal:{id:"admin-qa",organizationId:"demo-fictive",role:"admin",agencies:"*"},
      permissions:["analytics.bi.read","analytics.ds.read","agentic.read"],platforms:{bi:{status:"available"},dataScience:{status:"available",modelServingVerified:false},agentic:{status:"available",executionMode:"read_only"}}})
    if(path.endsWith("/agentic/revenue-growth/opportunities"))return ok({agent:"revenue_growth",status:"no_data",executionMode:"read_only",
      snapshot:{asOf,source:"QA",scope:"*",current:{from:asOf,to:asOf},previous:{from:asOf,to:asOf}},analysis:{customersAnalyzed:0,opportunitiesFound:0,returned:0},opportunities:[],warnings:[]})
    if(path.endsWith("/reporting/context"))return ok({sections:["sales","finance","stock","forecast","operations"],globalAdmin:true,schedulesAvailable:true,workerEnabled:false,persistence:"memory",historyLimit:100})
    if(path.endsWith("/reporting/reports")&&method==="POST"){
      const p=route.request().postDataJSON()
      expect(p.sections).toEqual(["sales"])
      expect(p.title).toBe("Rapport de pilotage")
      const r={id:"report-qa",title:p.title,scope:"*",agency:p.agency,from:p.from,to:p.to,effectiveTo:asOf,asOf,source:"Sandbox QA",snapshotId:"qa-snapshot",createdAt:now,synthetic:true,sections:[{key:"sales",title:"Ventes & activité",metrics:[{label:"CA net HT",value:123.456,unit:"TND"}]}],warnings:["Source sandbox"]}
      reports=[r];return ok(r,201)
    }
    if(path.endsWith("/reporting/reports"))return ok({reports})
    if(path.endsWith("/reporting/reports/report-qa/pdf"))return route.fulfill({status:200,contentType:"application/pdf",body:"%PDF-1.4\n%%EOF"})
    if(path.endsWith("/reporting/schedules")&&method==="POST"){
      const p=route.request().postDataJSON()
      expect(p.enabled).toBe(false)
      schedules=[{...p,id:"schedule-qa"}];return ok(schedules[0],201)
    }
    if(path.endsWith("/reporting/schedules"))return ok({schedules})
    if(path.endsWith("/administration/source"))return ok({source:"Sandbox QA",asOf,lastUpdated:now,revision:1,snapshotId:"qa-snapshot",salesRows:1,stockRows:0,receivableRows:0})
    if(path.endsWith("/administration"))return ok({users:[{id:"admin-qa",displayName:"Admin QA",role:"admin",agencies:["*"],lastSeenAt:now}],events:[],roles:[{role:"admin",permissions:["analytics.bi.read"]}],
      performance:{missions:0,reviewed:0,pending:0,approved:0,rejected:0,signals:0,openSignals:0,manualHandoffs:0,avgExecutionSeconds:null,avgReviewSeconds:null,llmResponses:0,tokenMeasuredResponses:0,measuredTokens:null,agents:[]},alertPolicy:{revenueDeclinePercent:20,overdueTnd:1000,inactiveDays:90,lowMarginPercent:10},
      reports:1,schedules:1,quotaToday:0,persistence:"memory",storageHealthy:true,llmConfigured:false,synthetic:true,reportingWorkerConfigured:false,userLimit:200,auditLimit:200})
    if(path.endsWith("/missions"))return ok({missions:[]})
    if(path.endsWith("/approvals"))return ok({approvals:[]})
    if(path.endsWith("/notifications"))return ok({notifications:[],unread:0})
    if(path.endsWith("/status"))return ok({persistence:"memory",llmConfigured:false,notifications:"in_app"})
    return ok({error:{message:"Not mocked"}},503)
  })
  await page.goto("/suite")
  await page.getByRole("button",{name:"Connecter sandbox",exact:true}).first().click()
  await expect(page.getByRole("button",{name:"Déconnecter",exact:true})).toBeVisible()
  await page.getByRole("button",{name:"Agentic AI",exact:true}).click()
  await page.getByRole("button",{name:"Reporting Center",exact:true}).click()
  await expect(page.getByRole("heading",{name:"Nouveau rapport"})).toBeVisible()
  await page.getByRole("button",{name:"Générer le rapport",exact:true}).click()
  const preview=page.locator(".p2-preview")
  await expect(preview.getByText("CA net HT",{exact:true})).toBeVisible()
  await expect(preview.getByText("qa-snapshot",{exact:true})).toBeVisible()
  const dl=page.waitForEvent("download")
  await preview.getByRole("button",{name:"PDF",exact:true}).click()
  expect((await dl).suggestedFilename()).toBe("AI-NEGOCE-report-qa.pdf")
  await page.getByRole("button",{name:"Planification",exact:true}).click()
  await page.getByRole("button",{name:"Enregistrer",exact:true}).click()
  await expect(page.getByRole("cell",{name:"Rapport périodique",exact:false})).toBeVisible()
  await page.getByRole("button",{name:"Administration",exact:true}).click()
  await expect(page.getByRole("heading",{name:"État des services"})).toBeVisible()
  await page.getByRole("button",{name:"Utilisateurs & droits",exact:true}).click()
  await expect(page.getByText("Admin QA",{exact:true})).toBeVisible()
})
