(function(global){
"use strict";
/**
 * Data Science connected renderer. Figures are read from the SINGLE governed
 * backend snapshot via the parent portal; no locally generated models or CSV
 * are mixed into connected views. The parent keeps the bearer token.
 */
// Connected decision support. Only governed server data, never local fixture overlays.
const decisionExports=new Map();
function decisionCsv(value){
 let s=value==null?'':String(value);
 // Neutralise spreadsheet formula injection without changing genuine numeric values.
 if(typeof value==='string'&&/^\s*[=+\-@\t\r]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
global.document.addEventListener('click',function(event){
 const button=event.target instanceof Element?event.target.closest('[data-decision-export]'):null;
 if(!button)return;
 const data=decisionExports.get(button.getAttribute('data-decision-export'));
 if(!data||!data.rows.length)return;
 const keys=[...new Set(data.rows.flatMap(r=>Object.keys(r)))];
 const lines=[['snapshot','source','arrete','debut','fin','agences',...keys],...data.rows.map(r=>[data.snapshot,data.source,data.asOf,data.from,data.to,data.agencies,...keys.map(k=>r[k])])];
 const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.map(decisionCsv).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download='ai-negoce-'+data.name+'-'+data.asOf+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
global.document.addEventListener('click',async event=>{
 const button=event.target?.closest?.('[data-ds-handoff]');
 if(!button||button.disabled)return;
 event.preventDefault();button.disabled=true;
 try{
   const {snapshotId,selection}=JSON.parse(button.getAttribute('data-ds-handoff'));
   if(!global.AINegocePlatform?.createDataScienceMission)throw new Error('Command Center indisponible.');
   const result=await global.AINegocePlatform.createDataScienceMission(snapshotId,selection);
   if(!result?.cancelled)button.textContent=result.created?'Mission créée':'Mission existante';
 }catch(error){global.alert(error instanceof Error?error.message:'Mission non créée.');}
 finally{button.disabled=false;}
});
function decisionPanels(x,ds,h){
 decisionExports.clear();
 const d=ds.decisionIntelligence,f=ds.decisionForecasts;
 if(!d||d.version!=='ds-decision-intelligence-v1')return null;
 const {fCard,fKpis,table,fWarning,html,fmt}=h;
 const amount=v=>v==null?'N/D':new Intl.NumberFormat('fr-TN',{minimumFractionDigits:3,maximumFractionDigits:3}).format(v)+' DT';
 const n=v=>v==null?'N/D':fmt(v);
 const pct=v=>v==null?'N/D':fmt(v*100)+' %';
 const note=s=>'<p class="f-note">'+html(s)+'</p>';
 const empty=s=>fWarning(html(s));
 const c=(label,key,format)=>({label,key,...(format?{format:r=>format(r[key]),num:format===amount||format===n||format===pct}:{})});
 const statusLabel={backtested_pilot:'Pilote admissible',insufficient_history:'Historique insuffisant',rejected_backtest:'Backtest rejeté',critical:'Critique',high:'Haute',medium:'Modérée',scheduled:'À échéance',prioritaire_a_reactiver:'Prioritaire à réactiver',inactif:'Inactif',a_fideliser:'À fidéliser',a_surveiller:'À surveiller',fideles_a_valeur:'Fidèle à valeur',nouveau_ou_occasionnel:'Nouveau / occasionnel',actif:'Actif'};
 const label=v=>html(statusLabel[v]||v||'N/D');
 const exportButton=(name,rows)=>{if(!rows.length)return '';decisionExports.set(name,{name,rows,snapshot:x.snapshotId,source:ds.source,asOf:ds.asOf,from:x.bi.data.filters.from||'',to:x.bi.data.filters.to||'',agencies:x.scope==='*'?'Toutes':x.scope.join(', ')});return '<button type="button" class="btn tiny" data-decision-export="'+html(name)+'">Exporter CSV</button>'};
 const agentButton=(agent,caption)=>'<button type="button" class="btn tiny" data-agentic-open="'+html(agent)+'">'+html(caption)+'</button>';
 const handoff=(kind,keys,enabled=()=>true)=>({label:'Mission',format:r=>{
   if(!r.agency||!enabled(r))return '—';
   const refs=keys(r);if(refs.some(k=>typeof k!=='string'||!k||k.length>250))return '—';
   const payload=JSON.stringify({snapshotId:x.snapshotId,selection:{kind,agency:r.agency,keys:refs}});
   return '<button type="button" class="btn tiny" data-ds-handoff="'+html(payload)+'">Créer mission</button>';
 }});
 const renderTable=(cols,rows)=>rows.length?table(cols,rows.slice(0,20))+(rows.length>20?'<details><summary style="cursor:pointer;margin:8px 0">Afficher les '+(rows.length-20)+' autres lignes</summary>'+table(cols,rows.slice(20))+'</details>':''):empty('Aucune donnée admissible dans le périmètre.');
 const card=(title,id,cols,rows,description,icon='chart',agent=null)=>fCard(title,renderTable(cols,rows)+note(description)+(agent?'<div class="f-actions">'+agentButton(agent,'Examiner avec l’agent')+'</div>':''),{icon,action:exportButton(id,rows)});
 const stock=d.stock,cash=d.cash,clients=d.customers,affinity=d.affinity,margin=d.profitability,suppliers=d.suppliers;
 const stockCols=[c('Référence','reference'),c('Agence','agency'),c('Disponible','quantity',n),c('Seuil','threshold',n),c('Besoin seuil','shortage',n),c('Surplus','surplus',n),c('Couverture j','coverageDays',n),c('Transfert étudié','proposedTransfer',n),c('Besoin résiduel','remainingGap',n),c('Action','action'),handoff('stock',r=>[r.reference],r=>r.shortage>0||r.surplus>0||r.dormantCandidate)];
 const stockCard=fCard('Réapprovisionnement · besoins à examiner',fKpis([{icon:'box',label:'Sous seuil',value:stock.status==='available'?n(stock.belowThreshold):'N/D'},{icon:'trend',label:'Transferts à examiner',value:stock.status==='available'?n(stock.transferCount):'N/D'},{icon:'wallet',label:'Valeur surplus estimée',value:amount(stock.surplusValueTnd)},{icon:'clock',label:'Dormants potentiels',value:stock.status==='available'?n(stock.dormantCandidates):'N/D'}])+renderTable(stockCols,stock.rows)+note(stock.note)+'<div class="f-actions">'+agentButton('supply','Examiner avec Supply Chain')+'</div>',{icon:'box',action:exportButton('stock',stock.rows)});
 const transferCard=card('Transferts inter-agences à valider','transferts',[c('Produit','product'),c('Référence','reference'),c('De','fromAgency'),c('Vers','toAgency'),c('Quantité','quantity',n),{label:'Statut',format:()=> 'À valider'}],stock.transfers,'Les quantités des donateurs sont réservées dans ce calcul ; aucun ordre ou mouvement n’est créé. Vérifier stock alloué, unités et transport.','box','supply');
 const dormantCard=card('Surstock et dormants potentiels','dormants',[c('Référence','reference'),c('Agence','agency'),c('Dernière vente','lastSale'),c('Surplus','surplus',n),c('Valeur surplus','surplusValueTnd',amount),{label:'Dormant potentiel',format:r=>r.dormantCandidate?'Oui':'Non'},handoff('stock',r=>[r.reference])],stock.rows.filter(r=>r.surplus>0||r.dormantCandidate),stock.note,'box','supply');
 const cashCard=fCard('Plan de relance par facture',fKpis([{icon:'wallet',label:'Encours',value:amount(cash.outstandingTnd)},{icon:'clock',label:'Échu',value:amount(cash.overdueTnd)},{icon:'database',label:'Factures éligibles',value:cash.status==='available'?n(cash.documents):'N/D'}])+renderTable([c('Facture','invoiceId'),c('Client','customer'),c('Agence','agency'),c('Échéance','dueDate'),c('Encours','outstandingTnd',amount),c('Retard j','daysOverdue',n),c('Priorité','priority',label),c('Action','action'),handoff('cash',r=>[r.invoiceId])],cash.rows)+note(cash.note)+'<div class="f-actions">'+agentButton('finance','Examiner avec Finance')+'</div>',{icon:'wallet',action:exportButton('relances',cash.rows)});
 const dueCard=card('Échéancier 30 / 60 / 90 jours','echeancier',[c('Horizon','label'),c('Encours contractuel','amountTnd',amount)],cash.due,'Échéances affichées indépendamment de la probabilité de paiement. Ne pas confondre avec un solde bancaire.','wallet');
 const clientCard=fCard('RFM · clients à traiter',renderTable([c('Client','customer'),c('Agence','agency'),c('Dernière vente','lastPurchase'),c('Récence j','recencyDays',n),c('Factures','frequency',n),c('CA net','netRevenueTnd',amount),c('Segment','segment',label),c('Action','action'),handoff('customer',r=>[r.customerId])],clients.rows)+note(clients.note)+'<div class="f-actions">'+agentButton('revenue','Examiner avec Revenue Growth')+'</div>',{icon:'users',action:exportButton('clients-rfm',clients.rows)});
 const segmentCard=card('Segments du portefeuille','segments-rfm',[c('Segment','segment',label),c('Clients','clients',n),c('CA net','revenueTnd',amount)],clients.segments,'Les identifiants clients manquants excluent '+n(clients.missingIdentityRows)+' lignes.','users');
 const affinityCard=card('Ventes croisées · associations de panier','ventes-croisees',[c('Agence','agency'),c('Article A','nameA'),c('Article B','nameB'),c('Paniers communs','count',n),c('Support','support',pct),c('Confiance A → B','confidenceAB',pct),c('Confiance B → A','confidenceBA',pct),c('Lift','lift',n),handoff('affinity',r=>[r.a,r.b])],affinity.rows,affinity.note+' Paniers admissibles : '+n(affinity.baskets)+' ; exclus : '+n(affinity.excludedBaskets)+'.','chart','revenue');
 const marginCols=[c('Entité','label'),c('Agence','agency'),c('CA net','revenueTnd',amount),c('Couverture %','coveragePercent',n),c('Marge brute','grossMarginTnd',amount),c('Taux %','marginPercent',n),c('Marge simulée +3 %','marginAtPlus3PercentTnd',amount),handoff('profit',r=>[r.dimension,r.id],r=>r.grossMarginTnd!=null&&r.coveragePercent===100)];
 const profitProducts=card('Rentabilité par article · simulation tarifaire','marges-articles',marginCols,margin.products,margin.note+' Groupes exclus faute de coûts fiables : '+n(margin.excluded)+'.','wallet','strategy');
 const profitClients=card('Rentabilité par client','marges-clients',marginCols,margin.clients,margin.note,'wallet','strategy');
 const supplierCard=card('Fournisseurs · historique documentaire','fournisseurs',[c('Fournisseur','supplier'),c('Agence','agency'),c('Pièces','documentCount',n),c('Montant','amountTnd',amount),c('Délai documentaire j','meanDocumentLagDays',n),handoff('supplier',r=>[r.supplierId])],suppliers.rows,suppliers.note,'database','supply');
 const priceCard=card('Comparaison documentaire prix d’achat','prix-achat',[c('Article','sku'),c('Agence','agency'),c('Fournisseurs','suppliers',n),c('Prix bas observé','lowestObservedTnd',amount),c('Prix haut observé','highestObservedTnd',amount),c('Écart unitaire','spreadTnd',amount),c('Fournisseur prix bas','lowestSupplier'),c('Date','lowestDate'),handoff('purchase_price',r=>[r.productId,r.sku])],suppliers.prices,suppliers.note,'wallet','supply');
 const modelCols=[c('Périmètre','label'),c('Dimension','dimension'),c('Agence','agency'),c('Statut','status',label),c('Modèle','model'),c('Mois','trainingMonths',n),c('WAPE','wape',pct),c('Référence WAPE','baselineWape',pct),c('Biais','bias',pct),c('Justification','reason')];
 const predictionCols=[c('Périmètre','label'),c('Agence','agency'),c('Mois','month'),c('Prévision pilote','amountTnd',amount),c('Bas ± MAE','lowerTnd',amount),c('Haut ± MAE','upperTnd',amount),handoff('forecast',r=>[r.kind,r.dimension,r.label,r.month])];
 const forecastRows=(f?.rows||[]).filter(r=>r.kind==='sales'),paymentRows=(f?.rows||[]).filter(r=>r.kind==='collections');
 const points=rows=>rows.flatMap(r=>r.predictions.map(p=>({label:r.label,agency:r.agency,kind:r.kind,dimension:r.dimension,...p})));
 const salesForecast=card('Prévisions de ventes à trois mois · agence / famille','previsions-ventes',predictionCols,points(forecastRows),f?.note||'Historique indisponible.','trend','revenue');
 const paymentForecast=card('Prévision des encaissements documentaires','previsions-paiements',predictionCols,points(paymentRows),(f?.note||'Historique indisponible.')+' Il ne s’agit pas de cash-flow bancaire.','trend','finance');
 const modelCard=card('Registre des pilotes · backtest et abstentions','modeles',modelCols,[...forecastRows,...paymentRows].map(({predictions,...r})=>r),f?.note||'Modèles non disponibles.','shield');
 const summary=fCard('Centre de décisions · contrôle humain',fKpis([{icon:'box',label:'Stocks sous seuil',value:stock.status==='available'?n(stock.belowThreshold):'N/D'},{icon:'wallet',label:'Échu à examiner',value:amount(cash.overdueTnd)},{icon:'users',label:'Clients prioritaires',value:clients.status==='available'?n(clients.segments.find(s=>s.segment==='prioritaire_a_reactiver')?.clients??0):'N/D'},{icon:'chart',label:'Règles de panier',value:n(affinity.rules)},{icon:'trend',label:'Pilotes admissibles',value:f?n(f.admitted):'N/D'},{icon:'alert',label:'Marges négatives',value:margin.status==='available'?n(margin.negativeMarginGroups):'N/D'}])+note('Données gouvernées, actions à examiner par le responsable métier. Aucune transmission, aucun achat ni relance automatique.')+'<div class="f-actions">'+agentButton('director','Ouvrir AI Director')+'</div>',{icon:'shield'});
 const dataCard=fCard('Couverture et limites des moteurs',table([c('Domaine','domain'),c('Lignes éligibles','eligible',n),c('Exclues / manquantes','excluded',n)],[{domain:'Stock',eligible:stock.evaluated,excluded:stock.excluded},{domain:'Créances',eligible:cash.documents,excluded:cash.excluded},{domain:'Clients RFM',eligible:clients.customers,excluded:clients.missingIdentityRows},{domain:'Paniers',eligible:affinity.baskets,excluded:affinity.excludedBaskets},{domain:'Marge',eligible:margin.fullyCosted,excluded:margin.excluded}])+note(d.limitations.join(' ')),{icon:'shield'});
 const sections={home:[summary,stockCard,cashCard,clientCard,salesForecast],inventory:[summary,stockCard,transferCard,dormantCard],cash:[cashCard,dueCard,paymentForecast],clients:[clientCard,segmentCard],churn:[clientCard,segmentCard],affinity:[affinityCard],forecast:[salesForecast,modelCard],optim:[profitProducts,profitClients],suppliers:[supplierCard,priceCard],models:[modelCard,dataCard],quality:[dataCard],data:[dataCard],tasks:[summary],assistant:[summary]};
 return sections;
}

global.AINegoceGovernedDataScience=function(x,page,h){
 const ds=x.dataScience?.analysis;
 if(!ds||ds.version!=="ds-scoped-v1")return null;
 const {fAll,fKpis,table,fCard,fWarning,html,fmt,amt,lineChart}=h;
 const n=(v)=>v==null?"N/D":fmt(v);
 const tnd=(v)=>v==null?"N/D":amt(v);
 const warn=(v)=>fWarning(html(String(v)));
 const scope='<section data-ds-version="'+html(ds.version)+'" data-ds-snapshot="'+html(x.snapshotId)+
   '" class="callout">Data Science connecté au dataset BI / Agentic : '+
   html(ds.source)+' · snapshot '+html(x.snapshotId)+' · agence '+
   html(x.scope==="*"?"Toutes":x.scope.join(", "))+' · période '+
   html(x.bi.data.filters.from||"début")+' → '+html(x.bi.data.filters.to||"fin")+
   ' · référence '+html(ds.referenceDate)+
   '. Lecture seule ; toutes les prévisions et probabilités restent expérimentales.</section>';
 const portfolio=ds.portfolio,forecast=ds.forecast,inventory=ds.inventory,cash=ds.cash,scenarios=ds.scenarios,sku=ds.skuDemand;
 const metrics=fKpis([
  {icon:"wallet",label:"CA HT observé",value:tnd(x.bi.data.revenue),note:"Même somme que BI · TND"},
  {icon:"users",label:"Clients distincts",value:n(portfolio.customers),note:"Dans le périmètre"},
  {icon:"shield",label:"Inactivité constatée (90 j)",value:n(portfolio.inactive90),note:"Pas probabilité de churn"},
  {icon:"trend",label:"Prévision CA (pilote)",value:forecast.predictions.length?tnd(forecast.predictions[0].revenueTnd):"N/D",
   note:forecast.status==="backtested_pilot"?"Backtest admissible · non certifié":"Historique ou backtest insuffisant"},
  {icon:"database",label:"SKU prévus (pilote)",value:n(sku?.backtested??0),note:"4 mois de backtest · non certifié"},
  {icon:"database",label:"Modèles certifiés",value:"0",note:"Lecture seule · démo"},
 ]);
 const months=ds.trend.months;
 const history=fCard("CA mensuel · observations contrôlées",
  months.length?lineChart(months.map(v=>({m:v.month,ht:v.revenue})),
    page==="forecast"&&forecast.status==="backtested_pilot"?
      forecast.predictions.map(p=>({m:p.month,pred:p.revenueTnd,lo:p.lowerTnd,hi:p.upperTnd})):[]):
    warn("Aucun mois de vente observé dans le périmètre."),
  {icon:"trend"});
 const trendTable=table([
  {label:"Mois",key:"month"},{label:"CA HT TND",format:r=>tnd(r.revenue)},
  {label:"Pièces",key:"documents"},{label:"Clôture",format:r=>r.closed?"Oui":"Non"},
 ],months);
 const customers=table([
  {label:"Client",key:"name"},{label:"CA HT TND",format:r=>tnd(r.revenueTnd)},
  {label:"Pièces",key:"documents"},
  {label:"Récence",format:r=>fmt(r.daysSinceLastPurchase)+" jours"},
  {label:"Segment",format:r=>html(r.segment==="inactive_90"?"Inactif ≥90 j":
    r.segment==="watch_30_89"?"À surveiller (30–89 j)":"Récent (0–29 j)")},
 ],portfolio.top);
 const clients=fCard("Portefeuille · activités observées",customers,{icon:"users"});
 const forecastInfo=fCard("Validation prévisionnelle CA",
  '<p>Modèle : '+html(forecast.modelVersion)+' · mois clos consécutifs : '+fmt(forecast.trainingMonths)+
  ' · entraîné jusqu’à '+html(forecast.trainedThrough||"N/D")+'</p>'+
  '<p>Backtest : '+(forecast.backtest.wape==null?"N/D":fmt(forecast.backtest.wape*100)+" % WAPE")+
  ' · '+fmt(forecast.backtest.holdoutMonths)+' mois testés.</p>'+
  (forecast.predictions.length?
    table([{label:"Mois",key:"month"},{label:"CA pilote",format:r=>tnd(r.revenueTnd)},
      {label:"Plage basse",format:r=>tnd(r.lowerTnd)},{label:"Plage haute",format:r=>tnd(r.upperTnd)}],
      forecast.predictions):
    warn("Aucune prévision diffusée : historique ou backtest insuffisant. Aucun résultat fabriqué."))+
  warn("Modèle expérimental : ni validation LAI ni droit d'action automatique."),
  {icon:"trend"});
 const skuPanel=fCard("Prévision demande · SKU × agence",
  !sku?warn("Aucun calcul de demande SKU disponible dans ce snapshot."):
  '<p>Quantités connues : '+fmt(sku.quantityCoverage.withQuantity)+' / '+
  fmt(sku.quantityCoverage.salesRows)+' ligne(s) de ventes. '+
  'Séries évaluées : '+fmt(sku.evaluated)+' · backtests admissibles : '+fmt(sku.backtested)+'.</p>'+
  (sku.results.length?table([
    {label:"Article",key:"product"},{label:"Agence",key:"agency"},
    {label:"Mois",format:r=>fmt(r.historyMonths)},
    {label:"Modèle",format:r=>html(r.model||"N/D")},
    {label:"WAPE",format:r=>r.backtest.wape==null?"N/D":fmt(r.backtest.wape*100)+" %"},
    {label:"Baseline",format:r=>r.backtest.baselineWape==null?"N/D":fmt(r.backtest.baselineWape*100)+" %"},
    {label:"Quantité prévue",format:r=>r.forecast?fmt(r.forecast.quantity)+" ("+html(r.forecast.month)+")":"N/D"},
    {label:"Statut",format:r=>html(r.status)}
   ],sku.results):warn("Pas de série SKU exploitable : quantités ou historique insuffisants."))+
  warn("Pilote chronologique, sans certification. Les ventes observées ne mesurent pas les ventes perdues en rupture."),
  {icon:"trend"});
 const adv=ds.advancedModels;
 const advancedPanel=fCard("Modèles avancés · validation temporelle",
  !adv?warn("Aucun modèle avancé publié dans ce snapshot."):
  table([
    {label:"Objet",key:"name"},{label:"Statut",key:"status"},
    {label:"Modèle retenu",key:"model"},
    {label:"Baseline",key:"base"},
    {label:"Score test",key:"score"},
    {label:"Échantillon test",key:"holdout"},
  ],[
    {name:"Inactivité client à 90 j · proxy",
     status:adv.inactivity.status,model:adv.inactivity.model||"N/D",
     base:adv.inactivity.baselineScore==null?"N/D":fmt(adv.inactivity.baselineScore)+" Brier",
     score:adv.inactivity.selectedScore==null?"N/D":fmt(adv.inactivity.selectedScore)+" Brier",
     holdout:adv.inactivity.holdoutSamples},
    {name:"Encaissements documentés · mensuel",
     status:adv.collections.status,model:adv.collections.model||"N/D",
     base:adv.collections.baselineScore==null?"N/D":fmt(adv.collections.baselineScore*100)+" % WAPE",
     score:adv.collections.selectedScore==null?"N/D":fmt(adv.collections.selectedScore*100)+" % WAPE",
     holdout:adv.collections.holdoutSamples},
    {name:"Factures fournisseurs après commande",
     status:adv.suppliers.backtested>0?"backtested_pilot":"insufficient_history",
     model:adv.suppliers.backtested+" groupe(s) sur "+adv.suppliers.eligibleGroups,
     base:"MAE de référence",score:"MAE (jours)",holdout:adv.suppliers.events},
  ])+
  (adv.suppliers.results.length?table([
    {label:"Fournisseur",key:"supplier"},{label:"Agence",key:"agency"},
    {label:"MAE",format:r=>fmt(r.maeDays)+" j"},
    {label:"MAE baseline",format:r=>fmt(r.baselineMaeDays)+" j"},
    {label:"Délai documentaire prévu",format:r=>r.predictedDocumentLagDays==null?"N/D":fmt(r.predictedDocumentLagDays)+" j"},
  ],adv.suppliers.results):warn("Pas assez de jalons commande–facture fournisseur pour une évaluation admissible."))+
  warn("Churn : non-réachat observé, pas résiliation. Encaissements ≠ trésorerie bancaire. Factures fournisseurs ≠ réceptions. Modèles non homologués."),
  {icon:"database"});
 const linked=ds.linkedEvidence;
 const linkedPanel=fCard("Relations métier · rapprochement des pièces",
   !linked?warn("Historiques liés non présents dans ce snapshot."):
   table([{label:"Domaine",key:"name"},{label:"Preuves analysées",key:"rows"},
     {label:"Contrôle",key:"status"}],[
     {name:"Stocks : mouvements vérifiés",rows:fmt(linked.stock.movementRows),
      status:linked.stock.reconciledPositions+" / "+linked.stock.positions+" positions réconciliées"},
     {name:"Achats : lignes commandes",rows:fmt(linked.procurement.orderLines),
      status:linked.procurement.incompleteLines+" sous-facturées, "+linked.procurement.overInvoicedLines+" sur-facturées"},
     {name:"CRM : fiches clients",rows:fmt(linked.customers.masterProfiles),
      status:linked.customers.profilesWithOpenReceivables+" avec encours identifié"},
   ])+
   (linked&&linked.stock.historicalExamples.length?table([
     {label:"Agence",key:"agency"},{label:"Article",key:"sku"},
     {label:"Stock arrêté période",format:r=>r.historicalAtEnd==null?"N/D":fmt(r.historicalAtEnd)},
     {label:"Stock actuel",format:r=>fmt(r.stockNow)},
     {label:"Réconciliation",format:r=>r.reconciled?"Validée":"Écart"},
   ],linked.stock.historicalExamples):"")+
   (linked&&linked.procurement.supplierExamples.length?table([
     {label:"Fournisseur",key:"supplier"},{label:"Agence",key:"agency"},
     {label:"Commandé",format:r=>fmt(r.orderedUnits)},
     {label:"Facturé",format:r=>fmt(r.invoicedUnits)},
     {label:"Couverture documentaire",format:r=>r.documentaryFillPercent==null?"N/D":fmt(r.documentaryFillPercent)+" %"},
   ],linked.procurement.supplierExamples):"")+
   warn("Sources 100 % fictives : le rapprochement des factures fournisseurs ne prouve pas une réception. Les stocks historiques ne sont affichés que si les mouvements réconcilient l'ouverture et la position actuelle."),
   {icon:"database"});
 const seg=fCard("Récence des clients · constat, pas churn ML",
  table([{label:"Segment",key:"label"},{label:"Clients",key:"count"}],[
    {label:"Récent : 0–29 jours",count:portfolio.recent0to29},
    {label:"À surveiller : 30–89 jours",count:portfolio.watch30to89},
    {label:"Sans achat récent : ≥90 jours",count:portfolio.inactive90},
  ])+warn("Le seuil de 90 jours est une règle descriptive, pas un score de probabilité."),
  {icon:"shield"});
 const scenariosTable=fCard("Trois scénarios comparables · hypothèses",
  scenarios.status==="not_available"?warn("Pas de ventes sur cette période pour calculer les hypothèses."):
  table([{label:"Scénario",key:"label"},{label:"Hypothèse CA",format:r=>(r.variationPercent>0?"+":"")+fmt(r.variationPercent)+" %"},
    {label:"CA simulé HT",format:r=>tnd(r.revenueTnd)}],scenarios.options)+
    warn("Sensibilités arithmétiques sur les ventes de la période. Marge nette, trésorerie et faisabilité non calculées."),
  {icon:"trend"});
 const inventoryPanel=fCard("Stocks sous seuil · photographie actuelle",
  inventory.status==="not_available"?warn("Positions de stock fiables absentes dans ce dataset."):
    '<p>'+fmt(inventory.belowReorder)+' position(s) sous seuil sur '+
    fmt(inventory.positionsWithThreshold)+' position(s) avec seuil.</p>'+
    table([{label:"Référence",key:"reference"},{label:"Agence",key:"agency"},
      {label:"Disponible",key:"quantity"},{label:"Seuil",key:"reorderPoint"}],inventory.topBelow)+
    warn("Stock arrêté au "+ds.asOf+" ; le filtre historique ne reconstitue pas les stocks passés."),
  {icon:"box"});
 const cashPanel=fCard("Balance âgée · factures de la période",
  cash.status==="not_available"?warn("Créances détaillées absentes : impossible de mesurer les retards ou prévoir le cash."):
    '<p>Encours observé : '+tnd(cash.outstandingTnd)+' · échus : '+tnd(cash.overdueTnd)+
    ' · arrêté '+html(cash.asOf)+'</p>'+
    table([{label:"Âge",key:"label"},{label:"Montant TND",format:r=>tnd(r.amountTnd)},
      {label:"Pièces",key:"documents"}],cash.buckets)+
    warn("Factures émises durant la période, encours à la date d’arrêté ; ni solde bancaire ni cash-flow prévisionnel."),
  {icon:"wallet"});
 const sourcePanel=fCard("Contrôles de qualité des données",
  table([{label:"Contrôle",key:"label"},{label:"État",key:"state"}],[
    {label:"Ventes du périmètre",state:fmt(x.insights.summary.salesRows)+" ligne(s)"},
    {label:"Coûts non renseignés",state:fmt(x.insights.coverage.costMissingRows)+" ligne(s)"},
    {label:"Créances documentaires",state:cash.status==="not_available"?"Non disponibles":"Présentes, non rapprochées"},
    {label:"Stocks par référence",state:inventory.status==="not_available"?"Non disponibles":"Snapshot disponible"},
    {label:"Prévision CA",state:forecast.status},
    {label:"Quantité connue des ventes",state:sku?fmt(sku.quantityCoverage.withQuantity)+" / "+fmt(sku.quantityCoverage.salesRows):"N/D"},
    {label:"Prévisions SKU backtestées",state:sku?fmt(sku.backtested):"N/D"},
    {label:"Modèle homologué production",state:"Aucun"},
  ])+warn(ds.warnings.join(" ")),{icon:"database"});
 const availability=(message)=>fCard("Capacité en attente de données ou de validation",
    warn(message)+"<p>La vue locale de simulation reste séparée du portail connecté. Aucun chiffre de simulation n'est mélangé au snapshot.</p>",
    {icon:"shield"});
 const grid=(...parts)=>'<div class="f-grid f-halves">'+parts.join("")+"</div>";
 const extra=decisionPanels(x,ds,h);
 let body=scope;
 if(extra?.[page]?.length)body+=extra[page].join("");
 if(page==="home")body+=grid(history,clients,seg,advancedPanel,linkedPanel,scenariosTable,sourcePanel);
 else if(page==="clients")body+=grid(clients,seg);
 else if(page==="churn")body+=grid(seg,advancedPanel,clients);
 else if(page==="forecast")body+=grid(history,forecastInfo,skuPanel)+trendTable;
 else if(page==="inventory")body+=grid(inventoryPanel,skuPanel,linkedPanel,sourcePanel);
 else if(page==="cash")body+=grid(cashPanel,advancedPanel,sourcePanel);
 else if(page==="optim")body+=grid(scenariosTable,forecastInfo);
 else if(page==="quality"||page==="data")body+=grid(sourcePanel,linkedPanel,history);
 else if(page==="models")body+=grid(forecastInfo,skuPanel,advancedPanel,linkedPanel,sourcePanel);
 else if(page==="affinity"){if(!extra)body+=availability("Affinité et recommandations croisées : liens article–panier et catalogue vérifié nécessaires.");}
 else if(page==="suppliers")body+=grid(advancedPanel,linkedPanel,sourcePanel);
 else if(page==="production")body+=availability("Planification production : nomenclatures, capacités et besoins matières indisponibles.");
 else if(page==="impact")body+=availability("Impact observé : interventions historiques et groupes de comparaison absents.");
 else if(page==="tasks")body+=availability("Les tâches locales du prototype ne sont pas des missions Agentic persistantes ; utilisez le Command Center pour les missions réelles de démo.");
 else if(page==="assistant")body+=availability("L'assistant conversationnel gouverné se trouve dans Agentic Command Center ; pas de génération IA locale sur les données du client.");
 else body+=grid(history,sourcePanel);
 const heading=page==="forecast"?"Prévisions CA · modèle pilote":page==="churn"?
  "Risque d'inactivité · constats":page==="cash"?"Créances et retards documentés":
  page==="optim"?"Rentabilité et scénarios stratégiques":page==="inventory"?
  "Stocks · seuils de réapprovisionnement":"Data Science · analyses gouvernées";
 return fAll(heading,"Même source BI / Agentic · filtres synchronisés · aucune écriture ERP",
   metrics,body,false);
};
})(window);

