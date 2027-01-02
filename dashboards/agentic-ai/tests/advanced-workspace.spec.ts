import { test, expect } from "@playwright/test"

const root="**/api/v1/agentic/workspace"
async function connect(page:import("@playwright/test").Page,period:string|null="T4 2026") {
  await page.route("**/api/v1/auth/dev-session",route=>route.fulfill({
    status:201,contentType:"application/json",body:JSON.stringify({token:"qa-workspace-session"}),
  }))
  await page.route("**/api/v1/platform/context",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify({
      contractVersion:"1.0",generatedAt:"2026-11-21T12:00:00.000Z",
      principal:{id:"reviewer-01",organizationId:"demo-fictive",role:"admin",agencies:"*"},
      permissions:["analytics.bi.read","analytics.ds.read","agentic.read"],
      platforms:{bi:{status:"available"},dataScience:{status:"not_configured",modelServingVerified:false},
        agentic:{status:"available",executionMode:"read_only"}},
    }),
  }))
  await page.goto("/")
  // New missions are created on the displayed period; existing dossiers are listed whatever it is.
  if(period)await page.getByRole("combobox",{name:"Période",exact:true}).selectOption(period)
  await page.getByRole("button",{name:"Plateformes BI / DS"}).click()
  await page.getByRole("button",{name:"Connecter la session sandbox"}).click()
}

test("creates a persistent mission through the backend instead of local demo state",async({page})=>{
  const items:Array<Record<string,unknown>>=[]
  await page.route(root+"/missions",async route=>{
    if(route.request().method()==="POST"){
      const body=route.request().postDataJSON() as Record<string,unknown>
      const row={id:"2a50abcc-47b3-41ee-b2f5-222220000001",...body,
        createdBy:"reviewer-01",status:"draft",version:1,
        createdAt:"2026-11-21T09:00:00.000Z",updatedAt:"2026-11-21T09:00:00.000Z",
        lastRun:null,dueAt:null}
      items.push(row)
      return route.fulfill({status:201,contentType:"application/json",body:JSON.stringify({mission:row})})
    }
    return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({missions:items})})
  })
  await connect(page)
  await page.getByRole("button",{name:"Centre de missions"}).click()
  await expect(page.getByRole("heading",{name:"Nouvelle mission"})).toBeVisible()
  await page.getByRole("textbox",{name:"Titre"}).fill("Réviser la trésorerie de Sfax")
  await page.getByRole("textbox",{name:"Objectif"}).fill("Analyser les créances et proposer une revue humaine")
  await page.getByRole("button",{name:"Créer et enregistrer"}).click()
  await expect(page.getByText("Réviser la trésorerie de Sfax")).toBeVisible()
  expect(items).toHaveLength(1)
  expect(items[0].agent).toBe("revenue_growth")
  await expect(page.getByText("Brouillon",{exact:true}).first()).toBeVisible()
})

