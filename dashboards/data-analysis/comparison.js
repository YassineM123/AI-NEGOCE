/* Governed descriptive comparison — no predictive models. */
function makeCore(){
 const n=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
 const ratio=(a,b)=>n(a)!==null&&n(b)!==null&&b>0?a/b*100:null;
 const diff=(a,b,u)=>n(a)===null||n(b)===null?{absolute:null,relative:null}:{absolute:a-b,relative:u==="%"||b===0?null:(a-b)/Math.abs(b)*100};
 const obs=m=>m&&["observed","observed_current_snapshot"].includes(m.status)?m:null;
 const pages={
 overview:["revenue","margin","marginRate","outstanding","overdue","customers","docs","monthlyChange"],
 direction:["revenue","margin","marginRate","outstanding","overdue","debtRatio","docs","salesRows","basket","avgCustomer"],
 sales:["revenue","docs","basket","monthlyChange"],clients:["customers","top5","avgCustomer"],
 articles:["products","top15"],margin:["margin","marginRate","families","missingCost"],
 stock:["stockValue","positions","below","belowPct"],
 debts:["portfolio","portfolioOverdue","portfolioOverduePct","portfolioLate90","portfolioLate90Pct","portfolioDocs","portfolioCustomers","portfolioDelay","dso"],
 cash:["cash","payments","cashAvg"],purchases:["purchaseAmount","purchaseInvoices","supplierCount","averageInvoice","supplierLag","purchaseOrders"],suppliers:["purchaseAmount","purchaseInvoices","supplierCount","averageInvoice","supplierLag","purchaseOrders"],orders:["quoteAmount","customerOrders","conversion"]};
 function metrics(x){
  const i=x?.insights,d=x?.bi?.data,s=i?.summary,c=i?.coverage;if(!d||!s||!c)return {};
  const m=i.modules||{},a=obs(m.articles),g=obs(m.margin),st=obs(m.stock),r=obs(m.receivables),cash=obs(m.cash),p=obs(m.purchases),portfolio=obs(m.debtPortfolio);
  const hasSales=s.salesRows>0,hasCost=hasSales&&c.costMissingRows===0,rv=hasSales?n(s.revenue):null;
  const get=(v,label,unit,basis="flow")=>({value:n(v),label,unit,basis});
  const outstanding=r&&c.receivablesAvailable?n(r.outstanding):null,overdue=r&&c.receivablesAvailable?n(r.overdue):null;
  const late90=r?.buckets?.find(b=>b.key==="late_91_plus")?.amount;
  const top15=a?.topProducts?.length&&a.topProducts.every(p=>n(p.sharePercent)!==null)?a.topProducts.reduce((s,p)=>s+p.sharePercent,0):null;
  return {
   revenue:get(rv,"CA HT net","TND"),margin:get(hasCost?d.grossMargin:null,"Marge brute","TND"),marginRate:get(hasCost?ratio(d.grossMargin,rv):null,"Taux de marque","%"),
   outstanding:get(outstanding,"Créances ouvertes","TND","receivables"),overdue:get(overdue,"Créances échues","TND","receivables"),overduePct:get(ratio(overdue,outstanding),"Taux de créances échues","%","receivables"),late90:get(r?late90:null,"Créances > 90 jours","TND","receivables"),late90Pct:get(ratio(late90,outstanding),"Part > 90 jours","%","receivables"),debtDocs:get(r?.documents,"Documents avec créance","nb","receivables"),debtRatio:get(ratio(outstanding,rv),"Créances / CA HT","%","receivables"),
   customers:get(hasSales?s.customerCount:null,"Clients actifs","nb"),docs:get(hasSales?s.documentCount:null,"Documents","nb"),salesRows:get(hasSales?s.salesRows:null,"Lignes de vente","nb"),basket:get(hasSales&&s.documentCount>0?rv/s.documentCount:null,"Panier moyen HT","TND"),avgCustomer:get(hasSales&&s.customerCount>0?rv/s.customerCount:null,"CA moyen par client","TND"),monthlyChange:get(s.monthlyChangePercent,"Variation dernier mois clôturé","%"),top5:get(s.topFiveSharePercent,"Part Top 5 clients","%"),products:get(a?.productCount,"Articles vendus","nb"),top15:get(top15,"Part Top 15 articles","%"),families:get(g?.byFamily?.length,"Familles avec ventes","nb"),missingCost:get(hasSales?c.costMissingRows:null,"Lignes sans coût","nb"),
   stockValue:get(st&&c.inventoryValuationAvailable?st.totalValue:null,"Valeur du stock","TND","stock"),positions:get(st?.positions,"Positions de stock","nb","stock"),below:get(st?.belowReorder,"Positions sous le seuil","nb","stock"),belowPct:get(ratio(st?.belowReorder,st?.positions),"Part sous le seuil","%","stock"),
   cash:get(cash?.total,"Encaissements enregistrés","TND"),payments:get(cash?.count,"Opérations de paiement","nb"),cashAvg:get(cash?.months?.length?cash.total/cash.months.length:null,"Moyenne des mois avec paiement","TND"),
   portfolio:get(portfolio?.outstanding,"Encours total à l’arrêté","TND","stock"),portfolioOverdue:get(portfolio?.overdue,"Encours échu","TND","stock"),portfolioOverduePct:get(portfolio?.overduePercent,"Taux d’encours échu","%","stock"),
   portfolioLate90:get(portfolio?.buckets?.find(b=>b.key==="late_91_plus")?.amount,"Encours > 90 jours","TND","stock"),
   portfolioLate90Pct:get(ratio(portfolio?.buckets?.find(b=>b.key==="late_91_plus")?.amount,portfolio?.outstanding),"Part > 90 jours","%","stock"),portfolioDocs:get(portfolio?.documents,"Factures ouvertes","nb","stock"),portfolioCustomers:get(portfolio?.customerCount,"Clients débiteurs","nb","stock"),portfolioDelay:get(portfolio?.weightedOverdueDays,"Retard moyen pondéré","j","stock"),dso:get(null,"DSO","j"),
   purchaseAmount:get(p?.invoiceAmount,"Factures fournisseurs liées HT","TND"),purchaseInvoices:get(p?.invoiceCount,"Factures liées","nb"),supplierCount:get(p?.supplierCount,"Fournisseurs actifs","nb"),averageInvoice:get(p?.averageInvoice,"Montant moyen facture fournisseur","TND"),supplierLag:get(p?.averageOrderToInvoiceDays,"Délai commande → facture","j"),purchaseOrders:get(p?.orderCount,"Commandes d’achat","nb"),
   quoteAmount:get(null,"Montant des devis clients","TND"),customerOrders:get(null,"Commandes clients","nb"),conversion:get(null,"Taux de transformation","%")};
 }
 function sameRevision(a,b){return !!a&&!!b&&a.snapshot?.source===b.snapshot?.source&&a.snapshot?.sourceKind===b.snapshot?.sourceKind&&a.snapshot?.isSynthetic===b.snapshot?.isSynthetic&&a.snapshot?.asOf===b.snapshot?.asOf&&a.snapshot?.revision===b.snapshot?.revision&&a.bi?.data?.metadata?.lastUpdated===b.bi?.data?.metadata?.lastUpdated;}
 function compatible(a,b,basis){
  if(!sameRevision(a,b))return "Versions ou sources différentes.";
  const fa=a.bi.data.filters,fb=b.bi.data.filters,asOf=a.snapshot.asOf;
  if(basis==="stock"&&[fa,fb].some(f=>(f.from&&f.from>asOf)||(f.to&&f.to<asOf)))return "Historique de position absent : même arrêté uniquement.";
  if(basis==="receivables"&&(fa.from!==fb.from||fa.to!==fb.to||[fa,fb].some(f=>(f.from&&f.from>asOf)||(f.to&&f.to<asOf))))return "Encours historique absent : même intervalle de facturation et même arrêté requis.";
  if([fa,fb].some(f=>f.from&&f.from>asOf))return "Période postérieure à l’arrêté.";
  return null;
 }
 function rows(page,a,b){
  const ma=metrics(a),mb=metrics(b);
  return (pages[page]||[]).filter(id=>ma[id]).map(id=>{
   const A=ma[id],B=mb[id],reason=compatible(a,b,A.basis),av=A.value,bv=B?.value??null;
   return {id,label:A.label,unit:A.unit,a:av,b:bv,...(reason?{absolute:null,relative:null}:diff(av,bv,A.unit)),reason:reason||((av===null||bv===null)?"Donnée indisponible sur au moins un périmètre.":null)};
  });
 }
 return {pages,metrics,rows,diff,compatible,sameRevision};
}
function makeUI(core){
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
 const fmt=(v,u)=>v==null?"N/D":new Intl.NumberFormat("fr-FR",{minimumFractionDigits:u==="TND"?3:u==="%"?1:0,maximumFractionDigits:u==="TND"?3:u==="%"?1:2}).format(v)+(u==="nb"?"":" "+u);
 const signed=(v,u)=>v==null?"N/D":(v>0?"+":"")+fmt(v,u);
 let key=null,config=null,result=null,seq=0,busy=false,error="",metricId="",root=null,page="",current=null,context=null;
 const previous=date=>{const y=Number(date.slice(0,4))-1,m=Number(date.slice(5,7)),d=Math.min(Number(date.slice(8,10)),new Date(Date.UTC(y,m,0)).getUTCDate());return `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`};
 function defaults(x){const f=x.bi.data.filters,to=f.to&&f.to<x.snapshot.asOf?f.to:x.snapshot.asOf,from=f.from||to.slice(0,4)+"-01-01",agency=Array.isArray(x.scope)&&x.scope.length===1?x.scope[0]:"all";return {a:{agency,from,to},b:{agency,from:previous(from),to:previous(to)}}}
 function fieldset(p,c){
  const permitted=context?.principal?.agencies,known=Array.isArray(permitted)?permitted:["Tunis Centre","Sfax","Sousse","Bizerte","Nabeul","Non ventilée (extraction)"],opts=[...new Set(["all",...known,c.agency])];
  return `<fieldset><legend>Périmètre ${p.toUpperCase()}</legend><label>Agence<select name="${p}agency">${opts.map(v=>`<option value="${esc(v)}"${c.agency===v?" selected":""}>${esc(v==="all"?"Toutes autorisées":v)}</option>`).join("")}</select></label><label>Du<input type="date" name="${p}from" value="${esc(c.from)}" required></label><label>Au<input type="date" name="${p}to" value="${esc(c.to)}" required></label></fieldset>`;
 }
 function chart(rows){
  const r=rows.find(x=>x.id===metricId)||rows.find(x=>!x.reason)||rows[0];if(!r)return "";metricId=r.id;
  const options=rows.map(x=>`<option value="${esc(x.id)}"${x.id===r.id?" selected":""}>${esc(x.label)}</option>`).join("");
  const vals=[r.a,r.b].filter(v=>v!==null),max=Math.max(0,...vals),min=Math.min(0,...vals),span=max-min||1;
  const bar=(v,color,label)=>{const left=(Math.min(0,v)-min)/span*100,width=Math.abs(v)/span*100;return `<div class="bi-compare-bar-row"><span>${label}</span><div class="bi-compare-track"><i style="left:${left}%;width:${width}%;background:${color}"></i></div><strong>${esc(fmt(v,r.unit))}</strong></div>`};
  return `<div class="bi-compare-chart"><label>Indicateur à visualiser <select data-bi-metric>${options}</select></label>${r.reason?`<p>${esc(r.reason)}</p>`:bar(r.a,"#527a9d","A")+bar(r.b,"#a0afbd","B")}</div>`;
 }
 function output(){
  if(!result)return "";const {a,b}=result,rows=core.rows(page,a,b),fa=a.bi.data.filters,fb=b.bi.data.filters;
  const scope=x=>x.scope==="*"?"Toutes autorisées":Array.isArray(x.scope)?x.scope.join(", "):"—";
  const partial=[fa,fb].some(f=>f.to&&f.to>a.snapshot.asOf)?" · Période partielle : arrêté au "+a.snapshot.asOf:"";
  const cards=rows.map(r=>`<article class="kpi bi-compare-kpi"><button type="button" class="bi-metric-link" data-bi-card="${esc(r.id)}" aria-label="Visualiser ${esc(r.label)}">${esc(r.label)}</button><strong>${esc(fmt(r.a,r.unit))}</strong><em>B : ${esc(fmt(r.b,r.unit))}</em><div class="bi-compare-delta">${r.reason?"Écart : N/D":`Écart : ${esc(signed(r.absolute,r.unit==="%"?"pts":r.unit))}${r.relative===null?"":" · "+esc(signed(r.relative,"%"))}`}</div>${r.reason?`<span class="bi-compare-reason">${esc(r.reason)}</span>`:""}</article>`).join("");
  const table=rows.map(r=>`<tr><td>${esc(r.label)}</td><td class="num">${esc(fmt(r.a,r.unit))}</td><td class="num">${esc(fmt(r.b,r.unit))}</td><td class="num">${esc(signed(r.absolute,r.unit==="%"?"pts":r.unit))}</td><td class="num">${esc(signed(r.relative,"%"))}</td><td>${esc(r.reason||"Comparable")}</td></tr>`).join("");
  let aging="";
  if(page==="debts"&&!core.compatible(a,b,"stock")){
   const aa=a.insights.modules?.debtPortfolio,bb=b.insights.modules?.debtPortfolio;
   if(aa?.status==="observed_current_snapshot"&&bb?.status==="observed_current_snapshot"){
    const rows=aa.buckets.map(x=>{const y=bb.buckets.find(z=>z.key===x.key),delta=core.diff(x.amount,y?.amount,"TND");return `<tr><td>${esc(x.label)}</td><td class="num">${esc(fmt(x.amount,"TND"))}</td><td class="num">${esc(fmt(y?.amount,"TND"))}</td><td class="num">${esc(signed(delta.absolute,"TND"))}</td></tr>`}).join("");
    aging=`<h3>Balance âgée comparative</h3><div class="table-wrap"><table><thead><tr><th>Échéance</th><th>A</th><th>B</th><th>Écart</th></tr></thead><tbody>${rows}</tbody></table></div>`;
   }
  }
  return `<p class="bi-compare-context">A : ${esc(scope(a))} · ${esc(fa.from||"—")} → ${esc(fa.to||"—")} | B : ${esc(scope(b))} · ${esc(fb.from||"—")} → ${esc(fb.to||"—")} | Arrêté : ${esc(a.snapshot.asOf)}${esc(partial)}. Les KPI de position utilisent l’arrêté de la source. La synthèse de créances par période reste un cohortage par date de facture.</p><div class="grid kpis">${cards}</div>${chart(rows)}<div class="table-wrap"><table><thead><tr><th>Indicateur</th><th class="num">A</th><th class="num">B</th><th class="num">Écart absolu</th><th class="num">Écart relatif</th><th>Statut</th></tr></thead><tbody>${table}</tbody></table></div>${aging}<button type="button" data-bi-export>Exporter le comparatif (CSV)</button>`;
 }
 function paint(){
  if(!root||!root.isConnected)return;
  root.innerHTML=`<div class="panel bi-comparison"><div class="panel-head"><div><h3>Analyse comparative A / B</h3><p>Comparatif indépendant de la vue principale · lecture seule · données API</p></div></div><form class="bi-compare-form">${fieldset("a",config.a)}${fieldset("b",config.b)}<div class="bi-compare-actions"><button type="submit"${busy?" disabled":""}>${busy?"Calcul en cours…":"Comparer"}</button><button type="button" data-bi-previous>Année précédente</button><button type="button" data-bi-month>Mois précédent</button><button type="button" data-bi-same>Même arrêté</button><button type="button" data-bi-swap>Inverser A/B</button><button type="button" data-bi-reset>Réinitialiser</button></div></form><div role="status" class="bi-compare-status">${esc(error||(busy?"Chargement des deux périmètres…":result?"":"Choisir deux périmètres puis comparer."))}</div><div data-bi-result>${output()}</div></div>`;
  const form=root.querySelector("form");
  const read=()=>{for(const p of ["a","b"])for(const k of ["agency","from","to"])config[p][k]=form.elements.namedItem(p+k).value};
  form.addEventListener("change",()=>{read();seq++;busy=false;result=null;error="Filtres modifiés : relancer la comparaison.";root.querySelector("[data-bi-result]").innerHTML="";root.querySelector(".bi-compare-status").textContent=error;form.querySelector("[type=submit]").disabled=false;form.querySelector("[type=submit]").textContent="Comparer"});
  form.addEventListener("submit",e=>{e.preventDefault();read();void run()});
  root.querySelector("[data-bi-previous]").onclick=()=>{read();if(!form.reportValidity())return;config.b={...config.a,from:previous(config.a.from),to:previous(config.a.to)};void run()};
  root.querySelector("[data-bi-month]").onclick=()=>{read();if(!form.reportValidity())return;const shift=d=>{const x=new Date(d+"T00:00:00Z"),day=x.getUTCDate();x.setUTCDate(1);x.setUTCMonth(x.getUTCMonth()-1);x.setUTCDate(Math.min(day,new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)).getUTCDate()));return x.toISOString().slice(0,10)};config.b={...config.a,from:shift(config.a.from),to:shift(config.a.to)};void run()};
  root.querySelector("[data-bi-same]").onclick=()=>{read();const date=current.snapshot.asOf;config.a={...config.a,from:date,to:date};config.b={...config.b,from:date,to:date};void run()};
  root.querySelector("[data-bi-swap]").onclick=()=>{read();[config.a,config.b]=[config.b,config.a];void run()};
  root.querySelectorAll("[data-bi-card]").forEach(button=>button.onclick=()=>{metricId=button.dataset.biCard;paint();root.querySelector("[data-bi-metric]")?.focus()});
  root.querySelector("[data-bi-reset]").onclick=()=>{seq++;busy=false;config=defaults(current);result=null;error="";paint()};
  const picker=root.querySelector("[data-bi-metric]");if(picker)picker.onchange=()=>{metricId=picker.value;paint();root.querySelector("[data-bi-metric]")?.focus()};
  const exportBtn=root.querySelector("[data-bi-export]");if(exportBtn)exportBtn.onclick=()=>{
   const {a,b}=result,rows=core.rows(page,a,b),q=v=>'"'+String(v??"").replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
   const entries=[["Source",a.snapshot.source],["Arrêté",a.snapshot.asOf],["Snapshot A",a.snapshotId],["Snapshot B",b.snapshotId],["Périmètre A",JSON.stringify(a.bi.data.filters)],["Périmètre B",JSON.stringify(b.bi.data.filters)],["Indicateur","Unité","A","B","Écart absolu","Écart relatif (%)","Motif"],...rows.map(r=>[r.label,r.unit,r.a,r.b,r.absolute,r.relative,r.reason])];
   const url=URL.createObjectURL(new Blob(["\uFEFF"+entries.map(r=>r.map(v=>typeof v==="number"?String(v).replace(".",","):q(v)).join(";")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const link=document.createElement("a");link.href=url;link.download="comparatif-"+page+".csv";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  window.AINegoceBIWorkspace?.enhance(root,page);
 }
 async function run(){
  const id=++seq,pair=JSON.parse(JSON.stringify(config));result=null;error="";
  if([pair.a,pair.b].some(f=>!/^\d{4}-\d{2}-\d{2}$/.test(f.from)||!/^\d{4}-\d{2}-\d{2}$/.test(f.to)||f.from>f.to)){busy=false;error="Périodes invalides.";paint();return}
  busy=true;paint();
  try{const a=await window.AINegocePlatform.getAnalyticsOverview(pair.a);if(id!==seq)return;const b=await window.AINegocePlatform.getAnalyticsOverview(pair.b);if(id!==seq)return;if(!core.sameRevision(a,b)||!core.sameRevision(current,a))throw Error("La version des données a changé. Actualisez la vue et relancez.");result={a,b}}catch(e){if(id===seq)error=e instanceof Error?e.message:"Comparaison indisponible."}finally{if(id===seq){busy=false;paint()}}
 }
 function mount(container,p,x,ctx){
  if(!container)return;
  if(!core.pages[p]||!x?.insights||!ctx?.permissions?.includes("analytics.bi.read")){root=null;seq++;busy=false;result=null;key=null;return}
  const nextKey=JSON.stringify([ctx.principal.organizationId,ctx.principal.id,x.snapshotId,x.snapshot.revision,x.snapshot.asOf]);
  if(nextKey!==key){seq++;busy=false;result=null;error="";config=defaults(x);key=nextKey}
  root=container;current=x;context=ctx;page=p;paint();
 }
 return {mount};
}
window.AINegoceBIComparison = makeUI(makeCore());
