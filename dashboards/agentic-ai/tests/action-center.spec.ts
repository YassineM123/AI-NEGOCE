import {test,expect} from "@playwright/test"

test("Action Center: a verified alert becomes a draft and waits for another reviewer",async({page})=>{
  const now=new Date().toISOString(),asOf=now.slice(0,10)
  let mission:null|{id:string;status:string;version:number;createdBy:string;title:string}=null
  let approval:null|{id:string;status:string;version:number;requestedBy:string}=null
  const policy={enabled:true,revenueDeclinePercent:20,overdueTnd:1000,stockAlertEnabled:true,cooldownDays:7,inactiveDays:90,
    importantCustomerMinTnd:1000,lowMarginPercent:10,inactiveAlertEnabled:true,marginAlertEnabled:true,emailEnabled:false,whatsappEnabled:false}
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname
    const method=route.request().method()
    const ok=(value:unknown)=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(value)})
    if(path.endsWith("/auth/dev-session"))return ok({token:"test-action-center"})
    if(path.endsWith("/platform/context"))return ok({contractVersion:"1.0",generatedAt:now,
      principal:{id:"admin-qa",organizationId:"demo-fictive",role:"admin",agencies:"*"},
      permissions:["analytics.bi.read","analytics.ds.read","agentic.read"],
      platforms:{bi:{status:"available"},dataScience:{status:"available",modelServingVerified:false},agentic:{status:"available",executionMode:"read_only"}}})
    if(path.endsWith("/agentic/revenue-growth/opportunities"))return ok({agent:"revenue_growth",status:"no_data",executionMode:"read_only",
      snapshot:{asOf,source:"QA",scope:"*",current:{from:asOf,to:asOf},previous:{from:asOf,to:asOf}},
      analysis:{customersAnalyzed:0,opportunitiesFound:0,returned:0},opportunities:[],warnings:[]})
    if(path.endsWith("/signals/policy"))return ok({policy})
    if(path.endsWith("/signals/qa-signal/mission")&&method==="POST"){
      expect(route.request().postDataJSON()).toEqual({})
      mission={id:"qa-mission",status:"draft",version:1,createdBy:"admin-qa",title:"Risque de rupture QA"}
      return ok({mission,created:true,erpWrites:0})
    }
    if(path.endsWith("/missions/qa-mission/run")&&method==="POST"){
      expect(route.request().postDataJSON()).toEqual({expectedVersion:1})
      mission={...mission!,status:"awaiting_approval",version:2}
      approval={id:"qa-approval",status:"pending",version:1,requestedBy:"admin-qa"}
      return ok({mission,approval,erpWrites:0})
    }
    if(path.endsWith("/signals"))return ok({signals:[{id:"qa-signal",kind:"stock_below_reorder",agency:"Sfax",severity:"high",
      title:"Risque de rupture QA",explanation:"Écart au seuil à revalider.",source:"Sandbox QA",asOf,createdAt:now,
      evidence:["stock:Sfax:QA-SKU"],acknowledgedAt:null,candidate:{agent:"supply_chain_intelligence"},fingerprint:"qa-current",
      mission,approval,action:null,deliveries:[]}],channelAvailability:[{agency:"Sfax",email:false,whatsapp:false}]})
    if(path.endsWith("/missions"))return ok({missions:mission?[mission]:[]})
    if(path.endsWith("/approvals"))return ok({approvals:approval?[approval]:[]})
    if(path.endsWith("/actions"))return ok({actions:[]})
    if(path.endsWith("/notifications"))return ok({notifications:[],unread:0})
    if(path.endsWith("/status"))return ok({persistence:"memory",llmConfigured:false,notifications:"in_app"})
    return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{message:"Not mocked"}})})
  })
  await page.goto("/suite")
  await page.getByRole("button",{name:"Connecter sandbox",exact:true}).first().click()
  await expect(page.getByRole("button",{name:"Déconnecter",exact:true})).toBeVisible()
  await page.getByRole("button",{name:"Agentic AI",exact:true}).click()
  await page.getByRole("button",{name:"Actions & validations",exact:true}).click()
  await page.getByRole("tab",{name:"Centre d’actions",exact:true}).click()
  const center=page.locator("[data-action-center]")
  await expect(center).toBeVisible()
  await expect(center.getByRole("button",{name:"Créer une mission",exact:true})).toBeEnabled()
  page.once("dialog",d=>d.accept())
  await center.getByRole("button",{name:"Créer une mission",exact:true}).click()
  await expect(center.getByRole("button",{name:"Revalider et soumettre",exact:true})).toBeEnabled()
  await center.getByRole("button",{name:"Revalider et soumettre",exact:true}).click()
  await expect(center.getByText("Séparation des rôles : un autre responsable doit approuver ce dossier.")).toBeVisible()
  await expect(center.getByRole("button",{name:"Approuver",exact:true})).toHaveCount(0)
  await expect(center.getByText("Sfax — email : non configuré · WhatsApp : non configuré")).toBeVisible()
})