test("uses server approvals, notifications and agent chat, with no ERP writeback",async({page})=>{
  let decision=""
  const approval={
    id:"c26fda34-9e56-4dbb-8f3c-222220000002",missionId:"2a50abcc-47b3-41ee-b2f5-222220000001",
    agency:"Sfax",agent:"financial_strategy",requestedBy:"requester-02",
    from:"2026-10-01",to:"2026-12-31",
    status:"pending",version:1,actionType:"review_collection",summary:"Revue créances Sfax",
    evidence:["INV-101"],createdAt:"2026-11-21T09:00:00.000Z",reviewedBy:null,comment:null,
  }
  await page.route(root+"/approvals",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify({approvals:[{...approval,status:decision||"pending",version:decision?2:1}]}),
  }))
  await page.route(root+"/approvals/"+approval.id+"/review",async route=>{
    const body=route.request().postDataJSON() as {decision:string}
    decision=body.decision
    return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
      approval:{...approval,status:decision,version:2},erpWriteExecuted:false,
    })})
  })
  const note={id:"d4c649ec-cc45-4ddf-86e6-222220000003",agency:"Sfax",
    kind:"approval",title:"Approbation requise",message:"Revue créances Sfax",
    missionId:approval.missionId,createdAt:"2026-11-21T11:00:00.000Z",
    readBy:[],recipientId:null,audience:"reviewer"}
  let isRead=false
  await page.route(root+"/notifications",route=>route.fulfill({
    status:200,contentType:"application/json",
    body:JSON.stringify({notifications:[{...note,readBy:isRead?["reviewer-01"]:[]}],unread:isRead?0:1}),
  }))
  await page.route(root+"/notifications/"+note.id+"/read",route=>{
    isRead=true;return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({notification:{...note,readBy:["reviewer-01"]}})})
  })
  const messages:Array<Record<string,unknown>>=[]
  await page.route(root+"/chat/financial_strategy?*",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify({messages}),
  }))
  await page.route(root+"/chat/financial_strategy",async route=>{
    const data=route.request().postDataJSON() as {message:string}
    messages.push({id:"qa-u",role:"user",content:data.message,
      createdAt:"2026-11-21T12:00:00.000Z",sources:[],model:null})
    messages.push({id:"qa-a",role:"assistant",content:"Consultez les créances de Sfax et les justificatifs.",
      sources:["INV-101"],model:"test-provider",createdAt:"2026-11-21T12:00:01.000Z"})
    return route.fulfill({status:200,contentType:"application/json",
      body:JSON.stringify({message:messages[1],mode:"llm_grounded",erpWrites:0})})
  })
  await connect(page)
  await page.getByRole("button",{name:"Décisions et approbations"}).click()
  await expect(page.getByText("Revue créances Sfax")).toBeVisible()
  await page.getByRole("button",{name:"Approuver le brouillon"}).click()
  await expect(page.getByText("Approuvée",{exact:true})).toBeVisible()
  await expect(page.getByText("approved",{exact:true})).toHaveCount(0)
  expect(decision).toBe("approved")
  await page.getByRole("button",{name:"Notifications",exact:true}).first().click()
  await expect(page.getByText("Approbation requise")).toBeVisible()
  await page.getByRole("button",{name:"Marquer lue"}).click()
  expect(isRead).toBe(true)
  await page.getByRole("button",{name:"Mes agents"}).click()
  await page.getByRole("button",{name:"Parler"}).nth(1).click()
  await expect(page.getByRole("heading",{name:"Conversation — Financial Strategy"})).toBeVisible()
  await page.getByRole("textbox",{name:"Message à Financial Strategy"}).fill("Explique cette créance")
  await page.getByRole("button",{name:"Envoyer"}).first().click()
  await expect(page.getByText("Consultez les créances de Sfax et les justificatifs.")).toBeVisible()
  await expect(page.getByText("INV-101",{exact:false})).toBeVisible()
})

// ---- Audit AG-06, AG-07, AG-09 and AG-04 ---------------------------------------------------

const missionOf=(id:string,over:Record<string,unknown>)=>({
  id,agency:"Sfax",agent:"financial_strategy",title:"Mission "+id.slice(-1),objective:"Objectif de la mission",
  createdBy:"requester-02",status:"awaiting_approval",version:3,dueAt:null,
  createdAt:"2026-08-02T09:00:00.000Z",updatedAt:"2026-08-02T09:05:00.000Z",lastRun:null,...over,
})

