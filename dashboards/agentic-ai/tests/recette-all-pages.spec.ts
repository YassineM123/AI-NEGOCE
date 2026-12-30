import {test,expect,type Page} from "@playwright/test"

/**
 * Exhaustive page-by-page UI smoke acceptance on the synthetic demonstration.
 * Test browser views; PostgreSQL decision scenarios are executed in a separate
 * real-DB Vitest job. Page screenshots and traces are uploaded by GitHub Actions.
 */
const agenticPages=[
 "Vue d'ensemble","Centre de missions","Mes agents","AI Director",
 "Décisions et approbations","Notifications","Plateformes BI / DS",
 "Connexions BI / Data Science","Historique & audit","Paramètres",
] as const
const dsPages=[
 "home","clients","tasks","churn","affinity","forecast","inventory",
 "suppliers","production","cash","optim","quality","impact","models",
 "assistant","data",
] as const

function capturePageErrors(page:Page){
 const errors:string[]=[]
 page.on("pageerror",error=>errors.push(error.message))
 return errors
}
async function snapshot(page:Page,prefix:string,id:string){
 await page.screenshot({path:`test-results/recette-${prefix}-${id}.png`,fullPage:true,animations:"disabled"})
}

test("Agentic: every command-center page renders without uncaught errors",async({page})=>{
 test.setTimeout(180_000)
 const errors=capturePageErrors(page)
 await page.goto("/")
 const nav=page.getByRole("navigation",{name:"Navigation principale"})
 await expect(nav).toBeVisible()
 for(const [index,title] of agenticPages.entries()){
  await test.step(`Agentic ${index+1}/${agenticPages.length}: ${title}`,async()=>{
   await nav.getByRole("button",{name:title,exact:true}).click()
   await expect(nav.getByRole("button",{name:title,exact:true})).toHaveClass(/active/)
   await expect(page.locator("main").first()).toBeVisible()
   await snapshot(page,"agentic",String(index+1).padStart(2,"0"))
  })
 }
 expect(errors,"Uncaught Agentic browser exceptions").toEqual([])
})

test("BI 360: every shared analytics tab renders and KPI cards remain interactive",async({page})=>{
 test.setTimeout(240_000)
 const errors=capturePageErrors(page)
 await page.goto("/")
 await page.getByRole("navigation",{name:"Navigation principale"})
  .getByRole("button",{name:"Plateformes BI / DS",exact:true}).click()
 await page.getByRole("button",{name:"Connecter la session sandbox"}).click()
 const bi=page.frameLocator('iframe[title="BI 360"]')
 await expect(bi.locator('[data-platform-app="bi"]')).toBeVisible({timeout:45000})
 const tabs=["Cockpit Direction","Ventes & Clients","Rentabilité","Achats & Fournisseurs","Stocks & Appro","Finances & Créances","Prévisions","Qualité & Sources"]
 for(const [index,label] of tabs.entries()){
  await test.step("BI 360 "+(index+1)+"/"+tabs.length+": "+label,async()=>{
   const tab=bi.getByRole("tab",{name:label})
   // The tabs appear once the frame has received the bridged snapshot; on a busy machine
   // that takes longer than the default 5 s although the frame shell is already visible.
   await expect(tab).toBeVisible({timeout:20000})
   await tab.click()
   await expect(tab).toHaveAttribute("aria-selected","true")
   await expect(bi.locator(".bi-shared-content")).toBeVisible()
   await snapshot(page,"bi360",String(index+1).padStart(2,"0"))
  })
 }
 await bi.getByRole("tab",{name:"Cockpit Direction"}).click()
 const first=bi.locator(".bi-kpi-insight").first()
 await first.hover()
 await expect(first.locator(".bi-kpi-hover-analysis")).toBeVisible()
 await first.click()
 await expect(bi.getByRole("dialog")).toBeVisible()
 await page.keyboard.press("Escape")
 await expect(bi.getByRole("dialog")).toBeHidden()
 expect(errors,"Uncaught BI 360 browser exceptions").toEqual([])
})

test("Data Science: all sixteen navigable pages have meaningful visible output",async({page})=>{
 test.setTimeout(240_000)
 const errors=capturePageErrors(page)
 await page.goto("/")
 await page.getByRole("navigation",{name:"Navigation principale"})
  .getByRole("button",{name:"Plateformes BI / DS",exact:true}).click()
 await page.getByRole("button",{name:"Connecter la session sandbox"}).click()
 await page.getByRole("tab",{name:/Data Science/}).click()
 const ds=page.frameLocator('iframe[title="Data Science"]')
 await expect(ds.locator("#app")).toBeVisible()
 for(const [index,id] of dsPages.entries()){
  await test.step(`Data Science ${index+1}/${dsPages.length}: ${id}`,async()=>{
   const button=ds.locator(`.nav-scroll button[data-nav="${id}"]`)
   await expect(button).toBeAttached()
   await button.click()
   await expect(ds.locator(`#content.module-${id}`)).toBeVisible()
   await expect(ds.locator(`#content.module-${id}`)).not.toBeEmpty()
   await snapshot(page,"ds",String(index+1).padStart(2,"0"))
  })
 }
 expect(errors,"Uncaught Data Science browser exceptions").toEqual([])
})

test("Responsive command-center, BI 360 and Data Science preserve navigation",async({page})=>{
 test.setTimeout(120_000)
 await page.setViewportSize({width:390,height:844})
 await page.goto("/")
 await expect(page.locator('nav[aria-label="Navigation principale"]')).toBeAttached()
 await page.getByRole("button",{name:"Plateformes BI / DS",exact:true}).click()
 await page.getByRole("button",{name:"Connecter la session sandbox"}).click()
 const bi=page.frameLocator('iframe[title="BI 360"]')
 await expect(bi.locator('[data-platform-app="bi"]')).toBeVisible({timeout:45000})
 await bi.getByRole("tab",{name:"Ventes & Clients"}).click()
 await expect(bi.locator(".bi-shared-content")).toBeVisible()
 await page.getByRole("tab",{name:/Data Science/}).click()
 const ds=page.frameLocator('iframe[title="Data Science"]')
 await expect(ds.locator("#app")).toBeAttached()
 await expect(page.locator("body")).toBeVisible()
})