test("missions and approvals created on another period stay listed, each with its own period",async({page})=>{
  const summer=missionOf("2a50abcc-47b3-41ee-b2f5-222220000011",{title:"Relances de l'été",from:"2026-07-01",to:"2026-09-30"})
  const autumn=missionOf("2a50abcc-47b3-41ee-b2f5-222220000012",{title:"Relances du quatrième trimestre",from:"2026-10-01",to:"2026-12-31",status:"draft"})
  const approval={
    id:"c26fda34-9e56-4dbb-8f3c-222220000013",missionId:summer.id,agency:"Sfax",agent:"financial_strategy",
    requestedBy:"requester-02",from:"2026-07-01",to:"2026-09-30",status:"pending",version:1,
    actionType:"review_collection",summary:"Revue des créances de l'été",evidence:["INV-201"],
    createdAt:"2026-08-02T09:06:00.000Z",reviewedBy:null,comment:null,
  }
  await page.route(root+"/missions",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({missions:[summer,autumn]})}))
  await page.route(root+"/approvals",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({approvals:[approval]})}))
  // The header shows the fourth quarter: the dossier of the third quarter is neither hidden nor mistaken for it.
  await connect(page,"T4 2026")
  await page.getByRole("button",{name:"Centre de missions"}).click()
  const missions=page.locator("article.aw-mission")
  await expect(missions).toHaveCount(2)
  const summerCard=missions.filter({hasText:"Relances de l'été"})
  await expect(summerCard.locator("[data-mission-period]")).toHaveAttribute("data-mission-period","2026-07-01/2026-09-30")
  await expect(summerCard.locator("[data-mission-period]")).toHaveText("Période du dossier : du 01/07/2026 au 30/09/2026 · autre que la période affichée")
  await expect(missions.filter({hasText:"Relances du quatrième trimestre"}).locator("[data-mission-period]")).toHaveText("Période du dossier : du 01/10/2026 au 31/12/2026")
  await page.getByRole("button",{name:"Décisions et approbations"}).click()
  const card=page.locator("[data-approval]")
  await expect(card).toHaveCount(1)
  await expect(card.locator("[data-approval-period]")).toHaveText("Période du dossier : du 01/07/2026 au 30/09/2026 · autre que la période affichée")
  // Changing the displayed period removes nothing.
  await page.getByRole("combobox",{name:"Période",exact:true}).selectOption("T3 2026")
  await expect(card).toHaveCount(1)
  await expect(card.locator("[data-approval-period]")).toHaveText("Période du dossier : du 01/07/2026 au 30/09/2026")
  await page.getByRole("button",{name:"Centre de missions"}).click()
  await expect(missions).toHaveCount(2)
  await expect(page.getByText("Aucune mission pour l'agence")).toHaveCount(0)
})

test("the reviewer reads the whole dossier, its amounts at stake, its sources and the proposal hash before deciding",async({page})=>{
  const hash="9f2c1d7a4b6e8035c1a2d3e4f5061728394a5b6c7d8e9f00112233445566778"
  const mission=missionOf("2a50abcc-47b3-41ee-b2f5-222220000021",{
    title:"Recouvrement Sfax",objective:"Prioriser les relances des factures échues",from:"2026-07-01",to:"2026-09-30",
    lastRun:{asOf:"2026-10-20",source:"sandbox-synthetic",summary:"2 constats",findings:2,evidence:["INV-301","INV-302","CUS-77"]},
    execution:{status:"completed",attempts:1,updatedAt:"2026-08-02T09:05:00.000Z",steps:[{
      id:"s1",agent:"financial_strategy",tool:"receivables_aging",status:"completed",findings:2,warnings:[],errorCode:null,
      facts:[
        {title:"Relancer la facture INV-301",explanation:"Échue depuis 95 jours chez le client CUS-77.",actionType:"collection_call",evidence:["INV-301","CUS-77"],
          amountAtStakeTnd:18250.4,amountAtStakeBasis:"overdue_receivable_balance"},
        {title:"Revoir les conditions de paiement",explanation:"Délai moyen au-delà du contrat.",actionType:"payment_terms_review",evidence:["INV-302"],
          amountAtStakeTnd:null,amountAtStakeBasis:"not_measured"},
        // A line as the server sends it today: no amount field at all.
        {title:"Vérifier le litige en cours",explanation:"Avoir demandé par le client.",actionType:"dispute_check",evidence:[]},
      ],
    }]},
  })
  const approval={
    id:"c26fda34-9e56-4dbb-8f3c-222220000022",missionId:mission.id,agency:"Sfax",agent:"financial_strategy",
    requestedBy:"requester-02",from:"2026-07-01",to:"2026-09-30",status:"pending",version:1,
    actionType:"review_collection",summary:"Dossier de recouvrement Sfax",evidence:["INV-301","INV-302","CUS-77"],
    createdAt:"2026-08-02T09:06:00.000Z",reviewedBy:null,comment:null,proposalHash:hash,
  }
  await page.route(root+"/missions",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({missions:[mission]})}))
  await page.route(root+"/approvals",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({approvals:[approval]})}))
  await connect(page)
  await page.getByRole("button",{name:"Décisions et approbations"}).click()
  const card=page.locator('[data-approval="'+approval.id+'"]')
  const dossier=card.locator("[data-approval-dossier]")
  await expect(dossier.getByRole("heading",{name:"Dossier soumis à validation"})).toBeVisible()
  await expect(dossier).toContainText("Recouvrement Sfax — Prioriser les relances des factures échues")
  await expect(dossier).toContainText("source : sandbox-synthetic · arrêté au 20/10/2026")
  const lines=dossier.locator("[data-proposal-line]")
  await expect(lines).toHaveCount(3)
  await expect(lines.nth(0)).toContainText("Relancer la facture INV-301")
  await expect(lines.nth(0)).toContainText("Échue depuis 95 jours chez le client CUS-77.")
  await expect(lines.nth(0)).toContainText("Action proposée : collection_call")
  await expect(lines.nth(0).locator("[data-amount-at-stake]")).toHaveText("Montant en jeu : 18 250,400 TND · solde échu des créances citées")
  await expect(lines.nth(0)).toContainText("Sources : INV-301, CUS-77")
  // A null amount is "non mesuré" with the basis of the server; an absent field is said to be absent. Neither is zero.
  await expect(lines.nth(1).locator("[data-amount-at-stake]")).toHaveText("Montant en jeu : non mesuré · aucune mesure disponible")
  await expect(lines.nth(2).locator("[data-amount-at-stake]")).toHaveText("Montant en jeu : non mesuré · le serveur ne transmet pas ce montant")
  await expect(lines.nth(2)).toContainText("Sources : aucune pièce citée")
  await expect(dossier).not.toContainText("0,000 TND")
  await expect(dossier).toContainText("Références du dossier (3) : INV-301, INV-302, CUS-77")
  await expect(dossier.locator("[data-proposal-hash]")).toHaveAttribute("data-proposal-hash",hash)
  await expect(dossier.locator("[data-proposal-hash] code")).toHaveText(hash)
  // The dossier and the hash come before the buttons, in reading order.
  const approve=card.getByRole("button",{name:"Approuver le brouillon"})
  const reject=card.getByRole("button",{name:"Refuser"})
  await expect(approve).toBeVisible()
  await expect(reject).toBeVisible()
  const before=await card.evaluate(element=>{
    const position=(selector:string)=>element.querySelector(selector)!
    const follows=(a:Element,b:Element)=>Boolean(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)
    const controls=position(".aw-decision-controls")
    return [follows(position("[data-proposal-line]"),controls),follows(position("[data-proposal-hash]"),controls)]
  })
  expect(before).toEqual([true,true])
})

test("an approval whose mission cannot be read says so and still shows its references and hash state",async({page})=>{
  const approval={
    id:"c26fda34-9e56-4dbb-8f3c-222220000031",missionId:"2a50abcc-47b3-41ee-b2f5-222220000030",agency:"Sfax",agent:"financial_strategy",
    requestedBy:"requester-02",status:"pending",version:1,actionType:"review_collection",summary:"Dossier orphelin",evidence:["INV-401"],
    createdAt:"2026-08-02T09:06:00.000Z",reviewedBy:null,comment:null,
  }
  await page.route(root+"/missions",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({missions:[]})}))
  await page.route(root+"/approvals",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({approvals:[approval]})}))
  await connect(page)
  await page.getByRole("button",{name:"Décisions et approbations"}).click()
  const dossier=page.locator("[data-approval-dossier]")
  await expect(dossier).toContainText("Mission d'origine introuvable : seules les références de l'approbation sont affichées ci-dessous.")
  await expect(dossier.locator("[data-proposal-line]")).toHaveCount(0)
  await expect(dossier).toContainText("Références du dossier (1) : INV-401")
  await expect(dossier.locator("[data-proposal-hash]")).toHaveText("Empreinte de la proposition : non transmise par le serveur")
  await expect(page.locator("[data-approval-period]")).toHaveText("Période du dossier : toutes dates · autre que la période affichée")
})

test("a turn the model could not answer shows the factual answer, says why, and asks the model again only on request",async({page})=>{
  const posts:Array<{turnId:string;message:string;retryModel?:boolean}>=[]
  const saved:Array<Record<string,unknown>>=[]
  const factual="Réponse factuelle calculée sans IA générative : le crédit du compte fournisseur du modèle est insuffisant.\nEncours client documenté : 31 785,714 TND.\n1. Créance échue : Client Démo 03 SARL (Sfax)"
  let next:{mode:string;cause?:string;retryable?:boolean}={mode:"deterministic_fallback",cause:"insufficient_credit",retryable:false}
  await page.route(root+"/chat/financial_strategy?*",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({messages:saved})}))
  await page.route(root+"/chat/financial_strategy",async route=>{
    const sent=route.request().postDataJSON() as {turnId:string;message:string;retryModel?:boolean}
    posts.push(sent)
    const n=saved.length
    saved.push({id:"qa-u"+n,role:"user",content:sent.message,createdAt:"2026-11-21T12:00:00.000Z",sources:[],model:null})
    if(next.mode==="deterministic_fallback"){
      saved.push({id:"qa-a"+n,role:"assistant",content:factual,sources:["FV-2501-0391"],model:"facts-fallback-v1",createdAt:"2026-11-21T12:00:01.000Z",
        usage:{promptTokens:0,completionTokens:0,totalTokens:0}})
      return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({message:saved[saved.length-1],mode:"deterministic_fallback",modelCalls:0,erpWrites:0,
        llm:{answered:false,cause:next.cause,retryable:next.retryable,quotaCharged:false},
        ...(next.cause==="insufficient_credit"&&!sent.retryModel?{budget:{callsToday:0,dailyLimit:40,failedCallsToday:1}}:{})})})
    }
    saved.push({id:"qa-a"+n,role:"assistant",content:"Réponse rédigée par le modèle sur les créances de Sfax.",sources:["INV-101"],model:"test-provider",createdAt:"2026-11-21T12:00:02.000Z"})
    return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({message:saved[saved.length-1],mode:"llm_grounded",erpWrites:0,budget:{callsToday:1,dailyLimit:40,failedCallsToday:1}})})
  })
  await connect(page)
  await page.getByRole("button",{name:"Mes agents"}).click()
  await page.getByRole("button",{name:"Parler"}).nth(1).click()
  await expect(page.getByRole("heading",{name:"Conversation — Financial Strategy"})).toBeVisible()
  const notice=page.locator(".aw-chat-fallback")
  const again=notice.getByRole("button",{name:"Redemander au modèle",exact:true})
  const input=page.getByRole("textbox",{name:"Message à Financial Strategy"})
  const send=page.getByRole("button",{name:"Envoyer"}).first()

  // No credit at the provider: the agent answers anyway, and the answer is not presented as an error.
  await input.fill("Quels clients ont le plus de retard ?")
  await send.click()
  await expect(notice).toHaveAttribute("data-llm-fallback","insufficient_credit")
  await expect(notice).toHaveAttribute("role","status")
  await expect(notice.locator("span")).toHaveText("Réponse factuelle calculée sans IA générative : le fournisseur LLM n'a plus de crédit. Un administrateur doit réapprovisionner le compte. Aucun appel n'a été décompté.")
  await expect(page.locator(".aw-chat-error")).toHaveCount(0)
  const bubbles=page.locator(".aw-chat-bubble")
  await expect(bubbles).toHaveCount(2)
  await expect(bubbles.nth(1)).toContainText("Encours client documenté : 31 785,714 TND.")
  // The engine is named as such, never as a model; the line breaks of the answer are kept.
  await expect(bubbles.nth(1)).toContainText("Réponse factuelle · sans IA générative")
  await expect(bubbles.nth(1)).not.toContainText("facts-fallback-v1")
  await expect(bubbles.nth(1).locator("p")).toHaveCSS("white-space","pre-wrap")
  await expect(input).toHaveValue("")
  await expect(page.locator("[data-llm-budget]")).toContainText("0 / 40 appels LLM aujourd'hui · 1 échec(s) non décompté(s)")
  expect(posts[0].retryModel).toBeUndefined()

  // Asking the model again is an explicit act: same question, new turn, `retryModel` set.
  await expect(again).toBeVisible()
  await again.click()
  await expect(bubbles).toHaveCount(4)
  expect(posts).toHaveLength(2)
  expect(posts[1]).toMatchObject({message:"Quels clients ont le plus de retard ?",retryModel:true})
  expect(posts[1].turnId).not.toBe(posts[0].turnId)
  await expect(notice).toHaveAttribute("data-llm-fallback","insufficient_credit")

  // The model answers again: the notice goes away and the answer carries the provider's model.
  next={mode:"llm_grounded"}
  await again.click()
  await expect(page.getByText("Réponse rédigée par le modèle sur les créances de Sfax.")).toBeVisible()
  await expect(notice).toHaveCount(0)
  await expect(bubbles.nth(5)).toContainText("test-provider")
  expect(posts[2].retryModel).toBe(true)

  // Without any provider, or past the daily ceiling, there is nothing to ask again.
  for(const [cause,sentence] of [
    ["unconfigured","Réponse factuelle calculée sans IA générative : aucun fournisseur LLM n'est configuré sur le serveur. Un administrateur doit en configurer un pour obtenir des réponses rédigées. Aucun appel n'a été décompté."],
    ["quota_exceeded","Réponse factuelle calculée sans IA générative : le plafond quotidien d'appels au modèle est atteint. Il repart de zéro demain. Aucun appel n'a été décompté."],
  ] as const){
    next={mode:"deterministic_fallback",cause,retryable:false}
    await input.fill("Autre question sur "+cause)
    await send.click()
    await expect(notice).toHaveAttribute("data-llm-fallback",cause)
    await expect(notice.locator("span")).toHaveText(sentence)
    await expect(again).toHaveCount(0)
  }
  expect(posts.slice(3).every(p=>p.retryModel===undefined)).toBe(true)
})

test("a failed conversation names its cause, says what happened to the quota, and offers a retry only when the server allows it",async({page})=>{
  const posts:Array<{turnId:string;message:string}>=[]
  type Reply={status:number;body:unknown}
  let reply:Reply={status:200,body:{}}
  const failure=(status:number,cause:string,retryable:boolean,failedCallsToday:number):Reply=>({status,body:{error:{
    code:"AGENT_LLM_UNAVAILABLE",cause,message:"Fournisseur indisponible",retryable,quotaCharged:false,
    budget:{callsToday:3,dailyLimit:40,failedCallsToday},
  }}})
  const saved:Array<Record<string,unknown>>=[]
  await page.route(root+"/chat/financial_strategy?*",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({messages:saved})}))
  await page.route(root+"/chat/financial_strategy",async route=>{
    posts.push(route.request().postDataJSON() as {turnId:string;message:string})
    if(reply.status===200){
      saved.push({id:"qa-u",role:"user",content:posts[posts.length-1].message,createdAt:"2026-11-21T12:00:00.000Z",sources:[],model:null})
      saved.push({id:"qa-a",role:"assistant",content:"Réponse fondée sur les créances de Sfax.",sources:["INV-101"],model:"test-provider",createdAt:"2026-11-21T12:00:01.000Z"})
      return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({message:saved[1],mode:"llm_grounded",erpWrites:0,budget:{callsToday:4,dailyLimit:40,failedCallsToday:2}})})
    }
    return route.fulfill({status:reply.status,contentType:"application/json",body:JSON.stringify(reply.body)})
  })
  await connect(page)
  await page.getByRole("button",{name:"Mes agents"}).click()
  await page.getByRole("button",{name:"Parler"}).nth(1).click()
  await expect(page.getByRole("heading",{name:"Conversation — Financial Strategy"})).toBeVisible()
  const alert=page.locator(".aw-chat-error")
  const retry=alert.getByRole("button",{name:"Réessayer",exact:true})
  const input=page.getByRole("textbox",{name:"Message à Financial Strategy"})
  const send=page.getByRole("button",{name:"Envoyer"}).first()

  // No credit left at the provider (HTTP 503): nothing to retry, and the call is not charged.
  reply=failure(503,"insufficient_credit",false,1)
  await input.fill("Explique cette créance")
  await send.click()
  await expect(alert).toHaveAttribute("data-llm-cause","insufficient_credit")
  await expect(alert).toHaveAttribute("role","alert")
  await expect(alert.locator("span")).toHaveText("Le fournisseur LLM n'a plus de crédit — l'appel n'a pas été décompté.")
  await expect(retry).toHaveCount(0)
  await expect(page.locator("[data-llm-budget]")).toContainText("3 / 40 appels LLM aujourd'hui · 1 échec(s) non décompté(s)")
  // The message is kept in the field, and nothing was added to the conversation.
  await expect(input).toHaveValue("Explique cette créance")
  await expect(page.locator(".aw-chat-bubble")).toHaveCount(0)

  // A refusal of the provider (HTTP 422) is another sentence, still without retry.
  reply=failure(422,"refusal",false,2)
  await send.click()
  await expect(alert).toHaveAttribute("data-llm-cause","refusal")
  await expect(alert.locator("span")).toHaveText("Le fournisseur LLM a refusé de répondre à cette demande — l'appel n'a pas été décompté.")
  await expect(retry).toHaveCount(0)

  // A timeout (HTTP 504) the server declares retryable: the button resends the same message under the same turn.
  reply=failure(504,"timeout",true,3)
  await send.click()
  await expect(alert).toHaveAttribute("data-llm-cause","timeout")
  await expect(alert.locator("span")).toHaveText("Le fournisseur LLM n'a pas répondu dans le délai imparti — l'appel n'a pas été décompté.")
  await expect(page.locator("[data-llm-budget]")).toContainText("3 échec(s) non décompté(s)")
  await expect(retry).toBeVisible()
  reply={status:200,body:{}}
  await retry.click()
  await expect(page.getByText("Réponse fondée sur les créances de Sfax.")).toBeVisible()
  await expect(alert).toHaveCount(0)
  await expect(page.locator("[data-llm-budget]")).toContainText("4 / 40 appels LLM aujourd'hui · 2 échec(s) non décompté(s)")
  expect(posts).toHaveLength(4)
  expect(posts[3].message).toBe("Explique cette créance")
  expect(posts[3].turnId).toBe(posts[2].turnId)
  // Each new attempt typed by the user is a new turn.
  expect(new Set(posts.map(p=>p.turnId)).size).toBe(3)

  // An unconfigured provider is not an LLM failure with a cause: its own sentence, no retry.
  reply={status:503,body:{error:{code:"AGENT_LLM_UNCONFIGURED",message:"LLM non configuré"}}}
  await input.fill("Autre question")
  await send.click()
  await expect(alert).toHaveAttribute("data-llm-cause","AGENT_LLM_UNCONFIGURED")
  await expect(alert.locator("span")).toHaveText("Aucun fournisseur LLM n'est configuré sur le serveur. Le résumé factuel gratuit reste disponible.")
  await expect(retry).toHaveCount(0)
})
